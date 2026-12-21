<?php

namespace App\Http\Controllers;

use App\Models\DesignConsumptionItem;
use App\Models\DesignConsumptionRequest;
use App\Services\DesignRequestService;
use App\Services\YarnConsumptionSheet;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * What one garment takes, asked for and answered.
 *
 * Two queues read from the same table: Design's, which is the orders waiting on
 * a sheet, and merchandising's, which is the sheets waiting on an approval. A
 * sheet sent back appears in Design's queue again, because it is not finished
 * work.
 */
class DesignRequestController extends Controller
{
    public function __construct(private readonly DesignRequestService $requests) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'in:Draft,Submitted,Approved,Rejected'],
            'queue' => ['nullable', 'in:design,merchandising,all'],
            'include_superseded' => ['nullable', 'boolean'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $queue = $filters['queue'] ?? 'all';

        $page = DesignConsumptionRequest::query()
            ->with([
                'order:po_id,po_number,buyer_id,style_id,order_qty,confirmed_qty,delivery_date',
                'order.buyer:buyer_id,buyer_name',
                'order.style:style_id,style_no,style_name',
                'style:style_id,style_no,style_name,buyer_id',
                'style.buyer:buyer_id,buyer_name',
                'items.material:material_id,material_code,material_name,material_category',
                'items.colour:colour_id,colour_name',
                'items.size:size_id,size_label',
                'items.uom:uom_id,uom_code,uom_family,factor_to_base',
                'requestedBy:user_id,full_name',
                'preparedBy:user_id,full_name',
                'approvedBy:user_id,full_name',
            ])
            ->when(! ($filters['include_superseded'] ?? false), fn ($q) => $q->current())
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            // Design owes a sheet on a fresh request and on one sent back;
            // merchandising owes a decision on a submitted one.
            ->when($queue === 'design', fn ($q) => $q->whereIn('status', ['Draft', 'Rejected']))
            ->when($queue === 'merchandising', fn ($q) => $q->where('status', 'Submitted'))
            ->orderByDesc('request_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($r) => $this->row($r))->values()
        );
    }

    public function show(int $id): JsonResponse
    {
        $request = DesignConsumptionRequest::query()
            ->with([
                'order:po_id,po_number,buyer_id,style_id,order_qty,confirmed_qty,delivery_date',
                'order.buyer:buyer_id,buyer_name',
                'order.style:style_id,style_no,style_name',
                'style:style_id,style_no,style_name,buyer_id',
                'style.buyer:buyer_id,buyer_name',
                'items.material:material_id,material_code,material_name,material_category',
                'items.colour:colour_id,colour_name',
                'items.size:size_id,size_label',
                'items.uom:uom_id,uom_code,uom_family,factor_to_base',
                'requestedBy:user_id,full_name',
                'preparedBy:user_id,full_name',
                'approvedBy:user_id,full_name',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->row($request, withHistory: true));
    }

    /** What Design and merchandising each owe. */
    public function summary(): JsonResponse
    {
        $open = DesignConsumptionRequest::query()
            ->current()
            ->get(['status', 'po_id']);

        return ApiResponse::ok([
            'with_design' => $open->whereIn('status', ['Draft', 'Rejected'])->count(),
            'sent_back' => $open->where('status', 'Rejected')->count(),
            'awaiting_approval' => $open->where('status', 'Submitted')->count(),
            'approved' => $open->where('status', 'Approved')->count(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        // Asked for by style — as soon as the style is fixed, with or without
        // an order — or, as before, for one order.
        $input = $request->validate([
            'style_id' => ['required_without:po_id', 'nullable', 'integer'],
            'po_id' => ['required_without:style_id', 'nullable', 'integer'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $raised = ! empty($input['style_id'])
            ? $this->requests->raiseForStyle((int) $input['style_id'], $input['remarks'] ?? null)
            : $this->requests->raise((int) $input['po_id'], $input['remarks'] ?? null);

        return ApiResponse::created($this->row($raised->load(['style', 'style.buyer', 'order', 'items'])));
    }

    public function storeForStyles(Request $request): JsonResponse
    {
        $input = $request->validate([
            'style_ids' => ['required_without:new_style_numbers', 'array', 'min:1'],
            'style_ids.*' => ['required', 'integer'],
            'new_style_numbers' => ['required_without:style_ids', 'array', 'min:1'],
            'new_style_numbers.*' => ['required', 'string', 'max:60'],
            'buyer_id' => ['required_with:new_style_numbers', 'nullable', 'integer'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::ok($this->requests->raiseForStyles(
            $input['style_ids'] ?? [],
            $input['new_style_numbers'] ?? [],
            isset($input['buyer_id']) ? (int) $input['buyer_id'] : null,
            $input['remarks'] ?? null,
        ));
    }

    public function replaceLines(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'sheet_details' => ['sometimes', 'array:gauge_ply,yarn_type,size_ratio,sheet_date'],
            'sheet_details.gauge_ply' => ['nullable', 'string', 'max:120'],
            'sheet_details.yarn_type' => ['nullable', 'string', 'max:255'],
            'sheet_details.size_ratio' => ['nullable', 'string', 'max:255'],
            'sheet_details.sheet_date' => ['nullable', 'date_format:Y-m-d'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.source_item_id' => ['sometimes', 'required', 'integer', 'distinct'],
            'lines.*.material_id' => ['nullable', 'integer'],
            'lines.*.uom_id' => ['nullable', 'integer'],
            'lines.*.consumption_per_unit' => ['required', 'numeric'],
            'lines.*.colour_id' => ['nullable', 'integer'],
            'lines.*.size_id' => ['nullable', 'integer'],
            'lines.*.combo_name' => ['nullable', 'string', 'max:100'],
            'lines.*.yarn_colour_name' => ['nullable', 'string', 'max:120'],
            'lines.*.yarn_colour_code' => ['nullable', 'string', 'max:80'],
            'lines.*.yarn_composition' => ['nullable', 'string', 'max:255'],
            'lines.*.wastage_pct' => ['nullable', 'numeric'],
            'lines.*.yarn_count' => ['nullable', 'string', 'max:40'],
            'lines.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $consumptionRequest = DesignConsumptionRequest::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->row($this->requests->replaceLines($consumptionRequest, $input['lines'], $input['sheet_details'] ?? null))
        );
    }

    public function breakdowns(int $id): JsonResponse
    {
        $request = DesignConsumptionRequest::query()->findOrFail($id);

        return ApiResponse::ok(YarnConsumptionSheet::breakdowns((int) $request->getKey()));
    }

    public function saveBreakdown(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'po_number' => ['present', 'nullable', 'string', 'max:40'],
            'calculation_date' => ['nullable', 'date_format:Y-m-d'],
            'quantities' => ['present', 'array'],
            'quantities.*' => ['required', 'integer', 'min:0'],
            'suppliers' => ['sometimes', 'array'],
            'suppliers.*' => ['nullable', 'string', 'max:255'],
        ]);

        $consumptionRequest = DesignConsumptionRequest::query()->findOrFail($id);

        return ApiResponse::ok($this->requests->saveBreakdown(
            $consumptionRequest,
            trim($input['po_number'] ?? ''),
            $input['calculation_date'] ?? null,
            $input['quantities'],
            $input['suppliers'] ?? [],
        ));
    }

    public function submit(int $id): JsonResponse
    {
        $consumptionRequest = DesignConsumptionRequest::query()->findOrFail($id);

        return ApiResponse::ok($this->row($this->requests->submit($consumptionRequest)));
    }

    public function approve(int $id): JsonResponse
    {
        $consumptionRequest = DesignConsumptionRequest::query()->findOrFail($id);

        return ApiResponse::ok($this->row($this->requests->approve($consumptionRequest)));
    }

    public function reject(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'reason' => ['required', 'string', 'max:400'],
        ]);

        $consumptionRequest = DesignConsumptionRequest::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->row($this->requests->reject($consumptionRequest, $input['reason']))
        );
    }

    public function revise(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'reason' => ['required', 'string', 'max:400'],
        ]);

        $consumptionRequest = DesignConsumptionRequest::query()->findOrFail($id);

        return ApiResponse::created(
            $this->row($this->requests->revise($consumptionRequest, $input['reason']))
        );
    }

    private function row(DesignConsumptionRequest $r, bool $withHistory = false): array
    {
        // A style sheet has no one order: what the style's orders come to is
        // worked out where the yarn is ordered, order by order.
        $orderQty = $r->isForStyle() ? 0.0 : (float) ($r->order?->confirmed_qty ?: $r->order?->order_qty ?: 0);
        $style = $r->order?->style ?? $r->style;

        $row = [
            'id' => $r->request_id,
            'po_id' => $r->po_id,
            'style_id' => $r->style_id,
            'for' => $r->isForStyle() ? 'style' : 'order',
            'po_number' => $r->order?->po_number,
            'buyer' => $r->order?->buyer?->buyer_name ?? $r->style?->buyer?->buyer_name,
            'style_no' => $style?->style_no,
            'style_name' => $style?->style_name,
            'order_qty' => $orderQty,
            'delivery_date' => $r->order?->delivery_date?->toDateString(),
            'revision_no' => (int) $r->revision_no,
            'is_current' => (bool) $r->is_current,
            'status' => $r->status,
            'state' => $r->state(),
            'requested_by' => $r->requestedBy?->full_name,
            'requested_at' => $r->requested_at?->toIso8601String(),
            'prepared_by' => $r->preparedBy?->full_name,
            'submitted_at' => $r->submitted_at?->toIso8601String(),
            'approved_by' => $r->approvedBy?->full_name,
            'approved_at' => $r->approved_at?->toIso8601String(),
            'rejection_reason' => $r->rejection_reason,
            'remarks' => $r->remarks,
            'sheet_details' => $r->sheet_details === null ? null : (object) $r->sheet_details,
            'lines' => $r->items->sortBy('item_id')->map(fn (DesignConsumptionItem $item) => [
                'id' => $item->item_id,
                'material_id' => $item->material_id,
                'material' => $item->material?->material_name,
                'material_code' => $item->material?->material_code,
                'category' => $item->material?->material_category,
                'colour' => $item->colour?->colour_name,
                'colour_id' => $item->colour_id,
                'size' => $item->size?->size_label,
                'size_id' => $item->size_id,
                'uom' => $item->uom?->uom_code,
                'uom_id' => $item->uom_id,
                'weight_to_kg' => $item->uom?->uom_family === 'weight' ? (float) $item->uom->factor_to_base : null,
                'combo_name' => $item->combo_name,
                'yarn_colour_name' => $item->yarn_colour_name,
                'yarn_colour_code' => $item->yarn_colour_code,
                'yarn_composition' => $item->yarn_composition,
                'quantity_key' => YarnConsumptionSheet::quantityKey($item->combo_name, $item->colour_id, $item->size_id),
                'yarn_count' => $item->yarn_count,
                'consumption_per_unit' => (float) $item->consumption_per_unit,
                'wastage_pct' => (float) $item->wastage_pct,
                // Generated from the two above: a sheet cannot state a gross
                // its own figures do not support.
                'gross_per_unit' => (float) $item->gross_per_unit,
                // What the whole order comes to at this figure, which is the
                // number sourcing actually buys against.
                'order_total' => $r->isForStyle() || $item->combo_name !== null
                    ? null : round((float) $item->gross_per_unit * $orderQty, 3),
                'remarks' => $item->remarks,
            ])->values(),
        ];

        if ($withHistory) {
            // The revisions that came before. They are what somebody may
            // already have bought against.
            $row['history'] = DesignConsumptionRequest::query()
                ->when($r->isForStyle(),
                    fn ($q) => $q->whereNull('po_id')->where('style_id', $r->style_id),
                    fn ($q) => $q->where('po_id', $r->po_id))
                ->where('request_id', '!=', $r->request_id)
                ->orderByDesc('revision_no')
                ->get(['request_id', 'revision_no', 'status', 'approved_at', 'remarks'])
                ->map(fn ($old) => [
                    'id' => $old->request_id,
                    'revision_no' => (int) $old->revision_no,
                    'status' => $old->status,
                    'approved_at' => $old->approved_at?->toIso8601String(),
                    'remarks' => $old->remarks,
                ])->values();
        }

        return $row;
    }

}
