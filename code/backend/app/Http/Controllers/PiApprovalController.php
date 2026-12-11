<?php

namespace App\Http\Controllers;

use App\Models\FxRate;
use App\Models\PiApproval;
use App\Models\SupplierPi;
use App\Services\SupplierPiService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The gate.
 *
 * The client's own words: "this is not a procedural signature, it is the real
 * control." So the queue is not a list of documents — it is a list of decisions
 * waiting to be made, and every row already carries the thing the decision
 * turns on: what the invoice comes to in USD at today's rate, what the ceiling
 * has left, and whether the one fits inside the other.
 *
 * Behind the budget module rather than sourcing, because GM Boss decides
 * without holding a merchandiser's screens. Opening the module is not authority
 * to approve: the procedure checks approval_authorities, and refuses an
 * approver who holds none or whose limit the invoice exceeds.
 */
class PiApprovalController extends Controller
{
    public function __construct(private readonly SupplierPiService $pis) {}

    /**
     * What is waiting, oldest first — the one sitting longest is the one
     * holding up a supplier.
     */
    public function queue(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'supplier_id' => ['nullable', 'integer'],
            'buyer_id' => ['nullable', 'integer'],
            'sourcing_stage' => ['nullable', 'in:SAMPLE,BULK'],
            'budget_check' => ['nullable', 'in:Within budget,Over budget,No budget set'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = SupplierPi::query()
            ->awaitingDecision()
            ->with([
                'supplier:supplier_id,supplier_code,supplier_name,supplier_type,country',
                'buyer:buyer_id,buyer_name',
                'style:style_id,style_no,style_name',
                'purchaseOrder:po_id,po_number',
                'budget',
            ])
            ->withCount('lines')
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['sourcing_stage'] ?? null, fn ($q, $v) => $q->where('sourcing_stage', $v))
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('pi_no', 'like', "%{$v}%")
                        ->orWhere('supplier_pi_ref', 'like', "%{$v}%")
                        ->orWhereHas('supplier', fn ($s) => $s->where('supplier_name', 'like', "%{$v}%"))
                        ->orWhereHas('purchaseOrder', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
                });
            })
            ->orderBy('pi_date')
            ->orderBy('pi_id')
            ->paginate($filters['per_page'] ?? 50);

        $rates = $this->ratesInForce();

        $rows = collect($page->items())
            ->map(fn (SupplierPi $pi) => $this->queueRow($pi, $rates))
            ->when(
                $filters['budget_check'] ?? null,
                fn ($rows, $check) => $rows->filter(fn ($row) => $row['budget_check'] === $check)
            )
            ->values();

        return ApiResponse::paginated($page, $rows);
    }

    /**
     * One invoice, as the person deciding on it needs to see it: the lines, the
     * conversion, the ceiling, and every earlier decision on the same document.
     */
    public function show(int $id): JsonResponse
    {
        $pi = SupplierPiController::loadFull($id);

        return ApiResponse::ok(
            SupplierPiController::detail($pi)
            + $this->budgetCheck($pi, $this->ratesInForce())
        );
    }

    /**
     * Approve or refuse.
     *
     * Nothing is decided in this method. sp_approve_supplier_pi converts at the
     * rate in force, checks the approver's authority and the remaining ceiling,
     * writes the decision and moves the committed figure — one transaction, so
     * a budget can never show money committed against an approval that was not
     * recorded, or an approval whose money never landed.
     */
    public function decide(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'decision' => ['required', 'in:Approved,Rejected'],
            // Required on a rejection by the procedure as well. A price refused
            // without a reason leaves the merchandiser nothing to negotiate on.
            'remarks' => ['nullable', 'string', 'max:500'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $pi = SupplierPi::query()->findOrFail($id);

        $this->pis->decide(
            $pi,
            $data['decision'],
            $data['reason'] ?? $data['remarks'] ?? null
        );

        return ApiResponse::ok(SupplierPiController::detail(SupplierPiController::loadFull($id)));
    }

    /**
     * What has been decided, and by whom.
     *
     * The record the client asked for when they said an approval must be
     * traceable: each row carries the rate applied and the balance the ceiling
     * stood at before and after, so a decision can be re-read without depending
     * on today's rate or today's budget.
     */
    public function decisions(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'decision' => ['nullable', 'in:Approved,Rejected'],
            'budget_id' => ['nullable', 'integer'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        // pi_approvals carries no company of its own; it is reached through the
        // invoice, which is company-scoped — so the join is what keeps a BWSL
        // approver out of DISL's decisions.
        $page = PiApproval::query()
            ->whereIn('pi_id', SupplierPi::query()->select('pi_id'))
            ->with(['pi:pi_id,pi_no,supplier_id,style_id', 'pi.supplier:supplier_id,supplier_name', 'budget:budget_id,budget_no', 'approvedBy:user_id,full_name'])
            ->when($filters['decision'] ?? null, fn ($q, $v) => $q->where('decision', $v))
            ->when($filters['budget_id'] ?? null, fn ($q, $v) => $q->where('budget_id', $v))
            ->when($filters['from'] ?? null, fn ($q, $v) => $q->whereDate('decision_date', '>=', $v))
            ->when($filters['to'] ?? null, fn ($q, $v) => $q->whereDate('decision_date', '<=', $v))
            ->orderByDesc('approval_id')
            ->paginate($filters['per_page'] ?? 50);

        return ApiResponse::paginated($page, collect($page->items())->map(fn (PiApproval $a) => [
            'id' => $a->approval_id,
            'pi_id' => $a->pi_id,
            'pi_no' => $a->pi?->pi_no,
            'supplier' => $a->pi?->supplier?->supplier_name,
            'budget_no' => $a->budget?->budget_no,
            'attempt_no' => $a->attempt_no,
            'decision' => $a->decision,
            'amount' => (float) $a->pi_amount,
            'currency' => $a->pi_currency,
            'fx_rate_used' => (float) $a->fx_rate_used,
            'amount_usd' => (float) $a->pi_amount_usd,
            'budget_remaining_before' => $a->budget_remaining_before === null ? null : (float) $a->budget_remaining_before,
            'budget_remaining_after' => $a->budget_remaining_after === null ? null : (float) $a->budget_remaining_after,
            'decision_date' => $a->decision_date?->toDateString(),
            'approved_by' => $a->approvedBy?->full_name,
            'remarks' => $a->remarks,
            'rejection_reason' => $a->rejection_reason,
        ])->values());
    }

    /**
     * Today's rate per currency, read once for the whole page rather than once
     * per row.
     */
    private function ratesInForce(): array
    {
        $today = now()->toDateString();

        return FxRate::query()
            ->whereDate('effective_from', '<=', $today)
            ->where(fn ($q) => $q->whereNull('effective_to')->orWhereDate('effective_to', '>=', $today))
            ->orderBy('effective_from')
            ->get(['currency_code', 'rate_to_usd'])
            // Ordered ascending, so the latest rate for a currency is the one
            // left standing in the map.
            ->reduce(function (array $carry, FxRate $rate) {
                $carry[$rate->currency_code] = (float) $rate->rate_to_usd;

                return $carry;
            }, []);
    }

    private function queueRow(SupplierPi $pi, array $rates): array
    {
        return SupplierPiController::summary($pi)
            + $this->budgetCheck($pi, $rates)
            + [
                'days_waiting' => $pi->pi_date
                    ? (int) $pi->pi_date->diffInDays(now()->startOfDay())
                    : null,
            ];
    }

    /**
     * What the invoice comes to today, and whether the ceiling can absorb it.
     *
     * Deliberately the same arithmetic the procedure will do at the moment of
     * the decision — not a stored figure — because a rate entered this morning
     * must move this screen before anybody approves against yesterday's.
     *
     * "No rate on file" is reported rather than assumed to be 1: an invoice in
     * a currency the system cannot convert is exactly the one that must not be
     * waved through.
     */
    private function budgetCheck(SupplierPi $pi, array $rates): array
    {
        $rate = $rates[$pi->currency_code] ?? null;
        $usd = $rate === null ? null : round((float) $pi->total_amount * $rate, 2);
        $remaining = $pi->budget ? (float) $pi->budget->remaining_amount : null;

        $check = match (true) {
            $pi->budget === null => 'No budget set',
            $usd === null => 'No exchange rate',
            $usd > $remaining => 'Over budget',
            default => 'Within budget',
        };

        return [
            'rate_today' => $rate,
            'amount_usd_today' => $usd,
            'budget_allocated' => $pi->budget ? (float) $pi->budget->allocated_amount : null,
            // budget_remaining is already on the summary this is merged into.
            'budget_remaining_after' => $usd === null || $remaining === null ? null : round($remaining - $usd, 2),
            'budget_check' => $check,
        ];
    }
}
