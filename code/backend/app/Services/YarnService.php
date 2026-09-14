<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\StockItem;
use App\Models\SupplierQuotation;
use App\Models\SwatchCard;
use App\Models\YarnCheckRequest;
use App\Models\YarnDeliveryBatch;
use App\Models\YarnIssue;
use App\Models\YarnSupplierOrder;
use App\Models\YarnTestReport;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * Yarn, from "can we cover this order?" to "it is on the machine".
 *
 * The chain, in the order it happens:
 *
 *   check request    merchandising asks; the store answers with what it found
 *   quotations       optional — several suppliers offer, one is selected
 *   supplier order   what was actually bought
 *   delivery batch   each lot that physically arrived
 *   inspection       the verdict on a lot, which is what puts it in stock
 *   swatch card      shade approval, which gates bulk knitting
 *   test report      what the laboratory measured
 *   issue            the release of approved yarn to the floor
 *
 * Two things never happen in this class. Stock is never written — receiving
 * calls sp_receive_yarn_batch and issuing calls sp_issue_stock_to_floor, both
 * of which post to the ledger and let the balance follow. And a quantity that
 * the database generates (shortfall, pending, order value) is never computed
 * here, because two implementations of one figure is two answers.
 */
class YarnService
{
    // ------------------------------------------------------------- the asking

    /**
     * Merchandising asks whether an order's yarn can be covered.
     *
     * The exact yarn may still be undecided — a request names a composition and
     * a colour before it names a material code. Refusing to record the question
     * until the answer exists is how requests end up on paper instead.
     */
    public function raiseCheckRequest(array $input): YarnCheckRequest
    {
        $companyId = ActingContext::companyId();

        return DB::transaction(function () use ($input, $companyId) {
            $number = $input['request_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'YCR'],
                ['number']
            )['number'];

            $request = new YarnCheckRequest;
            $request->fill([
                'request_no' => $number,
                'po_id' => $input['po_id'],
                'material_id' => $input['material_id'] ?? null,
                'yarn_composition' => $input['yarn_composition'],
                'colour_id' => $input['colour_id'] ?? null,
                'uom_id' => $input['uom_id'],
                'required_qty' => $input['required_qty'],
                'required_by_date' => $input['required_by_date'] ?? null,
                'status' => 'Pending',
                'requested_by' => ActingContext::userId(),
                'remarks' => $input['remarks'] ?? null,
            ]);
            $request->company_id = $companyId;
            $request->save();

            return $request->refresh();
        });
    }

    /**
     * The store answers: this much is already here.
     *
     * available_qty is recorded and the shortfall generated from it, so the
     * figure that has to be bought is arithmetic rather than judgement. The
     * status follows from whether anything is missing — with one exception:
     * a request already ordered against is not re-opened by a later stock
     * count, because the order has been placed and the money committed.
     */
    public function recordAvailability(YarnCheckRequest $request, array $input): YarnCheckRequest
    {
        if (in_array($request->status, ['Ordered', 'Receiving', 'Fulfilled', 'Cancelled'], true)) {
            throw new DomainRuleException(
                "This request is already {$request->status}. Checking stock again does not undo "
                .'an order that has been placed — raise a new request if the need has changed.',
                'request_closed'
            );
        }

        $available = (float) $input['available_qty'];

        if ($available < 0) {
            throw new DomainRuleException('Available quantity cannot be negative.', 'invalid_qty');
        }

        $request->forceFill([
            'available_qty' => $available,
            'material_id' => $input['material_id'] ?? $request->material_id,
            'status' => $available + 0.001 >= (float) $request->required_qty
                ? 'Available'
                : 'Not Available',
            'checked_by' => ActingContext::userId(),
            'checked_at' => now(),
            'remarks' => $input['remarks'] ?? $request->remarks,
        ])->save();

        return $request->refresh();
    }

    // -------------------------------------------------------- the comparing

