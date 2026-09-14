<?php

namespace App\Http\Controllers;

use App\Models\Budget;
use App\Models\FxRate;
use App\Models\SupplierPi;
use App\Services\BudgetService;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Spending ceilings.
 *
 * Read by anyone who holds the budget module — management reads it without
 * being able to move a figure — and written only by GM Boss, whose role is the
 * only one granted write on it.
 *
 * Three of the four amounts on a budget are never posted here: committed
 * follows from approvals, spent from payments, and remaining is generated from
 * both. The only figure a request can set is the ceiling itself, and only
 * through revise(), which records why it moved.
 */
class BudgetController extends Controller
{
    public function __construct(private readonly BudgetService $budgets) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'budget_type' => ['nullable', 'in:SAMPLE,BULK'],
            'status' => ['nullable', 'string', 'max:20'],
            'health' => ['nullable', 'in:Not Set,Healthy,Warning,Critical,Exhausted'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $query = Budget::query()
            ->with(['buyer:buyer_id,buyer_code,buyer_name', 'style:style_id,style_no,style_name', 'season', 'allocatedBy:user_id,full_name'])
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['budget_type'] ?? null, fn ($q, $v) => $q->where('budget_type', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('budget_no', 'like', "%{$v}%")
                        ->orWhereHas('style', fn ($s) => $s->where('style_no', 'like', "%{$v}%"))
                        ->orWhereHas('buyer', fn ($b) => $b->where('buyer_name', 'like', "%{$v}%"));
                });
            })
            ->when($filters['health'] ?? null, fn ($q, $v) => $q->health($v))
            ->orderByDesc('budget_id');

        $page = $query->paginate($filters['per_page'] ?? 50);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (Budget $b) => $this->summary($b))->values()
        );
    }

    /**
     * What the module's dashboard opens on: the money as a whole, and how many
     * ceilings are in trouble.
     */
    public function summaryTotals(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'budget_type' => ['nullable', 'in:SAMPLE,BULK'],
        ]);

        $budgets = Budget::query()
            ->when($filters['budget_type'] ?? null, fn ($q, $v) => $q->where('budget_type', $v))
            ->get();

        $health = ['Not Set' => 0, 'Healthy' => 0, 'Warning' => 0, 'Critical' => 0, 'Exhausted' => 0];

        foreach ($budgets as $budget) {
            $health[$budget->health()]++;
        }

        return ApiResponse::ok([
            'currency' => 'USD',
            'budget_count' => $budgets->count(),
            'allocated' => round((float) $budgets->sum('allocated_amount'), 2),
            'committed' => round((float) $budgets->sum('committed_amount'), 2),
            'spent' => round((float) $budgets->sum('spent_amount'), 2),
            'remaining' => round((float) $budgets->sum('remaining_amount'), 2),
            'health' => $health,
            'awaiting_decision' => SupplierPi::query()->awaitingDecision()->count(),
        ]);
    }

    public function show(int $id): JsonResponse
    {
        $budget = Budget::query()
            ->with([
                'buyer', 'style', 'season', 'allocatedBy:user_id,full_name',
                'revisions.revisedBy:user_id,full_name',
                'supplierPis.supplier:supplier_id,supplier_code,supplier_name',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->detail($budget));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'buyer_id' => ['required', 'integer'],
            'style_id' => ['required', 'integer'],
            'season_id' => ['nullable', 'integer'],
            'budget_type' => ['nullable', 'in:SAMPLE,BULK'],
            'allocated_amount' => ['required', 'numeric', 'min:0'],
            'valid_from' => ['nullable', 'date'],
            'valid_to' => ['nullable', 'date', 'after_or_equal:valid_from'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'budget_no' => ['nullable', 'string', 'max:40'],
        ]);

        return ApiResponse::created($this->detail($this->budgets->create($data)));
    }

    /**
     * Move a ceiling. The reason is required by the procedure, by the trigger
     * behind it and by the validation here — three refusals for one rule,
     * because this is the field the whole revision history rests on.
     */
    public function revise(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'allocated_amount' => ['required', 'numeric', 'min:0'],
            'reason' => ['required', 'string', 'max:500'],
        ]);

        $budget = Budget::query()->findOrFail($id);

        $revised = $this->budgets->revise(
            $budget,
            (float) $data['allocated_amount'],
            $data['reason']
        );

        return ApiResponse::ok($this->detail($revised->load('revisions.revisedBy:user_id,full_name')));
    }

    public function setStatus(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'status' => ['required', 'in:Draft,Active,Closed,Cancelled'],
        ]);

        $budget = Budget::query()->findOrFail($id);

        return ApiResponse::ok($this->detail($this->budgets->setStatus($budget, $data['status'])));
    }

    /**
     * The rates a PI will be converted at.
     *
     * Kept on the budget module rather than a settings screen: the rate is part
     * of the decision, and the person who approves against a ceiling in USD is
     * the person who should see what a BDT invoice is being read as.
     */
    public function fxRates(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'currency_code' => ['nullable', 'string', 'size:3'],
            'current_only' => ['nullable', 'boolean'],
        ]);

        $rates = FxRate::query()
            ->with('enteredBy:user_id,full_name')
            ->when($filters['currency_code'] ?? null, fn ($q, $v) => $q->where('currency_code', strtoupper($v)))
            ->when($filters['current_only'] ?? false, fn ($q) => $q->whereNull('effective_to'))
            ->orderBy('currency_code')
            ->orderByDesc('effective_from')
            ->get();

        return ApiResponse::ok($rates->map(fn (FxRate $r) => [
            'id' => $r->rate_id,
            'currency_code' => $r->currency_code,
            'rate_to_usd' => (float) $r->rate_to_usd,
            'effective_from' => $r->effective_from?->toDateString(),
            'effective_to' => $r->effective_to?->toDateString(),
            'source' => $r->rate_source,
            'entered_by' => $r->enteredBy?->full_name,
            'is_current' => $r->effective_to === null,
        ]));
    }

    /**
     * Enter a rate.
     *
     * A rate is never edited. Today's rate becomes yesterday's the moment a new
     * one is entered, and the old row is closed rather than overwritten, so an
     * approval made under it can still be reproduced.
     */
    public function storeFxRate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'currency_code' => ['required', 'string', 'size:3'],
            'rate_to_usd' => ['required', 'numeric', 'gt:0'],
            'effective_from' => ['required', 'date'],
            'rate_source' => ['nullable', 'string', 'max:80'],
        ]);

        $currency = strtoupper($data['currency_code']);

        $previous = FxRate::query()
            ->where('currency_code', $currency)
            ->whereNull('effective_to')
            ->orderByDesc('effective_from')
            ->first();

        if ($previous && $previous->effective_from->toDateString() < $data['effective_from']) {
            $previous->forceFill([
                'effective_to' => Carbon::parse($data['effective_from'])->subDay()->toDateString(),
            ])->save();
        }

        $rate = FxRate::query()->create([
            'currency_code' => $currency,
            'rate_to_usd' => $data['rate_to_usd'],
            'effective_from' => $data['effective_from'],
            'rate_source' => $data['rate_source'] ?? null,
            'entered_by' => ActingContext::userId(),
        ]);

        return ApiResponse::created([
            'id' => $rate->rate_id,
            'currency_code' => $rate->currency_code,
            'rate_to_usd' => (float) $rate->rate_to_usd,
            'effective_from' => $rate->effective_from?->toDateString(),
        ]);
    }

    private function summary(Budget $b): array
    {
        return [
            'id' => $b->budget_id,
            'budget_no' => $b->budget_no,
            'buyer' => $b->buyer?->buyer_name,
            'buyer_id' => $b->buyer_id,
            'style_no' => $b->style?->style_no,
            'style_name' => $b->style?->style_name,
            'style_id' => $b->style_id,
            'season' => $b->season?->season_code,
            'budget_type' => $b->budget_type,
            'currency' => $b->currency_code,
            'allocated' => (float) $b->allocated_amount,
            'committed' => (float) $b->committed_amount,
            'spent' => (float) $b->spent_amount,
            'remaining' => (float) $b->remaining_amount,
            'utilisation_pct' => (float) $b->utilisation_pct,
            'health' => $b->health(),
            'status' => $b->status,
            'allocated_by' => $b->allocatedBy?->full_name,
            'allocated_at' => $b->allocated_at?->toIso8601String(),
        ];
    }

    private function detail(Budget $b): array
    {
        return $this->summary($b) + [
            'valid_from' => $b->valid_from?->toDateString(),
            'valid_to' => $b->valid_to?->toDateString(),
            'remarks' => $b->remarks,
            'revisions' => $b->relationLoaded('revisions')
                ? $b->revisions->map(fn ($r) => [
                    'id' => $r->revision_id,
                    'revision_no' => $r->revision_no,
                    'previous_amount' => (float) $r->previous_amount,
                    'new_amount' => (float) $r->new_amount,
                    'delta' => (float) $r->delta_amount,
                    'reason' => $r->reason,
                    'revised_by' => $r->revisedBy?->full_name,
                    'revised_at' => $r->revised_at?->toIso8601String(),
                ])->values()
                : [],
            'invoices' => $b->relationLoaded('supplierPis')
                ? $b->supplierPis->map(fn ($pi) => [
                    'id' => $pi->pi_id,
                    'pi_no' => $pi->pi_no,
                    'supplier' => $pi->supplier?->supplier_name,
                    'currency' => $pi->currency_code,
                    'amount' => (float) $pi->total_amount,
                    'amount_usd' => $pi->total_amount_usd === null ? null : (float) $pi->total_amount_usd,
                    'status' => $pi->status,
                    'pi_date' => $pi->pi_date?->toDateString(),
                ])->values()
                : [],
        ];
    }
}
