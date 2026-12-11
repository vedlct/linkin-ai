<?php

namespace App\Http\Controllers;

use App\Models\SupplierPi;
use App\Services\SupplierPiService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The Performa Invoice as a document.
 *
 * This is the sourcing side of the gate: raising the invoice, keeping its
 * lines, sending it for a decision, and — when it comes back refused — raising
 * the replacement. The decision itself lives in PiApprovalController, behind
 * the budget module, because the person who decides is not the person who
 * negotiates and should not need the negotiator's screens.
 */
class SupplierPiController extends Controller
{
    public function __construct(private readonly SupplierPiService $pis) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'status' => ['nullable', 'string', 'max:30'],
            'supplier_id' => ['nullable', 'integer'],
            'buyer_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'budget_id' => ['nullable', 'integer'],
            'sourcing_stage' => ['nullable', 'in:SAMPLE,BULK'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = SupplierPi::query()
            ->with([
                'supplier:supplier_id,supplier_code,supplier_name,supplier_type,country',
                'buyer:buyer_id,buyer_name',
                'style:style_id,style_no,style_name',
                'purchaseOrder:po_id,po_number',
                'budget:budget_id,budget_no,allocated_amount,committed_amount,spent_amount,remaining_amount',
            ])
            ->withCount('lines')
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['budget_id'] ?? null, fn ($q, $v) => $q->where('budget_id', $v))
            ->when($filters['sourcing_stage'] ?? null, fn ($q, $v) => $q->where('sourcing_stage', $v))
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('pi_no', 'like', "%{$v}%")
                        ->orWhere('supplier_pi_ref', 'like', "%{$v}%")
                        ->orWhereHas('supplier', fn ($s) => $s->where('supplier_name', 'like', "%{$v}%"))
                        ->orWhereHas('purchaseOrder', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
                });
            })
            ->orderByDesc('pi_date')
            ->orderByDesc('pi_id')
            ->paginate($filters['per_page'] ?? 50);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (SupplierPi $pi) => self::summary($pi))->values()
        );
    }

    public function show(int $id): JsonResponse
    {
        return ApiResponse::ok(self::detail(self::loadFull($id)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request, creating: true);
        $lines = $data['lines'] ?? [];
        unset($data['lines']);

        $pi = $this->pis->create($data, $lines);

        return ApiResponse::created(self::detail(self::loadFull($pi->getKey())));
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $data = $this->validated($request, creating: false);
        unset($data['lines']);

        $pi = SupplierPi::query()->findOrFail($id);

        $this->pis->update($pi, $data);

        return ApiResponse::ok(self::detail(self::loadFull($id)));
    }

    public function replaceLines(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.requirement_id' => ['nullable', 'integer'],
            'lines.*.material_id' => ['required', 'integer'],
            'lines.*.colour_id' => ['nullable', 'integer'],
            'lines.*.uom_id' => ['nullable', 'integer'],
            'lines.*.description' => ['nullable', 'string', 'max:200'],
            'lines.*.quantity' => ['required', 'numeric', 'gt:0'],
            'lines.*.unit_price' => ['required', 'numeric', 'min:0'],
            'lines.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $pi = SupplierPi::query()->findOrFail($id);

        $this->pis->replaceLines($pi, $data['lines']);

        return ApiResponse::ok(self::detail(self::loadFull($id)));
    }

    public function submit(int $id): JsonResponse
    {
        $pi = SupplierPi::query()->findOrFail($id);

        $this->pis->submit($pi);

        return ApiResponse::ok(self::detail(self::loadFull($id)));
    }

    /**
     * Raise the replacement for an invoice that was refused (Q12).
     */
    public function replacement(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'total_amount' => ['required', 'numeric', 'gt:0'],
            'supplier_pi_ref' => ['nullable', 'string', 'max:60'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'pi_date' => ['nullable', 'date'],
            'valid_until' => ['nullable', 'date'],
            'expected_delivery' => ['nullable', 'date'],
            'payment_terms' => ['nullable', 'string', 'max:160'],
            'delivery_terms' => ['nullable', 'string', 'max:160'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'lines' => ['nullable', 'array'],
            'lines.*.material_id' => ['required_with:lines', 'integer'],
            'lines.*.requirement_id' => ['nullable', 'integer'],
            'lines.*.colour_id' => ['nullable', 'integer'],
            'lines.*.uom_id' => ['nullable', 'integer'],
            'lines.*.description' => ['nullable', 'string', 'max:200'],
            'lines.*.quantity' => ['required_with:lines', 'numeric', 'gt:0'],
            'lines.*.unit_price' => ['required_with:lines', 'numeric', 'min:0'],
        ]);

        $lines = $data['lines'] ?? [];
        unset($data['lines']);

        $rejected = SupplierPi::query()->findOrFail($id);

        $replacement = $this->pis->raiseReplacement($rejected, array_filter(
            $data,
            fn ($value) => $value !== null
        ), $lines);

        return ApiResponse::created(self::detail(self::loadFull($replacement->getKey())));
    }

    public function cancel(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $pi = SupplierPi::query()->findOrFail($id);

        $this->pis->cancel($pi, $data['reason'] ?? null);

        return ApiResponse::ok(self::detail(self::loadFull($id)));
    }

    private function validated(Request $request, bool $creating): array
    {
        $required = $creating ? 'required' : 'sometimes';

        return $request->validate([
            'supplier_id' => [$required, 'integer'],
            'currency_code' => [$required, 'string', 'size:3'],
            'total_amount' => [$required, 'numeric', 'gt:0'],
            'pi_no' => ['nullable', 'string', 'max:40'],
            'supplier_pi_ref' => ['nullable', 'string', 'max:60'],
            'buyer_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'sample_round_id' => ['nullable', 'integer'],
            'sourcing_stage' => ['nullable', 'in:SAMPLE,BULK'],
            'budget_id' => ['nullable', 'integer'],
            'pi_date' => ['nullable', 'date'],
            'valid_until' => ['nullable', 'date'],
            'payment_terms' => ['nullable', 'string', 'max:160'],
            'delivery_terms' => ['nullable', 'string', 'max:160'],
            'expected_delivery' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'lines' => ['nullable', 'array'],
            'lines.*.requirement_id' => ['nullable', 'integer'],
            'lines.*.material_id' => ['required_with:lines', 'integer'],
            'lines.*.colour_id' => ['nullable', 'integer'],
            'lines.*.uom_id' => ['nullable', 'integer'],
            'lines.*.description' => ['nullable', 'string', 'max:200'],
            'lines.*.quantity' => ['required_with:lines', 'numeric', 'gt:0'],
            'lines.*.unit_price' => ['required_with:lines', 'numeric', 'min:0'],
            'lines.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);
    }

    public static function loadFull(int $id): SupplierPi
    {
        return SupplierPi::query()
            ->with([
                'supplier', 'buyer', 'style', 'purchaseOrder:po_id,po_number',
                'budget', 'replaces:pi_id,pi_no,total_amount,currency_code,rejection_reason',
                'lines.material', 'lines.colour', 'lines.unitOfMeasure',
                'approvals.approvedBy:user_id,full_name',
                'createdBy:user_id,full_name',
            ])
            ->findOrFail($id);
    }

    /**
     * The row shape both this module and the approval queue show, so an invoice
     * reads the same to the person who raised it and the person deciding on it.
     */
    public static function summary(SupplierPi $pi): array
    {
        return [
            'id' => $pi->pi_id,
            'pi_no' => $pi->pi_no,
            'supplier_ref' => $pi->supplier_pi_ref,
            'supplier' => $pi->supplier?->supplier_name,
            'supplier_id' => $pi->supplier_id,
            // Foreign suppliers are paid by letter of credit and local ones by
            // transfer, so the origin is worth seeing before the decision.
            'supplier_origin' => $pi->supplier?->country === 'Bangladesh' ? 'Local' : 'Foreign',
            'buyer' => $pi->buyer?->buyer_name,
            'style_no' => $pi->style?->style_no,
            'po_number' => $pi->purchaseOrder?->po_number,
            'stage' => $pi->sourcing_stage,
            'currency' => $pi->currency_code,
            'amount' => (float) $pi->total_amount,
            'amount_usd' => $pi->total_amount_usd === null ? null : (float) $pi->total_amount_usd,
            'fx_rate_used' => $pi->fx_rate_used === null ? null : (float) $pi->fx_rate_used,
            'budget_no' => $pi->budget?->budget_no,
            'budget_id' => $pi->budget_id,
            'budget_remaining' => $pi->budget ? (float) $pi->budget->remaining_amount : null,
            'pi_date' => $pi->pi_date?->toDateString(),
            'expected_delivery' => $pi->expected_delivery?->toDateString(),
            'status' => $pi->status,
            'line_count' => $pi->lines_count ?? $pi->lines()->count(),
        ];
    }

    public static function detail(SupplierPi $pi): array
    {
        return self::summary($pi) + [
            'valid_until' => $pi->valid_until?->toDateString(),
            'payment_terms' => $pi->payment_terms,
            'delivery_terms' => $pi->delivery_terms,
            'remarks' => $pi->remarks,
            'rejection_reason' => $pi->rejection_reason,
            'created_by' => $pi->createdBy?->full_name,
            'replaces' => $pi->replaces ? [
                'id' => $pi->replaces->pi_id,
                'pi_no' => $pi->replaces->pi_no,
                'amount' => (float) $pi->replaces->total_amount,
                'currency' => $pi->replaces->currency_code,
                'rejection_reason' => $pi->replaces->rejection_reason,
            ] : null,
            'lines' => $pi->lines->map(fn ($line) => [
                'id' => $line->line_id,
                'requirement_id' => $line->requirement_id,
                'material_id' => $line->material_id,
                'material' => $line->material?->material_name,
                'colour' => $line->colour?->colour_name,
                'uom' => $line->unitOfMeasure?->uom_code,
                'description' => $line->description,
                'quantity' => (float) $line->quantity,
                'unit_price' => (float) $line->unit_price,
                'line_amount' => (float) $line->line_amount,
                'received_qty' => (float) $line->received_qty,
                'pending_qty' => (float) $line->pending_qty,
                'remarks' => $line->remarks,
            ])->values(),
            'decisions' => $pi->approvals->map(fn ($a) => [
                'id' => $a->approval_id,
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
            ])->values(),
        ];
    }
}
