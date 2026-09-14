<?php

namespace App\Http\Controllers;

use App\Models\PoFieldDefinition;
use App\Models\PurchaseOrder;
use App\Models\PurchaseOrderExtra;
use App\Services\OrderMaterialViewService;
use App\Services\PurchaseOrderService;
use App\Services\WorkflowService;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Buyer orders.
 *
 * No query here mentions the company: the global scope on the model applies it,
 * so a merchandiser acting in BWSL cannot reach a DISL order even by guessing
 * its id.
 */
class PurchaseOrderController extends Controller
{
    public function __construct(
        private readonly PurchaseOrderService $orders,
        private readonly WorkflowService $workflow,
        private readonly OrderMaterialViewService $materials,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'status_id' => ['nullable', 'integer'],
            'status_code' => ['nullable', 'string', 'max:40'],
            'buyer_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'order_type' => ['nullable', 'in:SAMPLE,BULK'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
            // The yarn and accessories columns the PO list draws beside every
            // order. Asked for, because most callers do not want five extra
            // queries for figures they will not show.
            'with_materials' => ['nullable', 'boolean'],
        ]);

        $page = PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_code,buyer_name', 'style', 'status.stage', 'gauge',
                'createdBy:user_id,full_name',])
            ->when($filters['status_id'] ?? null, fn ($q, $v) => $q->where('status_id', $v))
            ->when($filters['status_code'] ?? null, fn ($q, $v) => $q->whereHas(
                'status', fn ($s) => $s->where('status_code', $v)
            ))
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['order_type'] ?? null, fn ($q, $v) => $q->where('order_type', $v))
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('po_number', 'like', "%{$v}%")
                        ->orWhere('item_name_code', 'like', "%{$v}%")
                        ->orWhereHas('style', fn ($s) => $s->where('style_no', 'like', "%{$v}%"))
                        ->orWhereHas('buyer', fn ($b) => $b->where('buyer_name', 'like', "%{$v}%"));
                });
            })
            ->orderByDesc('order_date')
            ->orderByDesc('po_id')
            ->paginate($filters['per_page'] ?? 50);

        $materials = ($filters['with_materials'] ?? false)
            ? $this->materials->forOrders(
                collect($page->items())->pluck('po_id')->map(fn ($id) => (int) $id)->all()
            )
            : [];

        return ApiResponse::paginated(
            $page,
            collect($page->items())
                ->map(fn ($po) => $this->present($po) + array_filter([
                    'materials' => $materials[$po->po_id] ?? null,
                ], fn ($value) => $value !== null))
                ->values()
        );
    }

    /**
     * Where every open order is standing, and what is about to be late.
     *
     * A merchandiser's day is chasing orders that are sitting with somebody
     * else, so the pipeline is grouped by the module that currently owns the
     * stage rather than by status code: "Design has four of mine" is the
     * sentence, not "four are SENT_TO_DESIGN".
     *
     * Counted here rather than in the browser. The order list is paged, and a
     * screen that counts the page it was handed reports on fifty orders while
     * calling the number a total.
     *
     * Nothing is padded. A list with two rows is shown with two rows — a
     * heading that says "due this month" over an order due in March is worse
     * than an empty table, because the empty table is true.
     */
    public function summary(): JsonResponse
    {
        $today = now()->toDateString();
        $monthStart = now()->startOfMonth()->toDateString();
        $monthEnd = now()->endOfMonth()->toDateString();

        // The date an order is judged by. The client's orders carry a CCD; the
        // ones that do not fall back to the delivery date, because an order
        // with neither cannot be late and an order with one should not escape
        // the count for want of the other.
        $due = 'COALESCE(purchase_orders.ccd, purchase_orders.delivery_date)';

        // Not aliased. The company scope and the soft-delete scope each qualify
        // their column with the model's own table name, and an alias would
        // leave both pointing at a table the query no longer has — which is how
        // a boundary quietly stops being one.
        $open = fn () => PurchaseOrder::query()
            ->join('po_statuses as st', 'st.status_id', '=', 'purchase_orders.status_id')
            ->where('st.is_terminal', 0);

        $pipeline = $open()
            ->join('po_stages as sg', 'sg.stage_id', '=', 'st.stage_id')
            ->join('modules as m', 'm.module_id', '=', 'sg.owning_module_id')
            ->groupBy('sg.stage_id', 'sg.stage_name', 'sg.sequence_order', 'm.module_key', 'm.module_name')
            ->orderBy('sg.sequence_order')
            ->get([
                'sg.stage_name as stage',
                'm.module_key as owner_key',
                'm.module_name as owner',
                DB::raw('COUNT(*) as orders'),
                DB::raw('COALESCE(SUM(purchase_orders.confirmed_qty), 0) as qty'),
            ])
            ->map(fn ($row) => [
                'stage' => $row->stage,
                'owner' => $row->owner,
                'owner_key' => $row->owner_key,
                'orders' => (int) $row->orders,
                'qty' => (float) $row->qty,
                // Merchandising raised it, but it is not merchandising's move.
                'waiting_on_somebody_else' => $row->owner_key !== 'merchandise',
            ])
            ->values();

        // selectRaw rather than a raw select list: the dates are bindings that
        // belong to the select, and they have to travel with it.
        $totals = $open()
            ->selectRaw('COUNT(*) as open_orders')
            ->selectRaw('COUNT(DISTINCT purchase_orders.style_id) as styles')
            ->selectRaw('COALESCE(SUM(purchase_orders.confirmed_qty), 0) as confirmed_qty')
            ->selectRaw('COALESCE(SUM(purchase_orders.balance_qty), 0) as balance_qty')
            ->selectRaw("SUM(CASE WHEN {$due} < ? THEN 1 ELSE 0 END) as past_their_date", [$today])
            ->selectRaw(
                "SUM(CASE WHEN {$due} BETWEEN ? AND ? THEN 1 ELSE 0 END) as due_this_month",
                [$monthStart, $monthEnd]
            )
            ->first();

        $newOrders = PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_code,buyer_name', 'style', 'status.stage', 'gauge',
                'createdBy:user_id,full_name',])
            ->whereHas('status', fn ($q) => $q->whereIn('status_code', ['DRAFT', 'CREATED']))
            ->orderByDesc('po_id')
            ->limit(12)
            ->get();

        $dueThisMonth = PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_code,buyer_name', 'style', 'status.stage', 'gauge',
                'createdBy:user_id,full_name',])
            ->whereHas('status', fn ($q) => $q->where('is_terminal', 0))
            ->whereRaw('COALESCE(ccd, delivery_date) BETWEEN ? AND ?', [$monthStart, $monthEnd])
            ->orderByRaw('COALESCE(ccd, delivery_date)')
            ->limit(50)
            ->get();

        return ApiResponse::ok([
            'open_orders' => (int) ($totals->open_orders ?? 0),
            'styles' => (int) ($totals->styles ?? 0),
            // Cast because MySQL hands a SUM back as a decimal string, and
            // "0.00" is not zero to the comparison that colours a card.
            'confirmed_qty' => (float) ($totals->confirmed_qty ?? 0),
            'balance_qty' => (float) ($totals->balance_qty ?? 0),
            'past_their_date' => (int) ($totals->past_their_date ?? 0),
            'due_this_month' => (int) ($totals->due_this_month ?? 0),
            'waiting_on_others' => (int) $pipeline
                ->where('waiting_on_somebody_else', true)
                ->sum('orders'),
            'pipeline' => $pipeline,
            'new_orders' => $newOrders->map(fn ($po) => $this->present($po))->values(),
            'due_this_month_orders' => $dueThisMonth->map(fn ($po) => $this->present($po))->values(),
        ]);
    }

    public function show(int $id): JsonResponse
    {
        $order = PurchaseOrder::query()
            ->with([
                'buyer', 'style', 'status.stage', 'gauge',
                'items.colour', 'items.size',
                'workflowHistory.toStatus', 'workflowHistory.changedBy',
            ])
            ->findOrFail($id);

        return ApiResponse::ok(
            $this->present($order, detailed: true)
            + ['allowed_transitions' => $this->workflow->allowedTransitions($order)]
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request, creating: true);
        $extras = $data['extras'] ?? [];
        unset($data['extras']);

        $order = $this->orders->create($data);

        $this->saveExtras($order, $extras);

        return ApiResponse::created(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge', 'items']), detailed: true)
        );
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $order = PurchaseOrder::query()->findOrFail($id);

        $data = $this->validated($request);
        $extras = $data['extras'] ?? null;
        unset($data['extras']);

        $order = $this->orders->update($order, $data);

        if ($extras !== null) {
            $this->saveExtras($order, $extras);
        }

        return ApiResponse::ok(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge', 'items']), detailed: true)
        );
    }

    public function destroy(int $id, Request $request): JsonResponse
    {
        $data = $request->validate(['reason' => ['nullable', 'string', 'max:300']]);

        $this->orders->withdraw(
            PurchaseOrder::query()->findOrFail($id),
            $data['reason'] ?? null
        );

        return ApiResponse::ok(['withdrawn' => true]);
    }

    /**
     * Move an order to its next status.
     *
     * Whether the move is legal, and whether this role may make it, is decided
     * by the database. A refusal arrives here as a domain rule and is passed to
     * the caller with the reason the procedure gave.
     */
    public function advance(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'to_status' => ['required', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $order = PurchaseOrder::query()->findOrFail($id);
        $order = $this->workflow->advance($order, $data['to_status'], $data['remarks'] ?? null);

        return ApiResponse::ok(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge', 'workflowHistory.toStatus', 'workflowHistory.changedBy']), detailed: true)
            + ['allowed_transitions' => $this->workflow->allowedTransitions($order)]
        );
    }

    /**
     * Confirm a bulk order.
     *
     * Refused unless an approved sample round stands behind it. The gate is a
     * configuration setting read at the moment of confirmation, so it can be
     * relaxed or tightened without a release.
     */
    public function confirm(int $id, Request $request): JsonResponse
    {
        $data = $request->validate(['remarks' => ['nullable', 'string', 'max:500']]);

        $order = PurchaseOrder::query()->findOrFail($id);
        $order = $this->workflow->confirmBulkOrder($order, $data['remarks'] ?? null);

        return ApiResponse::ok(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge']), detailed: true)
        );
    }

    private function validated(Request $request, bool $creating = false): array
    {
        $required = $creating ? 'required' : 'sometimes';

        return $request->validate([
            'po_number' => ['nullable', 'string', 'max:40'],
            'buyer_id' => [$required, 'integer'],
            'style_id' => ['nullable', 'integer'],
            'season_id' => ['nullable', 'integer'],
            'production_unit_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'order_type' => ['nullable', 'in:SAMPLE,BULK'],
            'order_qty' => ['nullable', 'numeric', 'min:0'],
            'confirmed_qty' => ['nullable', 'numeric', 'min:0'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'unit_price' => ['nullable', 'numeric', 'min:0'],
            'order_date' => ['nullable', 'date'],
            'delivery_date' => ['nullable', 'date'],
            'ccd' => ['nullable', 'date'],
            'yarn_eta' => ['nullable', 'date'],
            'item_name_code' => ['nullable', 'string', 'max:100'],
            'pp_status' => ['nullable', 'string', 'max:60'],
            'shipment_sample' => ['nullable', 'string', 'max:100'],
            'remarks' => ['nullable', 'string', 'max:1000'],
            'total_yarn_kg' => ['nullable', 'numeric', 'min:0'],
            'total_fabric_kg' => ['nullable', 'numeric', 'min:0'],
            'total_accessories_qty' => ['nullable', 'numeric', 'min:0'],
            'required_yarn_qty' => ['nullable', 'numeric', 'min:0'],
            'items' => ['nullable', 'array'],
            'items.*.colour_id' => ['nullable', 'integer'],
            'items.*.size_id' => ['nullable', 'integer'],
            'items.*.order_qty' => ['required_with:items', 'numeric', 'min:0'],
            'items.*.unit_price' => ['nullable', 'numeric', 'min:0'],

            // The fields with no column of their own — season, incoterm, the
            // buyer's floorset date. The form is one catalogue whether it is
            // filled in by hand or read off a document, so an order typed in
            // must be able to carry what an order read in carries.
            'extras' => ['nullable', 'array'],
            'extras.*' => ['nullable', 'string', 'max:1000'],
        ]);
    }

    /**
     * The buyer's own fields, kept beside the order rather than in it.
     *
     * Only fields the catalogue knows: a client that invents a key would
     * otherwise fill the table with values no screen can ever show, because no
     * form has a box for them.
     *
     * @param  array<string, string|null>  $extras
     */
    private function saveExtras(PurchaseOrder $order, array $extras): void
    {
        if ($extras === []) {
            return;
        }

        $known = PoFieldDefinition::query()
            ->where('is_active', 1)
            ->where('is_line_field', 0)
            ->whereNull('maps_to_column')
            ->where(fn ($q) => $q->whereNull('buyer_id')->orWhere('buyer_id', $order->buyer_id))
            ->pluck('field_key')
            ->all();

        foreach ($extras as $key => $value) {
            if (! in_array($key, $known, true)) {
                continue;
            }

            if (blank($value)) {
                PurchaseOrderExtra::query()
                    ->where('po_id', $order->po_id)
                    ->where('field_key', $key)
                    ->delete();

                continue;
            }

            PurchaseOrderExtra::query()->updateOrCreate(
                ['po_id' => $order->po_id, 'field_key' => $key],
                ['field_value' => Str::limit((string) $value, 999, ''), 'created_by' => ActingContext::userId()],
            );
        }
    }

    /**
     * One shape for an order, everywhere.
     *
     * The list and the detail differ only in how much is loaded, not in what
     * the same field is called — a screen should not have to know which
     * endpoint a record came from.
     */
    private function present(PurchaseOrder $po, bool $detailed = false): array
    {
        $base = [
            'po_id' => $po->po_id,
            'po_number' => $po->po_number,
            // The buyer's own fields, so the form that saved them can show them
            // again. Keyed by field so a screen looks up what it needs.
            'extras' => PurchaseOrderExtra::query()
                ->where('po_id', $po->po_id)
                ->pluck('field_value', 'field_key'),
            'order_type' => $po->order_type,
            'buyer_id' => $po->buyer_id,
            'buyer' => $po->buyer?->buyer_name,
            'style_id' => $po->style_id,
            'style_no' => $po->style?->style_no,
            'style_name' => $po->style?->style_name,
            'quality' => $po->style?->quality,
            'gauge' => $po->gauge?->gauge_code,
            'gauge_id' => $po->gauge_id,
            'status' => [
                'id' => $po->status_id,
                'code' => $po->status?->status_code,
                'label' => $po->status?->status_label,
                'progress_pct' => $po->status?->progress_pct,
                'stage' => $po->status?->stage?->stage_name,
                'is_terminal' => (bool) $po->status?->is_terminal,
            ],
            'order_qty' => $po->order_qty,
            'confirmed_qty' => $po->confirmed_qty,
            'shipped_qty' => $po->shipped_qty,
            'balance_qty' => $po->balance_qty,
            'currency_code' => $po->currency_code,
            'unit_price' => $po->unit_price,
            'order_value' => $po->order_value,
            'order_date' => $po->order_date?->toDateString(),
            'delivery_date' => $po->delivery_date?->toDateString(),
            'ccd' => $po->ccd?->toDateString(),
            'item_name_code' => $po->item_name_code,
            // Who raised the order, which in this building is who answers
            // for it. The management report has a column for this name and
            // had been filling it in from a list of demo users.
            'merchandiser' => $po->createdBy?->full_name,
            'pp_status' => $po->pp_status,
            'shipment_sample' => $po->shipment_sample,
        ];

        if (! $detailed) {
            return $base;
        }

        return $base + [
            'company_id' => $po->company_id,
            'season_id' => $po->season_id,
            'production_unit_id' => $po->production_unit_id,
            'yarn_eta' => $po->yarn_eta?->toDateString(),
            'total_yarn_kg' => $po->total_yarn_kg,
            'total_fabric_kg' => $po->total_fabric_kg,
            'total_accessories_qty' => $po->total_accessories_qty,
            'required_yarn_qty' => $po->required_yarn_qty,
            'consumption_requested_at' => $po->consumption_requested_at?->toIso8601String(),
            'approved_sample_round_id' => $po->approved_sample_round_id,
            'remarks' => $po->remarks,
            'items' => $po->relationLoaded('items')
                ? $po->items->map(fn ($i) => [
                    'po_item_id' => $i->po_item_id,
                    'colour_id' => $i->colour_id,
                    'colour' => $i->colour?->colour_name,
                    'size_id' => $i->size_id,
                    'size' => $i->size?->size_label,
                    'order_qty' => $i->order_qty,
                    'unit_price' => $i->unit_price,
                ])->values()
                : [],
            'workflow_history' => $po->relationLoaded('workflowHistory')
                ? $po->workflowHistory->map(fn ($h) => [
                    'status' => $h->toStatus?->status_label,
                    'status_code' => $h->toStatus?->status_code,
                    'changed_at' => $h->changed_at?->toIso8601String(),
                    'changed_by' => $h->changedBy?->full_name,
                    'remarks' => $h->remarks,
                ])->values()
                : [],
        ];
    }
}