    /**
     * Record one supplier's offer against a request.
     */
    public function recordQuotation(YarnCheckRequest $request, array $input): SupplierQuotation
    {
        $quotation = new SupplierQuotation;
        $quotation->fill([
            'request_id' => $request->getKey(),
            'po_id' => $input['po_id'] ?? $request->po_id,
            'supplier_id' => $input['supplier_id'],
            'item_category' => $input['item_category'] ?? 'Yarn',
            'item_description' => $input['item_description'] ?? $request->yarn_composition,
            'quoted_qty' => $input['quoted_qty'] ?? $request->shortfall_qty,
            'unit_price' => $input['unit_price'],
            'currency_code' => $input['currency_code'] ?? 'USD',
            'lead_time_days' => $input['lead_time_days'] ?? null,
            'valid_until' => $input['valid_until'] ?? null,
            'status' => 'Received',
            'remarks' => $input['remarks'] ?? null,
        ]);
        $quotation->save();

        return $quotation->refresh();
    }

    /**
     * Choose one offer.
     *
     * The losing offers are marked Rejected rather than deleted: without them
     * there is nothing to show why the chosen price was the chosen price, which
     * is the only reason to collect quotations at all. Exactly one offer per
     * request can be Selected, and re-deciding moves the selection rather than
     * creating a second.
     */
    public function selectQuotation(SupplierQuotation $quotation): SupplierQuotation
    {
        if ($quotation->status === 'Expired') {
            throw new DomainRuleException(
                'This quotation has expired. Ask the supplier to re-quote rather than ordering '
                .'against a price they are no longer offering.',
                'quotation_expired'
            );
        }

        DB::transaction(function () use ($quotation) {
            SupplierQuotation::query()
                ->where('request_id', $quotation->request_id)
                ->whereKeyNot($quotation->getKey())
                ->where('status', 'Selected')
                ->update(['status' => 'Rejected', 'decided_at' => now()]);

            $quotation->forceFill([
                'status' => 'Selected',
                'decided_by' => ActingContext::userId(),
                'decided_at' => now(),
            ])->save();
        });

        return $quotation->refresh();
    }

    // -------------------------------------------------------- the ordering

    /**
     * Place the order with the supplier.
     *
     * Where it comes from a quotation, the supplier, price and currency are
     * copied from the offer rather than re-entered — retyping a price that was
     * already agreed is how an order comes to disagree with the quotation it
     * was supposedly based on.
     */
    public function placeOrder(array $input): YarnSupplierOrder
    {
        $companyId = ActingContext::companyId();
        $quotation = null;

        if (! empty($input['quotation_id'])) {
            $quotation = SupplierQuotation::query()->find($input['quotation_id']);

            if (! $quotation) {
                throw new DomainRuleException('No such quotation.', 'not_found', 404);
            }

            if ($quotation->status !== 'Selected') {
                throw new DomainRuleException(
                    'That quotation has not been selected. Choose it first, so the record shows '
                    .'the decision was made before the money was committed.',
                    'quotation_not_selected'
                );
            }
        }

        $request = ! empty($input['request_id'])
            ? YarnCheckRequest::query()->find($input['request_id'])
            : ($quotation?->request);

        // Three things the table will not do without, and which the caller
        // usually does not have to state because the request already holds
        // them. Checking here means the refusal names the missing fact rather
        // than arriving as a constraint violation.
        $poId = $input['po_id'] ?? $request?->po_id ?? $quotation?->po_id;

        if (! $poId) {
            throw new DomainRuleException(
                'Yarn is bought for an order. Name the buyer order this is against, or raise it '
                .'from a check request that already names one.',
                'po_required'
            );
        }

        $uomId = $input['uom_id'] ?? $request?->uom_id;

        if (! $uomId) {
            throw new DomainRuleException(
                'A quantity with no unit is not a quantity. Say what this is ordered in.',
                'uom_required'
            );
        }

        // The description of what is being bought. A supplier order for "yarn"
        // with nothing else said is one nobody can check a delivery against.
        $yarnType = $input['yarn_type']
            ?? $input['item_name']
            ?? $quotation?->item_description
            ?? $request?->yarn_composition;

        if (! filled($yarnType)) {
            throw new DomainRuleException(
                'Say what yarn this is. A lot arriving against a nameless order cannot be checked '
                .'against anything.',
                'yarn_type_required'
            );
        }

        return DB::transaction(function () use ($input, $companyId, $quotation, $request, $poId, $uomId, $yarnType) {
            $number = $input['order_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'YSO'],
                ['number']
            )['number'];

            $order = new YarnSupplierOrder;
            $order->fill([
                'order_no' => $number,
                'request_id' => $request?->getKey(),
                'quotation_id' => $quotation?->getKey(),
                'po_id' => $poId,
                'supplier_id' => $quotation?->supplier_id ?? $input['supplier_id'],
                'material_id' => $input['material_id'] ?? $request?->material_id,
                'item_category' => $input['item_category'] ?? $quotation?->item_category ?? 'Yarn',
                'yarn_type' => $yarnType,
                'item_name' => $input['item_name'] ?? $quotation?->item_description ?? $request?->yarn_composition ?? $yarnType,
                'colour_id' => $input['colour_id'] ?? $request?->colour_id,
                'uom_id' => $uomId,
                'ordered_qty' => $input['ordered_qty'],
                'unit_price' => $input['unit_price'] ?? $quotation?->unit_price,
                'currency_code' => $input['currency_code'] ?? $quotation?->currency_code ?? 'USD',
                'expected_arrival' => $input['expected_arrival'] ?? null,
                'status' => $input['status'] ?? 'Ordered',
                'remarks' => $input['remarks'] ?? null,
                'created_by' => ActingContext::userId(),
            ]);
            $order->company_id = $companyId;
            $order->save();

            // The request now has an order against it, and a later stock count
            // must not quietly reopen it.
            if ($request && in_array($request->status, ['Pending', 'Checking', 'Available', 'Not Available'], true)) {
                $request->forceFill(['status' => 'Ordered'])->save();
            }

            return $order->refresh();
        });
    }

