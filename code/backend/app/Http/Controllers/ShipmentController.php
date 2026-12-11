<?php

namespace App\Http\Controllers;

use App\Models\Shipment;
use App\Models\ShipmentItem;
use App\Services\ShipmentService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The container, and what goes in it.
 *
 * Merchandising books the sailing and decides what is loaded; commercial takes
 * over once it has gone, with the export documents that follow it. The split is
 * the same one the building makes.
 *
 * The loading list is not paperwork. The quality block on release reads it —
 * a shipment carrying an order with an outstanding failed inspection is
 * refused, and it finds those orders through the items. A shipment with none is
 * one that check cannot see into.
 */
class ShipmentController extends Controller
{
    public function __construct(private readonly ShipmentService $shipments) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'in:Planned,Ready,Shipped,In Transit,Delivered,Cancelled'],
            'open_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = Shipment::query()
            ->with([
                'buyer:buyer_id,buyer_name',
                'items.order:po_id,po_number,style_id',
                'items.order.style:style_id,style_no',
            ])
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when(
                $filters['open_only'] ?? false,
                fn ($q) => $q->whereIn('status', ['Planned', 'Ready'])
            )
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('shipment_no', 'like', "%{$v}%")
                    ->orWhere('invoice_no', 'like', "%{$v}%")
                    ->orWhere('bl_awb_no', 'like', "%{$v}%")
                    ->orWhere('container_no', 'like', "%{$v}%")
                    ->orWhereHas('items.order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
            }))
            ->orderByDesc('shipment_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($s) => $this->row($s))->values()
        );
    }

    public function show(int $id): JsonResponse
    {
        $shipment = Shipment::query()
            ->with([
                'buyer:buyer_id,buyer_name',
                'items.order:po_id,po_number,style_id,confirmed_qty',
                'items.order.style:style_id,style_no',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->row($shipment));
    }

    /** What is booked, ready and gone. */
    public function summary(): JsonResponse
    {
        $shipments = Shipment::query()->get(['status', 'total_qty', 'planned_ship_date']);

        return ApiResponse::ok([
            'planned' => $shipments->where('status', 'Planned')->count(),
            'ready' => $shipments->where('status', 'Ready')->count(),
            'despatched' => $shipments->whereIn('status', ['Shipped', 'In Transit', 'Delivered'])->count(),
            'qty_booked' => round(
                (float) $shipments->whereIn('status', ['Planned', 'Ready'])->sum('total_qty'),
                2
            ),
            // A sailing that has come and gone with the container still sitting
            // here is the one thing on this screen nobody can fix tomorrow.
            'past_their_sailing' => $shipments
                ->filter(fn ($s) => in_array($s->status, ['Planned', 'Ready'], true)
                    && $s->planned_ship_date !== null
                    && $s->planned_ship_date->toDateString() < now()->toDateString())
                ->count(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $input = $request->validate([
            'buyer_id' => ['required', 'integer'],
            'shipment_mode' => ['nullable', 'in:Sea,Air,Road,Courier'],
            'port_of_loading' => ['nullable', 'string', 'max:80'],
            'port_of_discharge' => ['nullable', 'string', 'max:80'],
            'planned_ship_date' => ['nullable', 'date'],
            'eta_destination' => ['nullable', 'date'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'shipment_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created($this->row($this->shipments->open($input)->load('buyer')));
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'shipment_mode' => ['nullable', 'in:Sea,Air,Road,Courier'],
            'invoice_no' => ['nullable', 'string', 'max:60'],
            'bl_awb_no' => ['nullable', 'string', 'max:60'],
            'container_no' => ['nullable', 'string', 'max:60'],
            'port_of_loading' => ['nullable', 'string', 'max:80'],
            'port_of_discharge' => ['nullable', 'string', 'max:80'],
            'planned_ship_date' => ['nullable', 'date'],
            'eta_destination' => ['nullable', 'date'],
            'total_cartons' => ['nullable', 'integer', 'min:0'],
            'gross_weight_kg' => ['nullable', 'numeric', 'min:0'],
            'invoice_value' => ['nullable', 'numeric', 'min:0'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $shipment = Shipment::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->row($this->shipments->update($shipment, $input)->load('buyer', 'items.order'))
        );
    }

    /** What is going in the container. */
    public function replaceItems(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'items' => ['required', 'array', 'min:1'],
            'items.*.po_id' => ['required', 'integer'],
            'items.*.shipped_qty' => ['required', 'numeric', 'min:0.01'],
            'items.*.po_item_id' => ['nullable', 'integer'],
            'items.*.carton_count' => ['nullable', 'integer', 'min:0'],
            'items.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $shipment = Shipment::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->row(
                $this->shipments->replaceItems($shipment, $input['items'])
                    ->load('buyer', 'items.order.style')
            )
        );
    }

    public function markReady(int $id): JsonResponse
    {
        $shipment = Shipment::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->row($this->shipments->markReady($shipment)->load('buyer', 'items.order'))
        );
    }

    public function release(int $id): JsonResponse
    {
        $shipment = Shipment::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->row($this->shipments->release($shipment)->load('buyer', 'items.order'))
        );
    }

    private function row(Shipment $s): array
    {
        return [
            'id' => $s->shipment_id,
            'shipment_no' => $s->shipment_no,
            'buyer_id' => $s->buyer_id,
            'buyer' => $s->buyer?->buyer_name,
            'shipment_mode' => $s->shipment_mode,
            'invoice_no' => $s->invoice_no,
            'bl_awb_no' => $s->bl_awb_no,
            'container_no' => $s->container_no,
            'port_of_loading' => $s->port_of_loading,
            'port_of_discharge' => $s->port_of_discharge,
            'planned_ship_date' => $s->planned_ship_date?->toDateString(),
            'actual_ship_date' => $s->actual_ship_date?->toDateString(),
            // Kept by the database from the two dates, so nobody can shorten a
            // delay by typing over it.
            'delay_days' => $s->delay_days === null ? null : (int) $s->delay_days,
            'eta_destination' => $s->eta_destination?->toDateString(),
            // A trigger's roll-up of the loading list: a shipment cannot claim
            // to carry more than it has been given.
            'total_qty' => (float) $s->total_qty,
            'total_cartons' => $s->total_cartons === null ? null : (int) $s->total_cartons,
            'gross_weight_kg' => $s->gross_weight_kg === null ? null : (float) $s->gross_weight_kg,
            'currency_code' => $s->currency_code,
            'invoice_value' => $s->invoice_value === null ? null : (float) $s->invoice_value,
            'status' => $s->status,
            'remarks' => $s->remarks,
            'items' => $s->relationLoaded('items')
                ? $s->items->map(fn (ShipmentItem $item) => [
                    'id' => $item->shipment_item_id,
                    'po_id' => $item->po_id,
                    'po_number' => $item->order?->po_number,
                    'style_no' => $item->order?->style?->style_no,
                    'confirmed_qty' => $item->order?->confirmed_qty === null
                        ? null
                        : (float) $item->order->confirmed_qty,
                    'po_item_id' => $item->po_item_id,
                    'shipped_qty' => (float) $item->shipped_qty,
                    'carton_count' => $item->carton_count === null ? null : (int) $item->carton_count,
                    'remarks' => $item->remarks,
                ])->values()
                : null,
        ];
    }
}
