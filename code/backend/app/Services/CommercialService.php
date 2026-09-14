<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\FxRate;
use App\Models\LcAmendment;
use App\Models\LetterOfCredit;
use App\Models\MaterialDeliveryReceipt;
use App\Models\StockItem;
use App\Models\SupplierPayment;
use App\Models\SupplierPi;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * Money out, and goods in.
 *
 * What happens after GM Boss approves a price. A foreign supplier is paid under
 * a letter of credit, a local one by transfer (Q23); an invoice may be paid in
 * instalments (Q21) and delivered in consignments (Q22); one credit may cover
 * several invoices (Q20) and is amended rather than replaced (Q24).
 *
 * Two rules run through all of it and neither is enforced here. Marking a
 * payment Paid is what turns committed budget money into spent money and draws
 * down the credit — a trigger does both, so a payment recorded by any route
 * moves them. And an accepted amendment moves the credit's face value, also in
 * a trigger, which is why nothing below writes lc_amount.
 *
 * What this class adds is the part the database cannot see: that a payment
 * cannot be made against an invoice nobody approved, that the instalments
 * cannot add up to more than the invoice, and that a credit cannot be drawn
 * beyond what is left on it.
 */
class CommercialService
{
    // ------------------------------------------------------------- the credit

    /**
     * Open a letter of credit for a foreign supplier.
     *
     * The face value is the credit's, not an invoice total: Q20 lets one credit
     * cover several invoices, and what each draws on it is recorded on the
     * bridge rather than by splitting the credit.
     */
    public function openCredit(array $input, array $invoices = []): LetterOfCredit
    {
        $companyId = ActingContext::companyId();

        return DB::transaction(function () use ($input, $invoices, $companyId) {
            $number = $input['lc_number'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'LC'],
                ['number']
            )['number'];

            if (LetterOfCredit::query()->where('lc_number', $number)->exists()) {
                throw new DomainRuleException(
                    "A credit numbered {$number} already exists in this company.",
                    'duplicate_lc_number',
                    409
                );
            }

            $credit = new LetterOfCredit;
            $credit->fill([
                'lc_number' => $number,
                'supplier_id' => $input['supplier_id'],
                'issuing_bank_id' => $input['issuing_bank_id'] ?? null,
                'advising_bank_id' => $input['advising_bank_id'] ?? null,
                'account_id' => $input['account_id'] ?? null,
                'lc_type' => $input['lc_type'] ?? 'Sight',
                'currency_code' => $input['currency_code'],
                'lc_amount' => $input['lc_amount'],
                // Never changed afterwards. An amendment moves lc_amount and
                // leaves this as the figure the bank first issued.
                'original_amount' => $input['lc_amount'],
                'tolerance_pct' => $input['tolerance_pct'] ?? 0,
                'application_date' => $input['application_date'] ?? now()->toDateString(),
                'issue_date' => $input['issue_date'] ?? null,
                'expiry_date' => $input['expiry_date'] ?? null,
                'latest_shipment_date' => $input['latest_shipment_date'] ?? null,
                'tenor_days' => $input['tenor_days'] ?? null,
                'incoterm' => $input['incoterm'] ?? null,
                'port_of_loading' => $input['port_of_loading'] ?? null,
                'port_of_discharge' => $input['port_of_discharge'] ?? null,
                // Applied while it is with the bank; Issued the moment the bank
                // gives it a date.
                'status' => empty($input['issue_date']) ? 'Applied' : 'Issued',
                'remarks' => $input['remarks'] ?? null,
                'created_by' => ActingContext::userId(),
            ]);
            $credit->company_id = $companyId;
            $credit->save();

            foreach ($invoices as $invoice) {
                $this->linkInvoice($credit, (int) $invoice['pi_id'], (float) $invoice['covered_amount']);
            }

            return $credit->refresh();
        });
    }

    /**
     * Put an invoice under a credit (Q20).
     *
     * Only an approved invoice: a credit opened for a price nobody has agreed
     * to would commit the company's bank to a figure the company has not.
     */
    public function linkInvoice(LetterOfCredit $credit, int $piId, float $coveredAmount): LetterOfCredit
    {
        $invoice = SupplierPi::query()->find($piId);

        if (! $invoice) {
            throw new DomainRuleException('No such Performa Invoice.', 'not_found', 404);
        }

        if (! in_array($invoice->status, ['Approved', 'Payment In Progress'], true)) {
            throw new DomainRuleException(
                "Invoice {$invoice->pi_no} is {$invoice->status}. A credit is opened against a "
                .'price that has been approved, not one still being negotiated.',
                'pi_not_approved'
            );
        }

        if ((int) $invoice->supplier_id !== (int) $credit->supplier_id) {
            throw new DomainRuleException(
                'That invoice is from a different supplier than the credit was opened for.',
                'supplier_mismatch'
            );
        }

        if ($coveredAmount > (float) $invoice->total_amount + 0.001) {
            throw new DomainRuleException(
                "A credit cannot cover more of invoice {$invoice->pi_no} than the invoice is for.",
                'over_coverage'
            );
        }

        $alreadyCovered = (float) DB::table('lc_pis')
            ->where('lc_id', '<>', $credit->getKey())
            ->where('pi_id', $piId)
            ->sum('covered_amount');

        if ($alreadyCovered + $coveredAmount > (float) $invoice->total_amount + 0.001) {
            throw new DomainRuleException(
                "Other credits already cover {$alreadyCovered} of this invoice. Covering it "
                .'twice would open the company to paying for it twice.',
                'already_covered'
            );
        }

        DB::table('lc_pis')->updateOrInsert(
            ['lc_id' => $credit->getKey(), 'pi_id' => $piId],
            ['covered_amount' => $coveredAmount, 'linked_at' => now()],
        );

        return $credit->refresh();
    }

    /**
     * Amend a credit (Q24).
     *
     * The amendment is the record; the credit follows it through a trigger, and
     * only once the bank has accepted it. Writing the new value onto the credit
     * here as well would apply it twice.
     */
    public function amend(LetterOfCredit $credit, array $input): LetterOfCredit
    {
        if (in_array($credit->status, ['Closed', 'Cancelled'], true)) {
            throw new DomainRuleException(
                "A credit that is {$credit->status} cannot be amended.",
                'credit_closed'
            );
        }

        if (! empty($input['new_amount']) && (float) $input['new_amount'] < (float) $credit->utilised_amount) {
            throw new DomainRuleException(
                'A credit cannot be amended below what has already been drawn under it.',
                'below_utilised'
            );
        }

        $next = (int) LcAmendment::query()->where('lc_id', $credit->getKey())->max('amendment_no') + 1;

        LcAmendment::query()->create([
            'lc_id' => $credit->getKey(),
            'amendment_no' => $next,
            'amendment_date' => $input['amendment_date'] ?? now()->toDateString(),
            'amendment_type' => $input['amendment_type'],
            // The "before" figures are read off the credit rather than sent, so
            // an amendment cannot claim the credit was something it was not.
            'previous_amount' => $credit->lc_amount,
            'new_amount' => $input['new_amount'] ?? null,
            'previous_expiry' => $credit->expiry_date?->toDateString(),
            'new_expiry' => $input['new_expiry'] ?? null,
            'previous_shipment_date' => $credit->latest_shipment_date?->toDateString(),
            'new_shipment_date' => $input['new_shipment_date'] ?? null,
            'reason' => $input['reason'],
            'bank_charge' => $input['bank_charge'] ?? null,
            'status' => $input['status'] ?? 'Applied',
            'requested_by' => ActingContext::userId(),
        ]);

        return $credit->refresh();
    }

    public function setCreditStatus(LetterOfCredit $credit, string $status): LetterOfCredit
    {
        if ($status === 'Closed' && (float) $credit->available_amount > 0.001 && $credit->payments()->outstanding()->exists()) {
            throw new DomainRuleException(
                'There are payments still to be drawn under this credit. Settle or cancel '
                .'them before closing it.',
                'payments_outstanding'
            );
        }

        $credit->forceFill([
            'status' => $status,
            'issue_date' => $status === 'Issued' && ! $credit->issue_date
                ? now()->toDateString()
                : $credit->issue_date,
        ])->save();

        return $credit->refresh();
    }

    // ------------------------------------------------------------ the payment

    /**
     * Plan an instalment against an approved invoice (Q21, Q23).
     *
     * Nothing is paid by this — it records what is intended to be paid, which
     * is what a treasury needs a week before the money moves. Releasing it is
     * markPaid(), and that is the call that touches the budget.
     */
    public function planPayment(array $input): SupplierPayment
    {
        $companyId = ActingContext::companyId();
        $invoice = SupplierPi::query()->with('supplier')->find($input['pi_id']);

        if (! $invoice) {
            throw new DomainRuleException('No such Performa Invoice.', 'not_found', 404);
        }

        if (! in_array($invoice->status, ['Approved', 'Payment In Progress', 'Paid', 'Received'], true)) {
            throw new DomainRuleException(
                "Invoice {$invoice->pi_no} is {$invoice->status}. Money does not leave the "
                .'company against a price GM Boss has not approved — that is what the '
                .'approval is for.',
                'pi_not_approved'
            );
        }

        $method = $input['payment_method'] ?? ($invoice->supplier?->isForeign() ? 'LC' : 'RTGS');

        $this->assertPaymentFits($invoice, (float) $input['amount']);

        $creditId = $method === 'LC' ? ($input['lc_id'] ?? null) : null;

        if ($method === 'LC') {
            $creditId = $this->assertCreditCanCover($invoice, $creditId, (float) $input['amount']);
        }

        return DB::transaction(function () use ($input, $invoice, $companyId, $method, $creditId) {
            $number = $input['payment_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'PAY'],
                ['number']
            )['number'];

            $instalment = (int) SupplierPayment::query()
                ->where('pi_id', $invoice->getKey())
                ->max('instalment_no') + 1;

            $currency = $input['currency_code'] ?? $invoice->currency_code;
            $rate = $this->rateInForce($currency, $input['payment_date'] ?? null);

            $payment = new SupplierPayment;
            $payment->fill([
                'payment_no' => $number,
                'pi_id' => $invoice->getKey(),
                'supplier_id' => $invoice->supplier_id,
                'payment_method' => $method,
                'payment_type' => $input['payment_type'] ?? 'Full',
                'instalment_no' => $instalment,
                'lc_id' => $creditId,
                'account_id' => $input['account_id'] ?? null,
                'bank_id' => $input['bank_id'] ?? null,
                'bank_ref_no' => $input['bank_ref_no'] ?? null,
                'currency_code' => $currency,
                'amount' => $input['amount'],
                'fx_rate_used' => $rate,
                // What the budget will be charged. Held here rather than worked
                // out at payment time so the figure that moved the budget is
                // the figure on the record.
                'amount_usd' => $rate === null ? null : round((float) $input['amount'] * $rate, 2),
                'bank_charge' => $input['bank_charge'] ?? null,
                'payment_date' => $input['payment_date'] ?? null,
                'value_date' => $input['value_date'] ?? null,
                'status' => 'Planned',
                'remarks' => $input['remarks'] ?? null,
            ]);
            $payment->company_id = $companyId;
            $payment->save();

            // The invoice is visibly in the payment pipeline from the first
            // instalment, so a merchandiser chasing it does not have to open
            // the commercial module to find out.
            if ($invoice->status === 'Approved') {
                $invoice->forceFill(['status' => 'Payment In Progress'])->save();
            }

            return $payment->refresh();
        });
    }

    /**
     * Release an instalment.
     *
     * This is the call that spends the budget: the trigger moves the amount
     * from committed to spent and draws down the credit. It is therefore the
     * one operation here that cannot be undone by editing a row — a payment
     * made in error is corrected by a new record, not by turning this one back.
     */
    public function markPaid(SupplierPayment $payment, array $input): SupplierPayment
    {
        if ($payment->status === 'Paid') {
            throw new DomainRuleException(
                "Instalment {$payment->instalment_no} of this invoice is already paid.",
                'already_paid'
            );
        }

        if (in_array($payment->status, ['Failed', 'Cancelled'], true)) {
            throw new DomainRuleException(
                "This instalment is {$payment->status}. Plan a new one rather than reviving it.",
                'payment_closed'
            );
        }

        if (empty($input['bank_ref_no']) && empty($payment->bank_ref_no)) {
            throw new DomainRuleException(
                'A released payment needs its bank reference — the RTGS reference or the LC '
                .'negotiation reference. It is what the transfer is traced by afterwards.',
                'bank_reference_required'
            );
        }

        $date = $input['payment_date'] ?? now()->toDateString();
        $rate = $this->rateInForce($payment->currency_code, $date);

        $payment->forceFill([
            'status' => 'Paid',
            'payment_date' => $date,
            'value_date' => $input['value_date'] ?? $payment->value_date ?? $date,
            'bank_ref_no' => $input['bank_ref_no'] ?? $payment->bank_ref_no,
            'bank_charge' => $input['bank_charge'] ?? $payment->bank_charge,
            'fx_rate_used' => $rate ?? $payment->fx_rate_used,
            'amount_usd' => $rate === null
                ? $payment->amount_usd
                : round((float) $payment->amount * $rate, 2),
            'paid_by' => ActingContext::userId(),
        ])->save();

        $this->settleInvoiceIfFullyPaid($payment->pi_id);

        return $payment->refresh();
    }

    public function cancelPayment(SupplierPayment $payment, ?string $reason): SupplierPayment
    {
        if ($payment->status === 'Paid') {
            throw new DomainRuleException(
                'The money has left the company. A payment made in error is corrected by a '
                .'new record, not by cancelling the one that moved it.',
                'already_paid'
            );
        }

        $payment->forceFill([
            'status' => 'Cancelled',
            'remarks' => $reason ?? $payment->remarks,
        ])->save();

        return $payment->refresh();
    }

    // ------------------------------------------------------------- the goods

    /**
     * Book a delivery against an invoice (Q22).
     *
     * The accepted quantity goes to the ledger and nothing else does: rejected
     * material is in the building, but it is not stock, and counting it as
     * stock is how a store is short at the moment it matters.
     *
     * The ledger is written through sp_post_stock_movement, which commits its
     * own transaction — so the receipt and its lines are saved first and the
     * stock posted after, with the lot written back onto each line.
     */
    public function receiveDelivery(array $input, array $lines): MaterialDeliveryReceipt
    {
        $companyId = ActingContext::companyId();
        $invoice = SupplierPi::query()->with('lines')->find($input['pi_id']);

        if (! $invoice) {
            throw new DomainRuleException('No such Performa Invoice.', 'not_found', 404);
        }

        if (in_array($invoice->status, ['Draft', 'Submitted', 'Pending Approval', 'Rejected', 'Cancelled'], true)) {
            throw new DomainRuleException(
                "Invoice {$invoice->pi_no} is {$invoice->status}. Goods are not booked in "
                .'against a price that was never agreed.',
                'pi_not_approved'
            );
        }

        $receipt = DB::transaction(function () use ($input, $invoice, $lines, $companyId) {
            $number = $input['receipt_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'MDR'],
                ['number']
            )['number'];

            $deliveryNo = (int) MaterialDeliveryReceipt::query()
                ->where('pi_id', $invoice->getKey())
                ->max('delivery_no') + 1;

            $receipt = new MaterialDeliveryReceipt;
            $receipt->fill([
                'receipt_no' => $number,
                'pi_id' => $invoice->getKey(),
                'supplier_id' => $invoice->supplier_id,
                'delivery_no' => $deliveryNo,
                'challan_no' => $input['challan_no'] ?? null,
                'invoice_no' => $input['invoice_no'] ?? null,
                'bl_awb_no' => $input['bl_awb_no'] ?? null,
                'receive_date' => $input['receive_date'] ?? now()->toDateString(),
                'location_id' => $input['location_id'],
                'status' => $input['status'] ?? 'Received',
                'is_final_delivery' => $input['is_final_delivery'] ?? false,
                'remarks' => $input['remarks'] ?? null,
                'received_by' => ActingContext::userId(),
            ]);
            $receipt->company_id = $companyId;
            $receipt->save();

            foreach ($lines as $line) {
                $piLine = $invoice->lines->firstWhere('line_id', $line['pi_line_id'] ?? null);

                $receipt->lines()->create([
                    'pi_line_id' => $piLine?->line_id,
                    // Carried from the invoice line, so a delivery advances the
                    // requirement it was bought for without anybody re-entering
                    // which one that was.
                    'requirement_id' => $piLine?->requirement_id,
                    'material_id' => $line['material_id'] ?? $piLine?->material_id,
                    'uom_id' => $line['uom_id'] ?? $piLine?->uom_id,
                    'lot_no' => $line['lot_no'] ?? null,
                    'received_qty' => $line['received_qty'],
                    'accepted_qty' => $line['accepted_qty'] ?? $line['received_qty'],
                    'rejected_qty' => $line['rejected_qty'] ?? 0,
                    'remarks' => $line['remarks'] ?? null,
                ]);
            }

            return $receipt;
        });

        $this->postAcceptedToStock($receipt->refresh()->load('lines'));

        if ($receipt->is_final_delivery) {
            SupplierPi::query()->whereKey($invoice->getKey())->update(['status' => 'Received']);
        }

        return $receipt->refresh()->load('lines.material');
    }

    /**
     * Put the accepted quantities into the store.
     */
    private function postAcceptedToStock(MaterialDeliveryReceipt $receipt): void
    {
        foreach ($receipt->lines as $line) {
            if ((float) $line->accepted_qty <= 0) {
                continue;
            }

            // A lot that is not lot-tracked still needs a key in the ledger;
            // "-" is the convention the stock table documents for it.
            $lotNo = $line->lot_no ?: '-';

            $movementId = StoredProcedure::callReturning('sp_post_stock_movement', [
                $line->material_id,
                $receipt->location_id,
                $lotNo,
                'receipt',
                $line->accepted_qty,
                null,
                $receipt->supplier_id,
                'material_delivery_receipts',
                $receipt->getKey(),
                ActingContext::userId(),
                "Goods receipt {$receipt->receipt_no}",
            ], ['movement_id'])['movement_id'];

            $stockItemId = StockItem::query()
                ->where('material_id', $line->material_id)
                ->where('location_id', $receipt->location_id)
                ->where('lot_no', $lotNo)
                ->value('stock_item_id');

            $line->forceFill([
                'lot_no' => $lotNo,
                'movement_id' => $movementId,
                'stock_item_id' => $stockItemId,
            ])->save();
        }
    }

    // ------------------------------------------------------------- the rules

    /**
     * The instalments against an invoice cannot add up to more than it is for.
     */
    private function assertPaymentFits(SupplierPi $invoice, float $amount): void
    {
        $planned = (float) SupplierPayment::query()
            ->where('pi_id', $invoice->getKey())
            ->whereNotIn('status', ['Cancelled', 'Failed'])
            ->sum('amount');

        if ($planned + $amount > (float) $invoice->total_amount + 0.001) {
            $left = (float) $invoice->total_amount - $planned;

            throw new DomainRuleException(
                'That is more than the invoice has left to pay. '
                .number_format($left, 2).' '.$invoice->currency_code.' is outstanding.',
                'over_payment'
            );
        }
    }

    /**
     * An LC payment must name a credit that can carry it.
     */
    private function assertCreditCanCover(SupplierPi $invoice, ?int $creditId, float $amount): int
    {
        if (! $creditId) {
            throw new DomainRuleException(
                'A payment under a letter of credit has to say which credit. Open one for '
                .'this supplier, or pay by transfer if the supplier is local.',
                'credit_required'
            );
        }

        $credit = LetterOfCredit::query()->find($creditId);

        if (! $credit) {
            throw new DomainRuleException('No such letter of credit.', 'not_found', 404);
        }

        if (! $credit->isDrawable()) {
            throw new DomainRuleException(
                "Credit {$credit->lc_number} is {$credit->status} and nothing can be drawn under it.",
                'credit_not_drawable'
            );
        }

        if ((int) $credit->supplier_id !== (int) $invoice->supplier_id) {
            throw new DomainRuleException(
                'That credit was opened for a different supplier.',
                'supplier_mismatch'
            );
        }

        if ($amount > (float) $credit->available_amount + 0.001) {
            throw new DomainRuleException(
                "Credit {$credit->lc_number} has only ".number_format((float) $credit->available_amount, 2)
                ." {$credit->currency_code} left on it. Amend the credit or draw the rest under another.",
                'credit_exhausted'
            );
        }

        return (int) $credit->getKey();
    }

    /**
     * An invoice paid in full says so, so the pipeline empties itself.
     */
    private function settleInvoiceIfFullyPaid(int $piId): void
    {
        $invoice = SupplierPi::query()->find($piId);

        if (! $invoice || ! in_array($invoice->status, ['Payment In Progress', 'Approved'], true)) {
            return;
        }

        $paid = (float) SupplierPayment::query()
            ->where('pi_id', $piId)
            ->where('status', 'Paid')
            ->sum('amount');

        if ($paid >= (float) $invoice->total_amount - 0.001) {
            $invoice->forceFill(['status' => 'Paid'])->save();
        }
    }

    /**
     * The rate in force for a currency on a day.
     *
     * Null when none is on file, which is left as null rather than assumed to
     * be 1: a payment in a currency the system cannot convert must not quietly
     * charge the budget the wrong figure.
     */
    private function rateInForce(string $currency, ?string $on = null): ?float
    {
        $rate = FxRate::query()->inForce($currency, $on)->value('rate_to_usd');

        return $rate === null ? null : (float) $rate;
    }
}
