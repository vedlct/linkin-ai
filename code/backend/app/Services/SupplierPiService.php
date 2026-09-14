<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\Budget;
use App\Models\FxRate;
use App\Models\Material;
use App\Models\SupplierPi;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * Performa Invoices, and the gate they pass through.
 *
 * The decision itself is not made here. sp_approve_supplier_pi checks the
 * approver's authority, converts at the rate in force, compares the converted
 * figure against the remaining ceiling, writes the decision and moves the
 * budget — in one transaction, because a committed amount that does not match
 * the approvals behind it is the failure this module exists to prevent.
 *
 * What this class does is everything around that: raising the document, keeping
 * its lines, deciding which ceiling it is checked against, and refusing to let
 * it be edited once it has been sent for a decision.
 */
class SupplierPiService
{
    public function __construct(private readonly BudgetService $budgets) {}

    /**
     * Raise a Performa Invoice.
     *
     * The budget is resolved rather than asked for: a PI is checked against the
     * ceiling for its buyer, style and stage, and letting a caller name a
     * different one would make the gate a matter of which id was typed. A
     * caller may still pass budget_id explicitly — for a PI raised against a
     * style the order does not name — and it is verified below.
     */
    public function create(array $input, array $lines = []): SupplierPi
    {
        $companyId = ActingContext::companyId();
        $stage = $input['sourcing_stage'] ?? 'BULK';

        return DB::transaction(function () use ($input, $lines, $companyId, $stage) {
            $number = $input['pi_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'PI'],
                ['number']
            )['number'];

            if (SupplierPi::query()->where('pi_no', $number)->exists()) {
                throw new DomainRuleException(
                    "Performa Invoice {$number} already exists in this company.",
                    'duplicate_pi_number',
                    409
                );
            }

            $budget = $this->resolveBudget($input, $stage);

            $pi = new SupplierPi;
            $pi->fill([
                'pi_no' => $number,
                'supplier_pi_ref' => $input['supplier_pi_ref'] ?? null,
                'supplier_id' => $input['supplier_id'],
                'buyer_id' => $input['buyer_id'] ?? null,
                'style_id' => $input['style_id'] ?? null,
                'po_id' => $input['po_id'] ?? null,
                'sample_round_id' => $input['sample_round_id'] ?? null,
                'sourcing_stage' => $stage,
                'budget_id' => $budget?->getKey(),
                'pi_date' => $input['pi_date'] ?? now()->toDateString(),
                'valid_until' => $input['valid_until'] ?? null,
                'currency_code' => $input['currency_code'],
                'total_amount' => $input['total_amount'],
                'payment_terms' => $input['payment_terms'] ?? null,
                'delivery_terms' => $input['delivery_terms'] ?? null,
                'expected_delivery' => $input['expected_delivery'] ?? null,
                'status' => 'Draft',
                'replaces_pi_id' => $input['replaces_pi_id'] ?? null,
                'remarks' => $input['remarks'] ?? null,
                'created_by' => ActingContext::userId(),
            ]);
            $pi->company_id = $companyId;
            $pi->save();

            if ($lines !== []) {
                $this->writeLines($pi, $lines);
            }

            return $pi->refresh();
        });
    }

    /**
     * Replace the lines of a document nobody has decided on yet.
     */
    public function replaceLines(SupplierPi $pi, array $lines): SupplierPi
    {
        $this->assertEditable($pi);

        DB::transaction(function () use ($pi, $lines) {
            $pi->lines()->delete();
            $this->writeLines($pi, $lines);
        });

        return $pi->refresh()->load('lines.material');
    }