    // -------------------------------------------------------- the arriving

    /**
     * Record a lot arriving against a supplier order.
     *
     * Arriving is not receiving: this says a lot is at the gate with a challan
     * against it. Nothing reaches the stock ledger until the lot has been
     * inspected, because unaccepted yarn on the shelf is yarn the floor will
     * eventually knit with.
     */
    public function recordArrival(YarnSupplierOrder $order, array $input): YarnDeliveryBatch
    {
        if (in_array($order->status, ['Cancelled', 'Fully Received'], true)) {
            throw new DomainRuleException(
                "This order is {$order->status}; no further lot can arrive against it.",
                'order_closed'
            );
        }

        $quantity = (float) $input['quantity'];

        if ($quantity <= 0) {
            throw new DomainRuleException('A delivered quantity must be more than nothing.', 'invalid_qty');
        }

        $batch = new YarnDeliveryBatch;
        $batch->fill([
            'supplier_order_id' => $order->getKey(),
            'po_id' => $input['po_id'] ?? $order->po_id,
            'batch_number' => $input['batch_number'],
            'challan_no' => $input['challan_no'] ?? null,
            'quantity' => $quantity,
            'uom_id' => $input['uom_id'] ?? $order->uom_id,
            'delivery_date' => $input['delivery_date'] ?? now()->toDateString(),
            'remarks' => $input['remarks'] ?? null,
            'created_by' => ActingContext::userId(),
        ]);
        $batch->save();

        return $batch->refresh();
    }

    /**
     * Inspect a lot, and by doing so put it in stock.
     *
     * sp_receive_yarn_batch records the verdict, posts the accepted quantity to
     * the ledger and links the resulting stock lot back to the batch — in one
     * transaction, so there is no state in which the yarn is accepted and not
     * on the shelf. A lot may be inspected more than once: the supplier
     * replaces what was rejected and it is looked at again, and attempt_no
     * keeps the verdicts in order rather than overwriting the first.
     */
    public function inspectBatch(YarnDeliveryBatch $batch, array $input): YarnDeliveryBatch
    {
        $accepted = (float) ($input['accepted_qty'] ?? 0);
        $rejected = (float) ($input['rejected_qty'] ?? 0);

        if ($accepted < 0 || $rejected < 0) {
            throw new DomainRuleException('A quantity cannot be negative.', 'invalid_qty');
        }

        if ($accepted + $rejected <= 0) {
            throw new DomainRuleException(
                'An inspection has to decide something. Accept or reject some of the lot, or '
                .'leave it uninspected.',
                'nothing_decided'
            );
        }

        if ($accepted > 0 && empty($input['location_id'])) {
            throw new DomainRuleException(
                'Accepted yarn has to go somewhere. Name the store it is being taken into.',
                'location_required'
            );
        }

        StoredProcedure::call('sp_receive_yarn_batch', [
            $batch->getKey(),
            $accepted,
            $rejected,
            $input['location_id'] ?? null,
            ActingContext::userId(),
            $input['remarks'] ?? null,
        ]);

        return $batch->refresh();
    }

