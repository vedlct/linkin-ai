<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\StockItem;
use App\Models\StoreAccessoryReceipt;
use App\Models\StoreAccessoryReceiptLine;
use App\Models\StoreControllerPo;
use App\Models\StoreIssue;
use App\Models\StoreRequisition;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * Accessories and trims: buttons, labels, zips, polybags.
 *
 * The same four steps as yarn — receive, inspect, requisition, issue — with two
 * differences that shape everything here.
 *
 * A delivery is a header with lines. One challan carries seven small items,
 * often for several orders' worth of trims, and recording each as its own
 * receipt would mean typing the challan seven times.
 *
 * And the floor asks rather than the store pushing. A requisition names what a
 * floor needs and the store issues against it, so the requisition line fills up
 * as the goods go out — which is the document both sides read, and the reason
 * migration 054 exists.
 *
 * Stock is never written here. Accepting a line calls sp_inspect_store_line and
 * issuing calls sp_issue_stock_to_floor; both post to the ledger, and the
 * balance follows the movements rather than anything this class decides.
 */
class StoreService
{
    // ------------------------------------------------------- the receiving

    /**
     * Record a delivery of accessories.
     *
     * Received, not accepted: the lines say what the challan claims arrived and
     * nothing reaches the ledger until each has been inspected. Accessories are
     * the easiest thing in the building to put on a shelf and forget to check.
     */
    public function recordReceipt(array $input): StoreAccessoryReceipt
    {
        $companyId = ActingContext::companyId();
        $lines = $input['lines'] ?? [];

        if ($lines === []) {
            throw new DomainRuleException(
                'A delivery with no lines has delivered nothing. Name what arrived.',
                'lines_required'
            );
        }

        // The table allows one line per item per delivery, and that is right: a
        // challan lists a button once with a quantity beside it. Two lines for
        // one item means somebody entered it twice, and the second would double
        // what the store thinks arrived.
        $materialIds = array_column($lines, 'material_id');

        if (count($materialIds) !== count(array_unique($materialIds))) {
            throw new DomainRuleException(
                'The same item appears twice on this delivery. Put it on one line with the total '
                .'quantity — two lines would double what the store thinks arrived.',
                'duplicate_item'
            );
        }

        return DB::transaction(function () use ($input, $companyId, $lines) {
            $number = $input['receipt_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'SREC'],
                ['number']
            )['number'];

            $receipt = new StoreAccessoryReceipt;
            $receipt->fill([
                'receipt_no' => $number,
                'po_id' => $input['po_id'],
                'supplier_id' => $input['supplier_id'],
                'supplier_order_id' => $input['supplier_order_id'] ?? null,
                'challan_no' => $input['challan_no'] ?? null,
                'batch_number' => $input['batch_number'] ?? null,
                'receive_date' => $input['receive_date'] ?? now()->toDateString(),
                'location_id' => $input['location_id'],
                'status' => 'Received',
                'remarks' => $input['remarks'] ?? null,
                'created_by' => ActingContext::userId(),
            ]);
            $receipt->company_id = $companyId;
            $receipt->save();

            foreach ($lines as $line) {
                $receipt->lines()->create([
                    'material_id' => $line['material_id'],
                    'uom_id' => $line['uom_id'],
                    'received_qty' => $line['received_qty'],
                    'remarks' => $line['remarks'] ?? null,
                ]);
            }

            // The store dashboard keeps an expected-arrival and an inspection
            // standing per order. A delivery that has landed is no longer
            // merely expected.
            $this->touchSnapshot($receipt->po_id, [
                'supplier_id' => $receipt->supplier_id,
                'inspection_status' => 'Received',
            ]);

            return $receipt->refresh();
        });
    }