    /**
     * Amend a document that is still a draft.
     */
    public function update(SupplierPi $pi, array $input): SupplierPi
    {
        $this->assertEditable($pi);

        // A change of buyer, style or stage moves which ceiling this document
        // meets, so the budget is resolved again rather than left pointing at
        // the one that suited the old scope.
        $scopeChanged = array_key_exists('buyer_id', $input)
            || array_key_exists('style_id', $input)
            || array_key_exists('sourcing_stage', $input)
            || array_key_exists('budget_id', $input);

        $pi->fill(array_intersect_key($input, array_flip([
            'supplier_pi_ref', 'supplier_id', 'buyer_id', 'style_id', 'po_id',
            'sample_round_id', 'sourcing_stage', 'pi_date', 'valid_until',
            'currency_code', 'total_amount', 'payment_terms', 'delivery_terms',
            'expected_delivery', 'remarks',
        ])));

        if ($scopeChanged) {
            $budget = $this->resolveBudget([
                'budget_id' => $input['budget_id'] ?? null,
                'buyer_id' => $pi->buyer_id,
                'style_id' => $pi->style_id,
            ], $pi->sourcing_stage);

            $pi->budget_id = $budget?->getKey();
        }

        $pi->save();

        return $pi->refresh();
    }

    /**
     * Send the document for a decision.
     *
     * From here it is read-only. That is the point of the gate: GM Boss decides
     * on the document the merchandiser sent, not on whatever it has become
     * since.
     */
    public function submit(SupplierPi $pi): SupplierPi
    {
        if ($pi->status !== 'Draft') {
            throw new DomainRuleException(
                "This invoice is already {$pi->status}.",
                'not_a_draft'
            );
        }

        if ($pi->lines()->count() === 0) {
            throw new DomainRuleException(
                'A Performa Invoice with no materials cannot be sent for approval — there '
                .'would be nothing to check the price of.',
                'no_lines'
            );
        }

        $this->assertRateExists($pi->currency_code);

        $pi->forceFill(['status' => 'Submitted'])->save();

        return $pi->refresh();
    }

    /**
     * GM Boss decides.
     *
     * Everything consequential happens inside the procedure. A rejection closes
     * the document for good — Q12 — and the merchandiser raises a replacement
     * rather than editing what was refused.
     */
    public function decide(SupplierPi $pi, string $decision, ?string $remarks): SupplierPi
    {
        if (! $pi->awaitsDecision()) {
            throw new DomainRuleException(
                "Only an invoice awaiting a decision can be decided; this one is {$pi->status}.",
                'not_awaiting_decision'
            );
        }

        StoredProcedure::callReturning('sp_approve_supplier_pi', [
            $pi->getKey(),
            $decision,
            ActingContext::userId(),
            $remarks,
        ], ['approval_id']);

        return $pi->refresh()->load(['approvals.approvedBy', 'budget']);
    }

    /**
     * Raise a replacement for a document that was refused (Q12).
     *
     * The new invoice carries the old one's scope unless the caller changes it,
     * and points back at it, so the negotiation reads as one thread rather than
     * as two unrelated documents that happen to name the same supplier.
     */
    public function raiseReplacement(SupplierPi $rejected, array $input, array $lines = []): SupplierPi
    {
        if ($rejected->status !== 'Rejected') {
            throw new DomainRuleException(
                'A replacement is only raised for an invoice that was rejected. This one is '
                ."{$rejected->status}.",
                'not_rejected'
            );
        }

        $carried = [
            'supplier_id' => $rejected->supplier_id,
            'buyer_id' => $rejected->buyer_id,
            'style_id' => $rejected->style_id,
            'po_id' => $rejected->po_id,
            'sample_round_id' => $rejected->sample_round_id,
            'sourcing_stage' => $rejected->sourcing_stage,
            'currency_code' => $rejected->currency_code,
            'payment_terms' => $rejected->payment_terms,
            'delivery_terms' => $rejected->delivery_terms,
            'expected_delivery' => $rejected->expected_delivery?->toDateString(),
        ];

        $pi = $this->create(
            array_merge($carried, $input, ['replaces_pi_id' => $rejected->getKey()]),
            $lines
        );

        // The refused document's lines are the usual starting point: a
        // renegotiation normally moves the price, not the materials.
        if ($lines === []) {
            $this->copyLines($rejected, $pi);
        }

        return $pi->refresh()->load('lines.material');
    }

