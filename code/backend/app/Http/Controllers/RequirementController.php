<?php

namespace App\Http\Controllers;

use App\Models\RawMaterialRequirement;
use App\Models\StockItem;
use App\Models\YarnSupplierOrder;
use App\Services\SourcingService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Raw material requirements.
 *
 * The first half of sourcing: what an order needs, worked out from the
 * consumption sheet, and how much of it the store can cover. The second half —
 * buying the rest — is SupplierPiController, and a Performa Invoice line names
 * the requirement it covers, so a shortfall split across three suppliers still
 * adds up against one figure.
 */
class RequirementController extends Controller
{
    public function __construct(private readonly SourcingService $sourcing) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'sourcing_stage' => ['nullable', 'in:SAMPLE,BULK'],
            'po_id' => ['nullable', 'integer'],
            'sample_round_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'material_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:30'],
            'outstanding_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = RawMaterialRequirement::query()
            ->with($this->listRelations())
            ->when($filters['sourcing_stage'] ?? null, fn ($q, $v) => $q->where('sourcing_stage', $v))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['sample_round_id'] ?? null, fn ($q, $v) => $q->where('sample_round_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['material_id'] ?? null, fn ($q, $v) => $q->where('material_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['outstanding_only'] ?? false, fn ($q) => $q->outstanding())
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->whereHas('material', fn ($m) => $m
                        ->where('material_name', 'like', "%{$v}%")
                        ->orWhere('material_code', 'like', "%{$v}%"))
                        ->orWhereHas('style', fn ($s) => $s->where('style_no', 'like', "%{$v}%"))
                        ->orWhereHas('purchaseOrder', fn ($p) => $p->where('po_number', 'like', "%{$v}%"));
                });
            })
            ->orderByRaw('required_by_date IS NULL, required_by_date')
            ->orderByDesc('requirement_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($r) => $this->summary($r))->values()
        );
    }

    /**
     * What the sourcing dashboard opens on: how much is still to be bought, and
     * how much of it is already late.
     */
    public function summaryTotals(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'sourcing_stage' => ['nullable', 'in:SAMPLE,BULK'],
        ]);

        $requirements = RawMaterialRequirement::query()
            ->when($filters['sourcing_stage'] ?? null, fn ($q, $v) => $q->where('sourcing_stage', $v))
            ->whereNotIn('status', ['Cancelled'])
            ->get();

        $flags = ['Covered' => 0, 'On Track' => 0, 'Due Soon' => 0, 'Overdue' => 0, 'No Date' => 0];

        foreach ($requirements as $requirement) {
            $flags[$requirement->sourcingFlag()]++;
        }

        return ApiResponse::ok([
            'requirement_count' => $requirements->count(),
            // Quantities across different materials do not add up to anything
            // meaningful — kilos and pieces in one total is a number nobody can
            // use — so what is counted here is lines, not amounts.
            'awaiting_stock_check' => $requirements->where('status', 'Draft')->count(),
            'to_be_sourced' => $requirements->filter(fn ($r) => (float) $r->uncovered_qty > 0)->count(),
            'covered_by_stock' => $requirements->where('status', 'Covered By Stock')->count(),
            'flags' => $flags,
        ]);
    }

    public function show(int $id): JsonResponse
    {
        $requirement = RawMaterialRequirement::query()
            ->with(array_merge($this->listRelations(), [
                'consumption:consumption_id,version_no,status',
                'allocations.stockItem.location:location_id,location_code,location_name',
                'allocations.allocatedBy:user_id,full_name',
                'piLines.pi:pi_id,pi_no,status,supplier_id,currency_code',
                'piLines.pi.supplier:supplier_id,supplier_name',
            ]))
            ->findOrFail($id);

        return ApiResponse::ok($this->detail($requirement));
    }

    /**
     * Work out what an order or a sample round needs.
     *
     * Q19 — once per stage. The same order calculated twice would double every
     * figure behind it, so a second run is refused rather than merged.
     */
    public function calculate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'sourcing_stage' => ['required', 'in:SAMPLE,BULK'],
            'po_id' => ['required_if:sourcing_stage,BULK', 'nullable', 'integer'],
            'sample_round_id' => ['required_if:sourcing_stage,SAMPLE', 'nullable', 'integer'],
            'required_by_date' => ['nullable', 'date'],
        ]);

        $raised = $this->sourcing->calculate(
            $data['sourcing_stage'],
            $data['po_id'] ?? null,
            $data['sample_round_id'] ?? null,
            $data['required_by_date'] ?? null,
        );

        return ApiResponse::created(
            $raised->map(fn ($r) => $this->summary($r))->values(),
        );
    }

    /**
     * The lots this requirement could be covered from, oldest first.
     */
    /**
     * What has actually been bought, read from the sourcing side.
     *
     * The yarn and store modules own placing these orders and chasing them; the
     * people who raised the requirement own the question this answers, which is
     * a different one: has anybody gone and bought what my order needs, and is
     * it going to arrive in time.
     *
     * The same rows, not a second copy: the quantities are the trigger's
     * running totals, and being late is the flag the nightly refresh sets.
     */
    public function supplierOrders(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'supplier_id' => ['nullable', 'integer'],
            'live_only' => ['nullable', 'boolean'],
            'overdue_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $orders = YarnSupplierOrder::query()
            ->with([
                'supplier:supplier_id,supplier_name,country,lead_time_days',
                'order:po_id,po_number,buyer_id,style_id,delivery_date',
                'order.buyer:buyer_id,buyer_name',
                'order.style:style_id,style_no',
                'material:material_id,material_code,material_name',
                'uom:uom_id,uom_code',
            ])
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['live_only'] ?? false, fn ($q) => $q->live())
            ->when($filters['overdue_only'] ?? false, fn ($q) => $q->where('is_overdue', true))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('order_no', 'like', "%{$v}%")
                    ->orWhere('item_name', 'like', "%{$v}%")
                    ->orWhere('yarn_type', 'like', "%{$v}%");
            }))
            ->orderByDesc('order_id')
            ->limit(300)
            ->get();

        return ApiResponse::ok($orders->map(fn (YarnSupplierOrder $o) => [
            'id' => $o->order_id,
            'order_no' => $o->order_no,
            'po_id' => $o->po_id,
            'po_number' => $o->order?->po_number,
            'buyer' => $o->order?->buyer?->buyer_name,
            'style_no' => $o->order?->style?->style_no,
            // When the garments have to ship, which is what makes an arrival
            // date late or merely close.
            'order_delivery_date' => $o->order?->delivery_date?->toDateString(),
            'supplier' => $o->supplier?->supplier_name,
            'supplier_country' => $o->supplier?->country,
            'item_category' => $o->item_category,
            'item_name' => $o->item_name ?? $o->yarn_type,
            'material' => $o->material?->material_name,
            'uom' => $o->uom?->uom_code,
            'ordered_qty' => (float) $o->ordered_qty,
            'received_qty' => (float) $o->received_qty,
            'pending_qty' => (float) $o->pending_qty,
            'expected_arrival' => $o->expected_arrival?->toDateString(),
            'is_overdue' => (bool) $o->is_overdue,
            'status' => $o->status,
            'state' => $o->state(),
        ])->values());
    }

    public function stock(int $id): JsonResponse
    {
        $requirement = RawMaterialRequirement::query()->findOrFail($id);

        $lots = $this->sourcing->stockCandidates($requirement);

        return ApiResponse::ok([
            'required_qty' => (float) $requirement->required_qty,
            'stock_covered_qty' => (float) $requirement->stock_covered_qty,
            'outstanding_qty' => round(
                (float) $requirement->required_qty - (float) $requirement->stock_covered_qty,
                3
            ),
            'uom' => $requirement->unitOfMeasure?->uom_code,
            'lots' => $lots->map(fn (StockItem $lot) => [
                'stock_item_id' => $lot->stock_item_id,
                'lot_no' => $lot->lot_no,
                'location' => $lot->location?->location_name,
                'location_code' => $lot->location?->location_code,
                'supplier' => $lot->supplier?->supplier_name,
                'uom' => $lot->unitOfMeasure?->uom_code,
                'qty_on_hand' => (float) $lot->qty_on_hand,
                'qty_reserved' => (float) $lot->qty_reserved,
                'qty_available' => (float) $lot->qty_available,
                'first_received_at' => $lot->first_received_at?->toDateString(),
            ])->values(),
        ]);
    }

    /**
     * Cover part of the requirement from stock (Q17).
     */
    public function allocate(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'allocations' => ['required', 'array', 'min:1'],
            'allocations.*.stock_item_id' => ['required', 'integer'],
            'allocations.*.quantity' => ['required', 'numeric', 'gt:0'],
        ]);

        $requirement = RawMaterialRequirement::query()->findOrFail($id);

        $this->sourcing->allocateStock($requirement, $data['allocations']);

        return ApiResponse::ok($this->detail(
            RawMaterialRequirement::query()
                ->with(array_merge($this->listRelations(), [
                    'allocations.stockItem.location:location_id,location_code,location_name',
                    'allocations.allocatedBy:user_id,full_name',
                    'piLines.pi:pi_id,pi_no,status,supplier_id,currency_code',
                    'piLines.pi.supplier:supplier_id,supplier_name',
                ]))
                ->findOrFail($id)
        ));
    }

    /**
     * The store looked and had nothing.
     */
    public function markStockChecked(int $id): JsonResponse
    {
        $requirement = RawMaterialRequirement::query()->findOrFail($id);

        return ApiResponse::ok($this->summary($this->sourcing->markStockChecked($requirement)));
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'required_by_date' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', 'in:Sourcing,Cancelled'],
        ]);

        $requirement = RawMaterialRequirement::query()->findOrFail($id);

        if (array_key_exists('required_by_date', $data) || array_key_exists('remarks', $data)) {
            $requirement->fill(array_intersect_key($data, array_flip(['required_by_date', 'remarks'])))->save();
        }

        if (! empty($data['status'])) {
            $requirement = $this->sourcing->setStatus($requirement, $data['status']);
        }

        return ApiResponse::ok($this->summary($requirement->refresh()->load($this->listRelations())));
    }

    /** @return array<int, string> */
    private function listRelations(): array
    {
        return [
            'material:material_id,material_code,material_name,material_category',
            'colour:colour_id,colour_name',
            'unitOfMeasure:uom_id,uom_code',
            'style:style_id,style_no,style_name',
            'buyer:buyer_id,buyer_name',
            'purchaseOrder:po_id,po_number',
            'sampleRound:sample_round_id,round_number',
        ];
    }

    private function summary(RawMaterialRequirement $r): array
    {
        return [
            'id' => $r->requirement_id,
            'requirement_no' => $r->requirement_no,
            'stage' => $r->sourcing_stage,
            'po_id' => $r->po_id,
            'po_number' => $r->purchaseOrder?->po_number,
            'sample_round_id' => $r->sample_round_id,
            'sample_round' => $r->sampleRound?->round_number,
            'style_id' => $r->style_id,
            'style_no' => $r->style?->style_no,
            'buyer' => $r->buyer?->buyer_name,
            'material_id' => $r->material_id,
            'material' => $r->material?->material_name,
            'material_code' => $r->material?->material_code,
            'colour' => $r->colour?->colour_name,
            'uom' => $r->unitOfMeasure?->uom_code,
            // The calculation, kept in pieces so it can be read back rather
            // than taken on trust.
            'order_qty' => (float) $r->order_qty,
            'gross_per_unit' => (float) $r->gross_per_unit,
            'required_qty' => (float) $r->required_qty,
            'stock_covered_qty' => (float) $r->stock_covered_qty,
            'shortfall_qty' => (float) $r->shortfall_qty,
            'ordered_qty' => (float) $r->ordered_qty,
            'received_qty' => (float) $r->received_qty,
            'uncovered_qty' => (float) $r->uncovered_qty,
            'required_by_date' => $r->required_by_date?->toDateString(),
            'stock_checked_at' => $r->stock_checked_at?->toIso8601String(),
            'status' => $r->status,
            'sourcing_flag' => $r->sourcingFlag(),
            'remarks' => $r->remarks,
        ];
    }

    private function detail(RawMaterialRequirement $r): array
    {
        return $this->summary($r) + [
            'consumption_version' => $r->consumption?->version_no,
            'allocations' => $r->allocations->map(fn ($a) => [
                'id' => $a->allocation_id,
                'lot_no' => $a->stockItem?->lot_no,
                'location' => $a->stockItem?->location?->location_name,
                'quantity' => (float) $a->allocated_qty,
                'reservation_id' => $a->reservation_id,
                'allocated_by' => $a->allocatedBy?->full_name,
                'allocated_at' => $a->allocated_at?->toIso8601String(),
            ])->values(),
            // Q16 — the shortfall may be split across suppliers, so this is a
            // list rather than one invoice.
            'invoice_lines' => $r->piLines->map(fn ($line) => [
                'pi_id' => $line->pi_id,
                'pi_no' => $line->pi?->pi_no,
                'supplier' => $line->pi?->supplier?->supplier_name,
                'status' => $line->pi?->status,
                'currency' => $line->pi?->currency_code,
                'quantity' => (float) $line->quantity,
                'unit_price' => (float) $line->unit_price,
                'line_amount' => (float) $line->line_amount,
                'received_qty' => (float) $line->received_qty,
            ])->values(),
        ];
    }
}