    /**
     * Settle one line: how much of it is acceptable.
     *
     * sp_inspect_store_line does the whole of it — the verdict, the ledger
     * posting and the stock lot written back onto the line — so there is one
     * entry point rather than three steps that can be performed two of. Yarn
     * has had that since the schema was written; migration 055 gave
     * accessories the same, because accepted_qty updated on its own makes the
     * store dashboard report goods the ledger has never seen.
     *
     * Only the difference from what was already accepted reaches the ledger:
     * re-inspecting a line that took 300 in and now accepts 500 moves 200.
     *
     * The refusals below are the procedure's, and they are surfaced as they
     * come — a rule stated in one place holds for every route into the data.
     */
    public function inspectLine(StoreAccessoryReceiptLine $line, array $input): StoreAccessoryReceiptLine
    {
        StoredProcedure::callReturning('sp_inspect_store_line', [
            $line->getKey(),
            $input['accepted_qty'] ?? 0,
            $input['rejected_qty'] ?? 0,
            $input['rejection_reason'] ?? null,
            ActingContext::userId(),
            $input['remarks'] ?? null,
        ], ['inspection_id']);

        $this->settleReceipt($line->receipt->refresh());

        return $line->refresh();
    }

    // ---------------------------------------------------- the asking floor

    /**
     * The store agrees to serve a requisition.
     *
     * A separate step from issuing because they are separate decisions, made by
     * different people on different days: the store agrees that the request is
     * reasonable, and then the goods physically go out.
     */
    public function approveRequisition(StoreRequisition $requisition): StoreRequisition
    {
        if ($requisition->status !== 'Pending') {
            throw new DomainRuleException(
                "This requisition is already {$requisition->status}.",
                'not_pending'
            );
        }

        $requisition->forceFill([
            'status' => 'Approved',
            'approved_by' => ActingContext::userId(),
            'approved_at' => now(),
        ])->save();

        return $requisition->refresh();
    }

    /**
     * Hand the goods over.
     *
     * Each lot goes through sp_issue_stock_to_floor, which posts the movement
     * and writes the issue line naming the requisition line it answers — so the
     * requisition fills up as the goods leave. Before migration 054 it did not,
     * and a floor that had received everything still read as waiting for it.
     */
    public function issue(array $input): StoreIssue
    {
        $companyId = ActingContext::companyId();
        $lines = $input['lines'] ?? [];

        if ($lines === []) {
            throw new DomainRuleException(
                'An issue note with no lines has issued nothing. Name the lots leaving the store.',
                'lines_required'
            );
        }

        $requisition = ! empty($input['requisition_id'])
            ? StoreRequisition::query()->find($input['requisition_id'])
            : null;

        if (! empty($input['requisition_id']) && ! $requisition) {
            throw new DomainRuleException('No such requisition.', 'not_found', 404);
        }

        if ($requisition && in_array($requisition->status, ['Rejected', 'Cancelled'], true)) {
            throw new DomainRuleException(
                "This requisition was {$requisition->status}; nothing goes out against it.",
                'requisition_closed'
            );
        }

        foreach ($lines as $line) {
            $this->assertEnoughOnHand((int) $line['stock_item_id'], (float) $line['issued_qty']);
        }

        $poId = $input['po_id'] ?? $requisition?->po_id;

        if (! $poId) {
            throw new DomainRuleException(
                'Say which order these goods are going out against. Accessories issued to nothing '
                .'are accessories nobody can cost.',
                'po_required'
            );
        }

        $locationId = $input['to_location_id'] ?? null;

        if (! $locationId) {
            throw new DomainRuleException(
                'Name the floor the goods are going to. A movement with no destination is stock '
                .'that has simply vanished.',
                'location_required'
            );
        }

        $stage = $input['to_stage'] ?? $requisition?->requesting_stage;

        if (! $stage) {
            throw new DomainRuleException(
                'Say which floor is receiving this. The stage is how the issue is read back '
                .'against what that floor asked for.',
                'stage_required'
            );
        }

        $issue = DB::transaction(function () use ($input, $companyId, $requisition, $poId, $locationId, $stage) {
            $number = $input['issue_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'SISS'],
                ['number']
            )['number'];

            $issue = new StoreIssue;
            $issue->fill([
                'issue_no' => $number,
                'requisition_id' => $requisition?->getKey(),
                'po_id' => $poId,
                'to_stage' => $stage,
                'to_location_id' => $locationId,
                'issue_date' => $input['issue_date'] ?? now()->toDateString(),
                'issued_by' => ActingContext::userId(),
                'received_by_name' => $input['received_by_name'] ?? null,
                'status' => 'Draft',
                'remarks' => $input['remarks'] ?? null,
            ]);
            $issue->company_id = $companyId;
            $issue->save();

            return $issue;
        });

        foreach ($lines as $line) {
            StoredProcedure::call('sp_issue_stock_to_floor', [
                $line['stock_item_id'],
                $poId,
                $line['issued_qty'],
                $issue->getKey(),
                // Accessories, not yarn: the line goes to store_issue_lines.
                false,
                ActingContext::userId(),
                $line['remarks'] ?? $input['remarks'] ?? null,
                $line['requisition_line_id'] ?? null,
            ]);
        }

        $issue->forceFill(['status' => 'Issued'])->save();

        if ($requisition) {
            $this->settleRequisition($requisition->refresh());
        }

        return $issue->refresh();
    }