    /**
     * Withdraw a document nobody has decided on.
     *
     * Never a decided one: an approved invoice has moved money against a
     * budget, and a rejected one is the record of why a price was refused.
     */
    public function cancel(SupplierPi $pi, ?string $reason): SupplierPi
    {
        if (! in_array($pi->status, ['Draft', 'Submitted', 'Pending Approval'], true)) {
            throw new DomainRuleException(
                "An invoice that is {$pi->status} cannot be withdrawn.",
                'not_withdrawable'
            );
        }

        $pi->forceFill([
            'status' => 'Cancelled',
            'remarks' => $reason ?? $pi->remarks,
        ])->save();

        return $pi->refresh();
    }

    /**
     * Which ceiling this document is checked against.
     */
    private function resolveBudget(array $input, string $stage): ?Budget
    {
        if (! empty($input['budget_id'])) {
            $budget = Budget::query()->find($input['budget_id']);

            if (! $budget) {
                throw new DomainRuleException('No such budget.', 'not_found', 404);
            }

            return $budget;
        }

        return $this->budgets->forScope(
            $input['buyer_id'] ?? null,
            $input['style_id'] ?? null,
            $stage
        );
    }

    private function writeLines(SupplierPi $pi, array $lines): void
    {
        $materialUnits = Material::query()
            ->whereIn('material_id', array_column($lines, 'material_id'))
            ->pluck('uom_id', 'material_id');

        foreach ($lines as $line) {
            $uom = $line['uom_id'] ?? $materialUnits[$line['material_id']] ?? null;

            if ($uom === null) {
                throw new DomainRuleException(
                    "Material {$line['material_id']} has no unit of measure, so a quantity on "
                    .'it would be meaningless. Set one on the material first.',
                    'no_unit_of_measure'
                );
            }

            $pi->lines()->create([
                'requirement_id' => $line['requirement_id'] ?? null,
                'material_id' => $line['material_id'],
                'colour_id' => $line['colour_id'] ?? null,
                'uom_id' => $uom,
                'description' => $line['description'] ?? null,
                'quantity' => $line['quantity'],
                'unit_price' => $line['unit_price'],
                'remarks' => $line['remarks'] ?? null,
            ]);
        }
    }

    private function copyLines(SupplierPi $from, SupplierPi $to): void
    {
        foreach ($from->lines as $line) {
            $to->lines()->create([
                'requirement_id' => $line->requirement_id,
                'material_id' => $line->material_id,
                'colour_id' => $line->colour_id,
                'uom_id' => $line->uom_id,
                'description' => $line->description,
                'quantity' => $line->quantity,
                'unit_price' => $line->unit_price,
                'remarks' => $line->remarks,
            ]);
        }
    }

    private function assertEditable(SupplierPi $pi): void
    {
        if ($pi->isEditable()) {
            return;
        }

        throw new DomainRuleException(
            $pi->status === 'Rejected'
                ? 'A rejected invoice is not edited. Raise a replacement, so the price that was '
                  .'refused and the price that was agreed can both be read.'
                : "This invoice is {$pi->status} and can no longer be changed.",
            'pi_not_editable'
        );
    }

    /**
     * Approval converts at the rate in force, and refuses without one. Saying so
     * at submission means the invoice does not reach GM Boss only to be refused
     * for a reason that has nothing to do with the price.
     */
    private function assertRateExists(string $currency): void
    {
        if (FxRate::query()->inForce($currency)->exists()) {
            return;
        }

        throw new DomainRuleException(
            "No exchange rate is on file for {$currency}, so this invoice could not be "
            .'converted to USD for the budget check. Enter the rate first.',
            'no_fx_rate'
        );
    }
}
