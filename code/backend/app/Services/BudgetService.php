<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\Budget;
use App\Models\Style;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * Spending ceilings, and the only sanctioned way to move one.
 *
 * The client called this "not a procedural signature — the real control", and
 * the shape of this class follows from that. A ceiling is set once and then
 * only ever revised through sp_revise_budget, which writes the reason before it
 * writes the figure. Nothing here adds a rule of its own: the procedure refuses
 * a cut below money already committed, and the budget's trigger refuses any
 * change that arrives without a revision beside it.
 */
class BudgetService
{
    /**
     * Allocate a ceiling for a buyer, style and stage.
     *
     * The scope is unique in the database (Q8), so a second allocation for the
     * same grain is a revision of the first rather than a new row. Saying so
     * here means the caller gets an explanation instead of a duplicate-key
     * error out of MySQL.
     */
    public function create(array $input): Budget
    {
        $companyId = ActingContext::companyId();

        $existing = Budget::query()
            ->where('buyer_id', $input['buyer_id'])
            ->where('style_id', $input['style_id'])
            ->where('budget_type', $input['budget_type'] ?? 'BULK')
            ->first();

        if ($existing) {
            throw new DomainRuleException(
                "This buyer and style already hold a {$existing->budget_type} budget "
                ."({$existing->budget_no}). Revise that one — a second ceiling for the "
                .'same work would mean neither is the limit.',
                'budget_exists',
                409
            );
        }

        $this->assertStyleBelongsToBuyer($input['style_id'], $input['buyer_id']);

        return DB::transaction(function () use ($input, $companyId) {
            $number = $input['budget_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'BUDGET'],
                ['number']
            )['number'];

            $budget = new Budget;
            $budget->fill([
                'budget_no' => $number,
                'buyer_id' => $input['buyer_id'],
                'style_id' => $input['style_id'],
                'season_id' => $input['season_id'] ?? null,
                'budget_type' => $input['budget_type'] ?? 'BULK',
                'allocated_amount' => $input['allocated_amount'],
                // Q9 — every ceiling is accounted for in USD, whatever the
                // supplier invoices in.
                'currency_code' => 'USD',
                'status' => $input['status'] ?? 'Active',
                'valid_from' => $input['valid_from'] ?? null,
                'valid_to' => $input['valid_to'] ?? null,
                'remarks' => $input['remarks'] ?? null,
                'allocated_by' => ActingContext::userId(),
                'allocated_at' => now(),
            ]);
            $budget->company_id = $companyId;
            $budget->save();

            return $budget->refresh();
        });
    }

    /**
     * Move a ceiling (Q11).
     *
     * sp_revise_budget writes the revision first and the budget second, in one
     * transaction, so there is no moment at which a changed figure exists
     * without the reason for it.
     */
    public function revise(Budget $budget, float $newAmount, string $reason): Budget
    {
        if (trim($reason) === '') {
            throw new DomainRuleException(
                'Say why the ceiling is moving. Somebody reading this approval next '
                .'season will have only the reason to go on.',
                'reason_required'
            );
        }

        if (abs($newAmount - (float) $budget->allocated_amount) < 0.005) {
            throw new DomainRuleException(
                'That is the ceiling it already holds.',
                'no_change'
            );
        }

        StoredProcedure::call('sp_revise_budget', [
            $budget->getKey(),
            $newAmount,
            $reason,
            ActingContext::userId(),
        ]);

        return $budget->refresh();
    }

    /**
     * Close a ceiling, or reopen one.
     *
     * Status is the one field a budget carries that is not money, so it is the
     * one thing that can be set without a revision. Closing does not release
     * committed money — an approved PI is still owed whether or not anybody
     * intends to allocate more.
     */
    public function setStatus(Budget $budget, string $status): Budget
    {
        $budget->forceFill(['status' => $status])->save();

        return $budget->refresh();
    }

    /**
     * The ceiling a Performa Invoice should be checked against.
     *
     * Matched on the grain the budget is held at — buyer, style and stage — so
     * a sample PI meets the sample ceiling and a bulk PI the bulk one. Returns
     * null when no ceiling has been set, which is not an error: the database
     * lets a PI be approved without one, and the approval records that it had
     * none rather than pretending it passed a check.
     */
    public function forScope(?int $buyerId, ?int $styleId, string $stage): ?Budget
    {
        if (! $buyerId || ! $styleId) {
            return null;
        }

        return Budget::query()
            ->where('buyer_id', $buyerId)
            ->where('style_id', $styleId)
            ->where('budget_type', $stage)
            ->active()
            ->first();
    }

    /**
     * A style belongs to a buyer. Allocating a ceiling for a pair that does not
     * exist would produce a budget nothing could ever be charged to.
     */
    private function assertStyleBelongsToBuyer(int $styleId, int $buyerId): void
    {
        $style = Style::query()->find($styleId);

        if (! $style) {
            throw new DomainRuleException('No such style.', 'not_found', 404);
        }

        if ($style->buyer_id !== null && (int) $style->buyer_id !== $buyerId) {
            throw new DomainRuleException(
                "Style {$style->style_no} belongs to another buyer, so a ceiling held "
                .'against this one could never be spent.',
                'style_buyer_mismatch'
            );
        }
    }
}
