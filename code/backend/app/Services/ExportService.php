<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\ExportShipment;
use App\Models\Shipment;
use App\Support\ActingContext;

/**
 * Export documents, and the proceeds they bring back.
 *
 * The selling half of Commercial. Where buying runs invoice → payment → goods,
 * selling runs shipment → documents → bank → money, and each step here is a
 * step in that.
 *
 * The rules are the ones a commercial department actually loses money to. A
 * shipment cannot be negotiated twice. Documents cannot be called submitted
 * with nothing in them — a bank that receives an incomplete set raises a
 * discrepancy, and a discrepancy is the buyer's licence to renegotiate the
 * price after the goods have already gone. And proceeds are not recorded
 * without the figure and the date, because an export nobody can prove was
 * realised is one the central bank will come asking about.
 *
 * The paperwork only ever moves forwards, except into Discrepant, which it can
 * reach from anywhere — that is what the bank saying no actually looks like.
 */
class ExportService
{
    /**
     * Open the file for a shipment.
     *
     * One per shipment, which the table enforces; saying so here means the
     * caller is told to open the existing one rather than shown a duplicate-key
     * error.
     */
    public function open(int $shipmentId, array $input): ExportShipment
    {
        $shipment = Shipment::query()->find($shipmentId);

        if (! $shipment) {
            throw new DomainRuleException('No such shipment.', 'not_found', 404);
        }

        if ($shipment->status === 'Cancelled') {
            throw new DomainRuleException(
                "Shipment {$shipment->shipment_no} was cancelled. There is nothing to document.",
                'shipment_cancelled'
            );
        }

        if (ExportShipment::query()->where('shipment_id', $shipmentId)->exists()) {
            throw new DomainRuleException(
                "Shipment {$shipment->shipment_no} already has an export file. Open it rather "
                .'than starting a second — a shipment negotiated twice is a shipment paid for twice.',
                'export_exists',
                409
            );
        }

        $export = new ExportShipment;
        $export->fill($this->documentFields($input) + [
            'shipment_id' => $shipmentId,
            'status' => 'Draft',
            // Carried from the shipment unless the caller says otherwise: the
            // bill of lading and the invoice are the same documents shipping
            // already recorded, and typing them twice is how they come to
            // disagree.
            'bl_awb_no' => $input['bl_awb_no'] ?? $shipment->bl_awb_no,
            'export_invoice_no' => $input['export_invoice_no'] ?? $shipment->invoice_no,
            'currency_code' => $input['currency_code'] ?? $shipment->currency_code,
            'handled_by' => ActingContext::userId(),
        ]);
        $export->company_id = $shipment->company_id;
        $export->save();

        return $export->refresh();
    }

    /**
     * Amend the documents.
     *
     * Allowed at any point short of realisation: a bank that finds a
     * discrepancy sends the set back to be corrected, and that correction is
     * this. Once the money has landed the file is the record of what was
     * presented, and it stops.
     */
    public function update(ExportShipment $export, array $input): ExportShipment
    {
        if ($export->status === 'Realised') {
            throw new DomainRuleException(
                'The proceeds are in. This file is the record of what was presented to the '
                .'bank and does not change afterwards.',
                'export_realised'
            );
        }

        $export->fill($this->documentFields($input))->save();

        return $export->refresh();
    }