    // --------------------------------------------------------- the shaping

    /**
     * What a receipt now stands at, given its lines.
     *
     * Derived rather than chosen: a receipt is Accepted when every line has
     * been settled and none was rejected, Rejected when nothing was taken, and
     * Partially Accepted in between. Leaving it to a person would mean a
     * delivery marked Accepted with three lines nobody has looked at.
     */
    private function settleReceipt(StoreAccessoryReceipt $receipt): void
    {
        $lines = $receipt->lines()->get();

        $received = (float) $lines->sum('received_qty');
        $accepted = (float) $lines->sum('accepted_qty');
        $rejected = (float) $lines->sum('rejected_qty');
        $settled = $accepted + $rejected;

        $status = match (true) {
            $settled <= 0.001 => 'Received',
            $settled + 0.001 < $received => 'Under Inspection',
            $accepted <= 0.001 => 'Rejected',
            $rejected > 0.001 => 'Partially Accepted',
            default => 'Accepted',
        };

        $receipt->forceFill(['status' => $status])->save();

        $this->touchSnapshot($receipt->po_id, [
            'inspection_status' => match ($status) {
                'Received' => 'Received',
                'Under Inspection' => 'Inspected',
                'Accepted' => 'Approved',
                'Partially Accepted' => 'Partially Approved',
                'Rejected' => 'Rejected',
                default => 'Pending',
            },
            'inspection_date' => now()->toDateString(),
        ]);
    }

    /**
     * What a requisition now stands at, given what has gone out against it.
     *
     * Read from the lines' pending quantity — which is generated — rather than
     * from a count of issues: two issues against one line and one issue against
     * two lines are both ordinary, and counting notes would get either wrong.
     */
    private function settleRequisition(StoreRequisition $requisition): void
    {
        $lines = DB::table('store_requisition_lines')
            ->where('requisition_id', $requisition->getKey())
            ->get();

        $pending = (float) $lines->sum('pending_qty');
        $issued = (float) $lines->sum('issued_qty');

        $status = match (true) {
            $issued <= 0.001 => $requisition->status,
            $pending <= 0.001 => 'Issued',
            default => 'Partially Issued',
        };

        if ($status !== $requisition->status) {
            $requisition->forceFill(['status' => $status])->save();
        }
    }

    /**
     * The store dashboard's per-order row.
     *
     * Created on first touch: the triggers insert it too, so this only ever
     * fills in the store's own annotations — the quantities are theirs.
     */
    private function touchSnapshot(int $poId, array $attributes): void
    {
        $snapshot = StoreControllerPo::query()->withoutGlobalScope('company')->find($poId);

        if (! $snapshot) {
            DB::table('store_controller_po')->insertOrIgnore(['po_id' => $poId] + $attributes);

            return;
        }

        $snapshot->forceFill($attributes)->save();
    }

    /**
     * Refuse to issue more than the lot has, before any of the note moves.
     */
    private function assertEnoughOnHand(int $stockItemId, float $quantity): void
    {
        if ($quantity <= 0) {
            throw new DomainRuleException('An issued quantity must be more than nothing.', 'invalid_qty');
        }

        $item = StockItem::query()->find($stockItemId);

        if (! $item) {
            throw new DomainRuleException('No such stock lot.', 'not_found', 404);
        }

        if ((float) $item->qty_available + 0.001 < $quantity) {
            throw new DomainRuleException(
                'That lot has '.rtrim(rtrim(number_format((float) $item->qty_available, 3, '.', ''), '0'), '.')
                .' available, which is less than you are issuing. Some of it may be reserved for '
                .'another order.',
                'insufficient_stock'
            );
        }
    }
}