    // ---------------------------------------------------------- the shade

    /**
     * Send a swatch for shade approval.
     */
    public function submitSwatch(array $input): SwatchCard
    {
        $companyId = ActingContext::companyId();

        // A card belongs to an order: shade is approved for a buyer's garment,
        // not for yarn in the abstract. Where the card is raised from a lot,
        // the order is the lot's and does not have to be restated.
        $poId = $input['po_id'] ?? ($input['batch_id']
            ? DB::table('yarn_delivery_batches')->where('batch_id', $input['batch_id'])->value('po_id')
            : null);

        if (! $poId) {
            throw new DomainRuleException(
                'Say which order this swatch is for. Shade is approved for a buyer\'s garment, '
                .'not for yarn in general.',
                'po_required'
            );
        }

        return DB::transaction(function () use ($input, $companyId, $poId) {
            $number = $input['swatch_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'SWATCH'],
                ['number']
            )['number'];

            $swatch = new SwatchCard;
            $swatch->fill([
                'swatch_no' => $number,
                'po_id' => $poId,
                'supplier_order_id' => $input['supplier_order_id'] ?? null,
                'batch_id' => $input['batch_id'] ?? null,
                'colour_id' => $input['colour_id'] ?? null,
                'submitted_at' => $input['submitted_at'] ?? now(),
                'approval_status' => 'Pending',
                'remarks' => $input['remarks'] ?? null,
            ]);
            $swatch->company_id = $companyId;
            $swatch->save();

            return $swatch->refresh();
        });
    }

    /**
     * The buyer's answer on shade.
     *
     * A rejection must carry its reason — the table itself refuses one without
     * — because "rejected" with no reason tells the supplier nothing and the
     * next lot arrives the same. Resubmit is a status of its own: it says the
     * buyer asked again, which is not the same as nobody having looked yet.
     */
    public function decideSwatch(SwatchCard $swatch, string $status, ?string $reason): SwatchCard
    {
        if ($status === 'Rejected' && ! filled($reason)) {
            throw new DomainRuleException(
                'A rejected swatch needs its reason. Without one the supplier has nothing to '
                .'correct and the next lot arrives the same.',
                'reason_required'
            );
        }

        $swatch->forceFill([
            'approval_status' => $status,
            'rejection_reason' => $status === 'Rejected' ? $reason : null,
            'approved_by' => ActingContext::userId(),
            'approved_at' => in_array($status, ['Approved', 'Rejected'], true) ? now() : null,
            'remarks' => $status === 'Resubmit' ? ($reason ?? $swatch->remarks) : $swatch->remarks,
        ])->save();

        return $swatch->refresh();
    }

    // ------------------------------------------------------- the laboratory

    /**
     * Record what the laboratory measured.
     *
     * The parameters go in with the report, in one transaction: a report whose
     * readings arrived in a second request is a report that can exist without
     * them, and an overall result with nothing behind it is an opinion.
     */
    public function recordTestReport(array $input): YarnTestReport
    {
        $companyId = ActingContext::companyId();

        if (empty($input['batch_id']) && empty($input['swatch_id']) && empty($input['inspection_id'])) {
            throw new DomainRuleException(
                'A test report has to be about something — a lot, an inspection or a swatch.',
                'subject_required'
            );
        }

        return DB::transaction(function () use ($input, $companyId) {
            $number = $input['report_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'TEST'],
                ['number']
            )['number'];

            $report = new YarnTestReport;
            $report->fill([
                'report_no' => $number,
                'batch_id' => $input['batch_id'] ?? null,
                'inspection_id' => $input['inspection_id'] ?? null,
                'swatch_id' => $input['swatch_id'] ?? null,
                'test_category' => $input['test_category'] ?? 'Yarn Physical',
                'tested_by' => ActingContext::userId(),
                'tested_at' => $input['tested_at'] ?? now(),
                'overall_result' => $input['overall_result'],
                'remarks' => $input['remarks'] ?? null,
            ]);
            $report->company_id = $companyId;
            $report->save();

            foreach ($input['parameters'] ?? [] as $parameter) {
                $report->parameters()->create([
                    'parameter_name' => $parameter['parameter_name'],
                    'measured_value' => $parameter['measured_value'],
                    'tolerance_min' => $parameter['tolerance_min'] ?? null,
                    'tolerance_max' => $parameter['tolerance_max'] ?? null,
                    'result' => $parameter['result'],
                ]);
            }

            return $report->refresh();
        });
    }