    /**
     * Move the file on.
     *
     * Each step asks for what that step actually needs, and refuses without it.
     * The requirements are not paperwork for its own sake — each is the thing
     * whose absence causes the next step to fail.
     */
    public function advance(ExportShipment $export, string $status, array $input): ExportShipment
    {
        if ($export->status === 'Realised') {
            throw new DomainRuleException(
                'The proceeds are already in against this shipment.',
                'export_realised'
            );
        }

        if ($status === 'Cancelled') {
            return $this->cancel($export, $input['remarks'] ?? null);
        }

        if ($status === 'Discrepant') {
            if (empty($input['remarks'])) {
                throw new DomainRuleException(
                    'Say what the bank found. A discrepancy nobody wrote down is one nobody '
                    .'can correct, and it is the buyer\'s opening to renegotiate a price on '
                    .'goods that have already left.',
                    'discrepancy_reason_required'
                );
            }

            $export->forceFill([
                'status' => 'Discrepant',
                'remarks' => $input['remarks'],
            ])->save();

            return $export->refresh();
        }

        $target = array_search($status, ExportShipment::SEQUENCE, true);

        if ($target === false) {
            throw new DomainRuleException("'{$status}' is not a step in the export file.", 'unknown_status');
        }

        // Discrepant sits outside the line: correcting a refused set may put it
        // back at any step, so it is only from within the line that the file
        // has to move forwards.
        if ($export->status !== 'Discrepant' && $target <= $export->stageIndex()) {
            throw new DomainRuleException(
                "This file is already {$export->status}. Export paperwork moves forwards; where "
                .'the bank sends a set back, record the discrepancy instead.',
                'not_forwards'
            );
        }

        // Documents sent with the step are kept, not merely checked. A caller
        // who supplies the packing list while marking a set prepared means the
        // set now has one — validating against it and then throwing it away
        // would refuse the next step for a document the caller had just given.
        $changes = $this->documentFields($input) + ['status' => $status];

        if ($status === 'Documents Prepared') {
            $this->assertDocumentsExist($export, $input);
        }

        if ($status === 'Submitted To Bank') {
            $this->assertDocumentsExist($export, $input);

            $changes['doc_submission_date'] = $input['doc_submission_date']
                ?? $export->doc_submission_date?->toDateString()
                ?? now()->toDateString();

            $changes['bank_id'] = $input['bank_id'] ?? $export->bank_id;

            if (! $changes['bank_id']) {
                throw new DomainRuleException(
                    'Say which bank the documents went to. It is who the proceeds will be '
                    .'chased from.',
                    'bank_required'
                );
            }
        }

        if ($status === 'Negotiated') {
            $changes['negotiation_date'] = $input['negotiation_date']
                ?? $export->negotiation_date?->toDateString()
                ?? now()->toDateString();
        }

        if ($status === 'Realised') {
            if (empty($input['realised_amount'])) {
                throw new DomainRuleException(
                    'Record what actually came back. The figure the bank credited is rarely '
                    .'the invoice to the last cent, and the difference is what a reconciliation '
                    .'is made of.',
                    'realised_amount_required'
                );
            }

            $changes['realised_amount'] = $input['realised_amount'];
            $changes['realisation_date'] = $input['realisation_date'] ?? now()->toDateString();
            $changes['currency_code'] = $input['currency_code'] ?? $export->currency_code;
        }

        if (! empty($input['remarks'])) {
            $changes['remarks'] = $input['remarks'];
        }

        $export->forceFill($changes + ['handled_by' => ActingContext::userId()])->save();

        return $export->refresh();
    }

    public function cancel(ExportShipment $export, ?string $reason): ExportShipment
    {
        if ($export->status === 'Realised') {
            throw new DomainRuleException(
                'The money is in. A file that has been realised is not cancelled.',
                'export_realised'
            );
        }

        $export->forceFill([
            'status' => 'Cancelled',
            'remarks' => $reason ?? $export->remarks,
        ])->save();

        return $export->refresh();
    }

    /**
     * A set is an invoice and a packing list at minimum.
     *
     * Every buyer's credit asks for more than this and each asks for something
     * different, so the rest is not something to hard-code. These two are the
     * ones no export has ever gone without.
     */
    private function assertDocumentsExist(ExportShipment $export, array $input): void
    {
        $invoice = $input['export_invoice_no'] ?? $export->export_invoice_no;
        $packing = $input['packing_list_no'] ?? $export->packing_list_no;

        $missing = array_filter([
            $invoice ? null : 'the export invoice number',
            $packing ? null : 'the packing list number',
        ]);

        if ($missing !== []) {
            throw new DomainRuleException(
                'The set is not complete without '.implode(' and ', $missing)
                .'. A bank that receives an incomplete set raises a discrepancy.',
                'documents_incomplete'
            );
        }
    }

    /** @return array<string, mixed> */
    private function documentFields(array $input): array
    {
        return array_intersect_key($input, array_flip([
            'export_lc_no', 'export_invoice_no', 'packing_list_no', 'bl_awb_no',
            'coo_no', 'gsp_no', 'exp_form_no', 'customs_ref', 'currency_code',
            'bank_id', 'remarks',
        ]));
    }
}
