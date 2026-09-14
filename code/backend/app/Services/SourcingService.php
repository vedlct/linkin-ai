<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\PurchaseOrder;
use App\Models\RawMaterialRequirement;
use App\Models\SampleRound;
use App\Models\StockItem;
use App\Models\StockReservation;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Database\Eloquent\Collection;

/**
 * What an order needs, what stock already covers, and what has to be bought.
 *
 * Q17 — stock is checked before anything goes to a supplier, and only the
 * shortfall is purchased. That makes this class two operations rather than one:
 * calculating the requirement from the consumption sheet, and then covering as
 * much of it as the store can.
 *
 * Neither does its own arithmetic. sp_calculate_requirement reads the current
 * consumption version and multiplies it out; the requirement's shortfall and
 * uncovered figures are generated columns; the covered figure follows from the
 * allocation rows through a trigger. What is added here is the part the
 * database cannot see: that a requirement must not be calculated twice for the
 * same work, and that claiming stock means claiming it in the ledger too —
 * otherwise two orders would each be told the same yarn was theirs.
 */
class SourcingService
{
    /**
     * Work out what a bulk order or a sample round needs.
     *
     * Q19 — the cycle runs once per stage, so a style has a sample requirement
     * and a bulk requirement and they are separate work. Calculating the same
     * one twice is refused rather than merged: the second run would double
     * every figure, and nothing downstream could tell which half was real.
     */
    public function calculate(string $stage, ?int $poId, ?int $sampleRoundId, ?string $requiredBy = null): Collection
    {
        $companyId = ActingContext::companyId();

        $this->assertSourceExists($stage, $poId, $sampleRoundId);

        $existing = $this->requirementsFor($stage, $poId, $sampleRoundId);

        if ($existing->isNotEmpty()) {
            throw new DomainRuleException(
                'This '.($stage === 'BULK' ? 'order' : 'sample round').' already has a '
                .'requirement worked out. Open it rather than calculating a second one — '
                .'two would double every figure behind it.',
                'requirement_exists',
                409
            );
        }

        StoredProcedure::call('sp_calculate_requirement', [
            $companyId,
            $stage,
            $poId,
            $sampleRoundId,
            ActingContext::userId(),
        ]);

        $raised = $this->requirementsFor($stage, $poId, $sampleRoundId);

        if ($raised->isEmpty()) {
            throw new DomainRuleException(
                'The consumption sheet for this style has no materials on it, so there is '
                .'nothing to source. Ask Design to complete it first.',
                'consumption_empty'
            );
        }

        // The date is the caller's, not the procedure's: when the material is
        // needed depends on the delivery it is for, and a requirement with no
        // date cannot be chased.
        if ($requiredBy) {
            RawMaterialRequirement::query()
                ->whereIn('requirement_id', $raised->pluck('requirement_id'))
                ->update(['required_by_date' => $requiredBy]);

            $raised = $this->requirementsFor($stage, $poId, $sampleRoundId);
        }

        return $raised;
    }

    /**
     * The lots this requirement could be covered from.
     *
     * Oldest first: yarn does not improve with keeping, and a store that always
     * issues its newest lot ends up holding the ones nobody will take. Lots
     * with nothing available are left out — a lot fully claimed by another
     * order is not a choice.
     */
    public function stockCandidates(RawMaterialRequirement $requirement): Collection
    {
        return StockItem::query()
            ->with(['location:location_id,location_code,location_name,location_type', 'supplier:supplier_id,supplier_name', 'unitOfMeasure:uom_id,uom_code'])
            ->where('material_id', $requirement->material_id)
            ->available()
            ->orderBy('first_received_at')
            ->orderBy('stock_item_id')
            ->get();
    }