    // -------------------------------------------------------- the issuing

    /**
     * Release yarn to a production floor.
     *
     * The note is written first and each lot then posted through
     * sp_issue_stock_to_floor, which takes the stock off the ledger and writes
     * the line. The header is not a transaction around those calls — the
     * procedure commits its own — so a note that fails half way has issued what
     * it managed to issue and says so, rather than claiming a movement the
     * ledger never saw.
     *
     * Shade approval gates this. A lot whose swatch has been rejected or is
     * still with the buyer does not go up to the machines, which is the whole
     * purpose of the card.
     */
    public function issueToFloor(array $input): YarnIssue
    {
        $companyId = ActingContext::companyId();
        $lines = $input['lines'] ?? [];

        if ($lines === []) {
            throw new DomainRuleException(
                'An issue note with no lines has issued nothing. Name the lots leaving the store.',
                'lines_required'
            );
        }

        foreach ($lines as $line) {
            $this->assertShadeApproved((int) $line['stock_item_id']);
            $this->assertEnoughOnHand((int) $line['stock_item_id'], (float) $line['issued_qty']);
        }

        // Yarn leaves the store for an order and arrives somewhere. Both are
        // required by the table, and both are the whole point of the note: a
        // movement with no destination is stock that has simply vanished.
        $poId = $input['po_id'] ?? $this->orderBehindLot((int) $lines[0]['stock_item_id']);

        if (! $poId) {
            throw new DomainRuleException(
                'Say which order this yarn is going out against. Yarn issued to nothing is yarn '
                .'nobody can cost.',
                'po_required'
            );
        }

        $locationId = $input['to_location_id'] ?? null;

        if (! $locationId) {
            throw new DomainRuleException(
                'Name the floor the yarn is going to. A movement with no destination is stock '
                .'that has simply vanished.',
                'location_required'
            );
        }

        $issue = DB::transaction(function () use ($input, $companyId, $poId, $locationId) {
            $number = $input['issue_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'YISS'],
                ['number']
            )['number'];

            $issue = new YarnIssue;
            $issue->fill([
                'issue_no' => $number,
                'po_id' => $poId,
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
                true,
                ActingContext::userId(),
                $line['remarks'] ?? $input['remarks'] ?? null,
                // Yarn is issued against an order, not against a store
                // requisition, and yarn_issue_lines has no column for one.
                null,
            ]);
        }

        $issue->forceFill(['status' => 'Issued'])->save();

        return $issue->refresh();
    }

    /**
     * The buyer order a lot was bought for.
     *
     * Yarn is bought against an order and usually issued back to the same one,
     * so an issue note need not restate it. Where the lot came from stock that
     * was never tied to an order, there is nothing to find and the caller is
     * asked.
     */
    private function orderBehindLot(int $stockItemId): ?int
    {
        $poId = DB::table('yarn_delivery_batches')
            ->where('stock_item_id', $stockItemId)
            ->value('po_id');

        return $poId === null ? null : (int) $poId;
    }

    /**
     * Refuse to issue a lot whose shade has not been approved.
     *
     * A lot with no swatch card at all is allowed through — trial and sample
     * quantities are issued before any card exists, and refusing those would
     * stop the work the card is meant to protect. What is refused is a lot
     * whose card exists and does not say Approved: somebody asked the buyer,
     * and the answer was no or has not come back.
     */
    private function assertShadeApproved(int $stockItemId): void
    {
        $batchIds = DB::table('yarn_delivery_batches')
            ->where('stock_item_id', $stockItemId)
            ->pluck('batch_id');

        if ($batchIds->isEmpty()) {
            return;
        }

        $cards = DB::table('swatch_cards')
            ->whereIn('batch_id', $batchIds)
            ->pluck('approval_status');

        if ($cards->isEmpty() || $cards->contains('Approved')) {
            return;
        }

        throw new DomainRuleException(
            'This lot\'s shade has not been approved ('.$cards->first().'). Bulk knitting does '
            .'not start before the swatch card comes back approved — that is what the card is for.',
            'shade_not_approved'
        );
    }

    /**
     * Refuse to issue more than the lot has.
     *
     * The ledger would refuse it too, but late and in the middle of a note that
     * has already moved other lots. Checking first means the whole note is
     * turned back before any of it happens.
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