    /**
     * Cover part of a requirement from stock.
     *
     * Two writes per lot, and both matter. The allocation is the record of
     * where the covered figure came from; the ledger reservation is the claim
     * itself, and it is what stops the same kilo being promised to two orders.
     * sp_post_stock_movement refuses a reservation the lot cannot support, so
     * the refusal comes from the stock rather than from a check here that could
     * be out of date by the time it is acted on.
     *
     * Several lots are claimed one at a time rather than in one transaction:
     * the procedure commits its own, and MySQL does not nest them. A refusal
     * part way through therefore leaves the lots already claimed claimed — which
     * is the honest outcome, since those reservations are real and the ledger
     * says who holds them. The caller is told which lot refused.
     */
    public function allocateStock(RawMaterialRequirement $requirement, array $allocations): RawMaterialRequirement
    {
        if (in_array($requirement->status, ['Cancelled', 'Received'], true)) {
            throw new DomainRuleException(
                "A requirement that is {$requirement->status} is not covered from stock.",
                'requirement_closed'
            );
        }

        $outstanding = (float) $requirement->required_qty - (float) $requirement->stock_covered_qty;

        $asked = array_sum(array_map(fn ($row) => (float) $row['quantity'], $allocations));

        if ($asked > $outstanding + 0.001) {
            throw new DomainRuleException(
                'That is more than the requirement still needs. Covering '
                .rtrim(rtrim(number_format($asked, 3, '.', ''), '0'), '.').' against an '
                .'outstanding '.rtrim(rtrim(number_format($outstanding, 3, '.', ''), '0'), '.')
                .' would hold stock nothing is going to use.',
                'over_allocation'
            );
        }

        foreach ($allocations as $allocation) {
            $lot = StockItem::query()->findOrFail($allocation['stock_item_id']);

            if ((int) $lot->material_id !== (int) $requirement->material_id) {
                throw new DomainRuleException(
                    'That lot holds a different material from the one this requirement is for.',
                    'material_mismatch'
                );
            }

            // Claim it in the ledger first. If the lot cannot support the
            // claim this refuses, and nothing has been written to say it could.
            StoredProcedure::callReturning('sp_post_stock_movement', [
                $lot->material_id,
                $lot->location_id,
                $lot->lot_no,
                'reservation',
                $allocation['quantity'],
                $requirement->po_id,
                $lot->supplier_id,
                'raw_material_requirements',
                $requirement->getKey(),
                ActingContext::userId(),
                'Covering requirement from stock',
            ], ['movement_id']);

            // The order-facing record of the claim. A sample requirement has no
            // order to hold stock for, so it gets the ledger claim and no row
            // here — which is what the not-null po_id on the table means.
            $reservationId = null;

            if ($requirement->po_id) {
                $reservationId = StockReservation::query()->create([
                    'stock_item_id' => $lot->getKey(),
                    'po_id' => $requirement->po_id,
                    'reserved_qty' => $allocation['quantity'],
                    'status' => 'active',
                    'reserved_by' => ActingContext::userId(),
                ])->getKey();
            }

            $requirement->allocations()->create([
                'stock_item_id' => $lot->getKey(),
                'allocated_qty' => $allocation['quantity'],
                'reservation_id' => $reservationId,
                'allocated_by' => ActingContext::userId(),
            ]);
        }

        return $requirement->refresh();
    }

    /**
     * Record that the store has nothing to offer.
     *
     * A requirement nobody has looked at and one the storekeeper has checked
     * and found empty look identical otherwise, and the difference decides
     * whether a merchandiser should be buying yet.
     */
    public function markStockChecked(RawMaterialRequirement $requirement): RawMaterialRequirement
    {
        if ($requirement->status !== 'Draft') {
            return $requirement;
        }

        $requirement->forceFill([
            'status' => 'Stock Checked',
            'stock_checked_at' => now(),
        ])->save();

        return $requirement->refresh();
    }

    /**
     * Move a requirement to sourcing, or close it.
     *
     * The statuses that follow from figures — Covered By Stock, Partially
     * Ordered, Fully Ordered — are not set here: they follow the allocations
     * and the approved invoices. Only the two a person decides are.
     */
    public function setStatus(RawMaterialRequirement $requirement, string $status): RawMaterialRequirement
    {
        if (! in_array($status, ['Sourcing', 'Cancelled'], true)) {
            throw new DomainRuleException(
                'A requirement moves to Sourcing or is cancelled. Everything else follows '
                .'from what stock covers and what has been ordered.',
                'status_not_settable'
            );
        }

        if ($status === 'Cancelled' && (float) $requirement->ordered_qty > 0) {
            throw new DomainRuleException(
                'Material has already been ordered against this requirement. Cancel the '
                .'invoice rather than the requirement it was raised for.',
                'already_ordered'
            );
        }

        $requirement->forceFill(['status' => $status])->save();

        return $requirement->refresh();
    }

    /**
     * The requirements raised for one piece of work.
     */
    private function requirementsFor(string $stage, ?int $poId, ?int $sampleRoundId): Collection
    {
        return RawMaterialRequirement::query()
            ->where('sourcing_stage', $stage)
            ->when($stage === 'BULK', fn ($q) => $q->where('po_id', $poId))
            ->when($stage === 'SAMPLE', fn ($q) => $q->where('sample_round_id', $sampleRoundId))
            ->with(['material', 'unitOfMeasure'])
            ->orderBy('requirement_id')
            ->get();
    }

    /**
     * The work exists, and has a quantity to calculate from.
     *
     * The quantity check is the one worth spelling out. A bulk requirement is
     * worked out from the order's confirmed quantity, not the quantity the
     * buyer first asked for — so calculating before the order is confirmed
     * would produce a requirement of nothing, and the database would refuse
     * the row with a constraint violation rather than an explanation. Saying it
     * here means the merchandiser is told to confirm the order first.
     */
    private function assertSourceExists(string $stage, ?int $poId, ?int $sampleRoundId): void
    {
        if ($stage === 'BULK') {
            $order = $poId ? PurchaseOrder::query()->find($poId) : null;

            if (! $order) {
                throw new DomainRuleException('No such order.', 'not_found', 404);
            }

            if ((float) $order->confirmed_qty <= 0) {
                throw new DomainRuleException(
                    "Order {$order->po_number} has no confirmed quantity yet, so there is "
                    .'nothing to work a requirement out from. Confirm the quantity first — '
                    .'material bought against an unconfirmed order is material bought twice '
                    .'when the buyer settles on a different figure.',
                    'no_confirmed_quantity'
                );
            }

            return;
        }

        $round = $sampleRoundId ? SampleRound::query()->find($sampleRoundId) : null;

        if (! $round) {
            throw new DomainRuleException('No such sample round.', 'not_found', 404);
        }

        if ((float) $round->sample_qty <= 0) {
            throw new DomainRuleException(
                'This sample round has no quantity on it, so there is nothing to source for it.',
                'no_sample_quantity'
            );
        }
    }
}
