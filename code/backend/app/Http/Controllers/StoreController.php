<?php

namespace App\Http\Controllers;

use App\Models\StockItem;
use App\Models\StoreAccessoryReceipt;
use App\Models\StoreAccessoryReceiptLine;
use App\Models\StoreControllerPo;
use App\Models\StoreInspection;
use App\Models\StoreIssue;
use App\Models\StoreRequisition;
use App\Services\StoreService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Accessories and trims.
 *
 * The store's half of the same story the floors tell: goods arrive against an
 * order, are checked, sit on a shelf, and go out when a floor asks for them.
 *
 * What the store sees that nobody else does is the middle of it — which
 * deliveries nobody has inspected, and which requisitions are waiting on
 * somebody in this room. Those two counts are the dashboard.
 */
class StoreController extends Controller
{
    public function __construct(private readonly StoreService $store) {}

    // ------------------------------------------------------- the dashboard

    public function dashboard(): JsonResponse
    {
        $requisitions = StoreRequisition::query()
            ->whereIn('status', ['Pending', 'Approved', 'Partially Issued'])
            ->get(['requisition_id', 'status', 'required_by_date']);

        $lots = $this->accessoryLots();

        return ApiResponse::ok([
            'receipts_awaiting_inspection' => StoreAccessoryReceipt::query()
                ->awaitingInspection()
                ->count(),
            'lines_awaiting_inspection' => StoreAccessoryReceiptLine::query()
                ->whereRaw('accepted_qty + rejected_qty < received_qty - 0.001')
                ->count(),
            'requisitions_pending' => $requisitions->where('status', 'Pending')->count(),
            'requisitions_part_issued' => $requisitions->where('status', 'Partially Issued')->count(),
            // A floor that needed it yesterday is the one thing on this screen
            // that cannot wait until tomorrow.
            'requisitions_overdue' => $requisitions
                ->filter(fn ($r) => $r->required_by_date !== null
                    && $r->required_by_date < now()->toDateString()
                    && $r->status !== 'Issued')
                ->count(),
            'rejected_lines' => StoreAccessoryReceiptLine::query()
                ->where('rejected_qty', '>', 0)
                ->count(),
            'stock_lines' => $lots->count(),
            'stock_qty' => round((float) $lots->sum('qty_on_hand'), 3),
            'available_qty' => round((float) $lots->sum('qty_available'), 3),
            'orders_tracked' => StoreControllerPo::query()->count(),
        ]);
    }

    /**
     * The per-order snapshot the Store Control screen is built on.
     *
     * Denormalised by design — one row per order, kept by trigger — so opening
     * this does not aggregate the whole receipt and issue history.
     */
    public function orders(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'inspection_status' => ['nullable', 'string', 'max:30'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $rows = StoreControllerPo::query()
            ->with([
                'order:po_id,po_number,buyer_id,style_id,delivery_date',
                'order.buyer:buyer_id,buyer_name',
                'order.style:style_id,style_no',
                'supplier:supplier_id,supplier_name',
            ])
            ->when($filters['inspection_status'] ?? null, fn ($q, $v) => $q->where('inspection_status', $v))
            ->orderByDesc('po_id')
            ->limit(500)
            ->get()
            ->when(
                $filters['search'] ?? null,
                fn ($rows, $v) => $rows->filter(
                    fn ($row) => str_contains(strtolower((string) $row->order?->po_number), strtolower($v))
                        || str_contains(strtolower((string) $row->order?->buyer?->buyer_name), strtolower($v))
                )
            );

        return ApiResponse::ok($rows->map(fn (StoreControllerPo $row) => [
            'po_id' => $row->po_id,
            'po_number' => $row->order?->po_number,
            'buyer' => $row->order?->buyer?->buyer_name,
            'style_no' => $row->order?->style?->style_no,
            'supplier' => $row->supplier?->supplier_name,
            'eta' => $row->eta?->toDateString(),
            'delivery_date' => $row->order?->delivery_date?->toDateString(),
            'inspection_status' => $row->inspection_status,
            'inspection_date' => $row->inspection_date?->toDateString(),
            'received_qty' => (float) $row->received_qty,
            'issued_qty' => (float) $row->issued_qty,
            // Generated from the two above.
            'stock_balance' => (float) $row->stock_balance,
            'remarks' => $row->remarks,
            'updated_at' => $row->updated_at?->toIso8601String(),
        ])->values());
    }

    /** The store's own annotations on an order: when it is expected, and a note. */
    public function updateOrder(Request $request, int $poId): JsonResponse
    {
        $input = $request->validate([
            'eta' => ['nullable', 'date'],
            'supplier_id' => ['nullable', 'integer'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $snapshot = StoreControllerPo::query()->findOrFail($poId);

        $snapshot->forceFill(array_filter([
            'eta' => $input['eta'] ?? null,
            'supplier_id' => $input['supplier_id'] ?? null,
            'remarks' => $input['remarks'] ?? null,
        ], fn ($value) => $value !== null))->save();

        return ApiResponse::ok(['po_id' => $snapshot->po_id]);
    }

    // -------------------------------------------------------- the receiving

    public function receipts(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:30'],
            'awaiting_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = StoreAccessoryReceipt::query()
            ->with([
                'order:po_id,po_number',
                'supplier:supplier_id,supplier_name',
                'location:location_id,location_code,location_name',
                'lines.material:material_id,material_code,material_name',
                'lines.uom:uom_id,uom_code',
                'createdBy:user_id,full_name',
            ])
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['awaiting_only'] ?? false, fn ($q) => $q->awaitingInspection())
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('receipt_no', 'like', "%{$v}%")
                    ->orWhere('challan_no', 'like', "%{$v}%")
                    ->orWhere('batch_number', 'like', "%{$v}%")
                    ->orWhereHas('order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
            }))
            ->orderByDesc('receipt_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($r) => $this->receiptRow($r))->values()
        );
    }

    public function storeReceipt(Request $request): JsonResponse
    {
        $input = $request->validate([
            'po_id' => ['required', 'integer'],
            'supplier_id' => ['required', 'integer'],
            'location_id' => ['required', 'integer'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.material_id' => ['required', 'integer'],
            'lines.*.uom_id' => ['required', 'integer'],
            'lines.*.received_qty' => ['required', 'numeric', 'min:0.001'],
            'lines.*.remarks' => ['nullable', 'string', 'max:500'],
            'supplier_order_id' => ['nullable', 'integer'],
            'challan_no' => ['nullable', 'string', 'max:60'],
            'batch_number' => ['nullable', 'string', 'max:60'],
            'receive_date' => ['nullable', 'date'],
            'receipt_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created(
            $this->receiptRow($this->store->recordReceipt($input)->load([
                'order:po_id,po_number',
                'supplier:supplier_id,supplier_name',
                'location:location_id,location_code,location_name',
                'lines.material:material_id,material_code,material_name',
                'lines.uom:uom_id,uom_code',
            ]))
        );
    }

    /** The verdict on one line — and the thing that puts it in stock. */
    public function inspectLine(Request $request, int $lineId): JsonResponse
    {
        $input = $request->validate([
            'accepted_qty' => ['required', 'numeric', 'min:0'],
            'rejected_qty' => ['nullable', 'numeric', 'min:0'],
            'rejection_reason' => ['nullable', 'string', 'max:255'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $line = StoreAccessoryReceiptLine::query()->findOrFail($lineId);

        $this->store->inspectLine($line, $input);

        return ApiResponse::ok(
            $this->receiptRow(
                $line->receipt->fresh([
                    'order:po_id,po_number',
                    'supplier:supplier_id,supplier_name',
                    'location:location_id,location_code,location_name',
                    'lines.material:material_id,material_code,material_name',
                    'lines.uom:uom_id,uom_code',
                ])
            )
        );
    }

    /**
     * The inspection register — every verdict, newest first.
     *
     * The client's "Accessories Inspection Report". Read from the attempts
     * rather than from the lines, because a line shows only where it ended up
     * and this is the record of how it got there.
     */
    public function inspections(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'receipt_id' => ['nullable', 'integer'],
            'inspection_status' => ['nullable', 'string', 'max:30'],
            'rejected_only' => ['nullable', 'boolean'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = StoreInspection::query()
            ->with([
                'receipt:receipt_id,receipt_no,po_id,supplier_id,challan_no',
                'receipt.order:po_id,po_number',
                'receipt.supplier:supplier_id,supplier_name',
                'line:line_id,material_id,uom_id,received_qty',
                'line.material:material_id,material_code,material_name',
                'line.uom:uom_id,uom_code',
                'inspectedBy:user_id,full_name',
            ])
            ->when($filters['receipt_id'] ?? null, fn ($q, $v) => $q->where('receipt_id', $v))
            ->when($filters['inspection_status'] ?? null, fn ($q, $v) => $q->where('inspection_status', $v))
            ->when($filters['rejected_only'] ?? false, fn ($q) => $q->where('rejected_qty', '>', 0))
            ->orderByDesc('inspection_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (StoreInspection $i) => [
                'id' => $i->inspection_id,
                'receipt_id' => $i->receipt_id,
                'receipt_no' => $i->receipt?->receipt_no,
                'challan_no' => $i->receipt?->challan_no,
                'po_number' => $i->receipt?->order?->po_number,
                'supplier' => $i->receipt?->supplier?->supplier_name,
                'line_id' => $i->line_id,
                'material' => $i->line?->material?->material_name,
                'material_code' => $i->line?->material?->material_code,
                'uom' => $i->line?->uom?->uom_code,
                'received_qty' => (float) ($i->line?->received_qty ?? 0),
                'attempt_no' => (int) $i->attempt_no,
                'inspection_status' => $i->inspection_status,
                'accepted_qty' => (float) $i->accepted_qty,
                'rejected_qty' => (float) $i->rejected_qty,
                'rejection_reason' => $i->rejection_reason,
                'inspected_by' => $i->inspectedBy?->full_name,
                'inspected_at' => $i->inspected_at?->toIso8601String(),
                'remarks' => $i->remarks,
            ])->values()
        );
    }

    // -------------------------------------------------- the asking and giving

    /**
     * What the floors are waiting for.
     *
     * The store's queue, not the floor's: a requisition is read here to decide
     * whether to serve it, so it carries what has already gone out against it.
     */
    public function requisitions(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'status' => ['nullable', 'string', 'max:30'],
            'stage' => ['nullable', 'string', 'max:20'],
            'open_only' => ['nullable', 'boolean'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = StoreRequisition::query()
            ->with([
                'order:po_id,po_number,buyer_id',
                'order.buyer:buyer_id,buyer_name',
                'lines.material:material_id,material_code,material_name',
                'lines.uom:uom_id,uom_code',
                'requestedBy:user_id,full_name',
            ])
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->where('requesting_stage', $v))
            ->when(
                $filters['open_only'] ?? false,
                fn ($q) => $q->whereIn('status', ['Pending', 'Approved', 'Partially Issued'])
            )
            ->orderByDesc('requisition_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (StoreRequisition $r) => [
                'id' => $r->requisition_id,
                'requisition_no' => $r->requisition_no,
                'po_id' => $r->po_id,
                'po_number' => $r->order?->po_number,
                'buyer' => $r->order?->buyer?->buyer_name,
                'requesting_stage' => $r->requesting_stage,
                'required_by_date' => $r->required_by_date?->toDateString(),
                'status' => $r->status,
                'requested_by' => $r->requestedBy?->full_name,
                'requested_at' => $r->requested_at?->toIso8601String(),
                'approved_at' => $r->approved_at?->toIso8601String(),
                'lines' => $r->lines->map(fn ($line) => [
                    'id' => $line->line_id,
                    'material_id' => $line->material_id,
                    'material' => $line->material?->material_name,
                    'material_code' => $line->material?->material_code,
                    'uom' => $line->uom?->uom_code,
                    'requested_qty' => (float) $line->requested_qty,
                    'issued_qty' => (float) $line->issued_qty,
                    // Generated: what the floor is still waiting for.
                    'pending_qty' => (float) $line->pending_qty,
                ])->values(),
                'remarks' => $r->remarks,
            ])->values()
        );
    }

    public function approveRequisition(int $id): JsonResponse
    {
        $requisition = StoreRequisition::query()->findOrFail($id);

        return ApiResponse::ok([
            'id' => $requisition->requisition_id,
            'status' => $this->store->approveRequisition($requisition)->status,
        ]);
    }

    public function issues(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'requisition_id' => ['nullable', 'integer'],
            'stage' => ['nullable', 'string', 'max:20'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = StoreIssue::query()
            ->with([
                'order:po_id,po_number',
                'requisition:requisition_id,requisition_no',
                'issuedBy:user_id,full_name',
                'lines.stockItem:stock_item_id,material_id,lot_no',
                'lines.stockItem.material:material_id,material_code,material_name',
            ])
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['requisition_id'] ?? null, fn ($q, $v) => $q->where('requisition_id', $v))
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->where('to_stage', $v))
            ->orderByDesc('issue_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($i) => $this->issueRow($i))->values()
        );
    }

    public function storeIssue(Request $request): JsonResponse
    {
        $input = $request->validate([
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.stock_item_id' => ['required', 'integer'],
            'lines.*.issued_qty' => ['required', 'numeric', 'min:0.001'],
            'lines.*.requisition_line_id' => ['nullable', 'integer'],
            'lines.*.remarks' => ['nullable', 'string', 'max:500'],
            'requisition_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'to_stage' => ['nullable', 'in:Knitting,Linking,Finishing,Packing'],
            'to_location_id' => ['required', 'integer'],
            'issue_date' => ['nullable', 'date'],
            'received_by_name' => ['nullable', 'string', 'max:120'],
            'issue_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created(
            $this->issueRow($this->store->issue($input)->load([
                'order:po_id,po_number',
                'requisition:requisition_id,requisition_no',
                'lines.stockItem:stock_item_id,material_id,lot_no',
                'lines.stockItem.material:material_id,material_code,material_name',
            ]))
        );
    }

    // ----------------------------------------------------------- the shelf

    /**
     * What the accessories store is holding.
     *
     * Yarn has a view of its own; accessories do not, so this reads the ledger
     * directly through the stock lot model — which carries the same company
     * boundary, applied through the location the lot sits in.
     */
    public function inventory(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'material_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'in_stock_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $lots = $this->accessoryLots()
            ->when($filters['material_id'] ?? null, fn ($rows, $v) => $rows->where('material_id', $v))
            ->when($filters['po_id'] ?? null, fn ($rows, $v) => $rows->where('po_id', $v))
            ->when($filters['in_stock_only'] ?? false, fn ($rows) => $rows->filter(
                fn ($lot) => (float) $lot->qty_on_hand > 0
            ))
            ->when($filters['search'] ?? null, fn ($rows, $v) => $rows->filter(function ($lot) use ($v) {
                $haystack = strtolower(implode(' ', [
                    $lot->lot_no,
                    $lot->order?->po_number,
                    $lot->material?->material_code,
                    $lot->material?->material_name,
                ]));

                return str_contains($haystack, strtolower($v));
            }));

        return ApiResponse::ok($lots->map(fn (StockItem $lot) => [
            'stock_item_id' => $lot->stock_item_id,
            'lot_no' => $lot->lot_no,
            'material_id' => $lot->material_id,
            'material_code' => $lot->material?->material_code,
            'material_name' => $lot->material?->material_name,
            'category' => $lot->material?->material_category,
            'location_code' => $lot->location?->location_code,
            'location_name' => $lot->location?->location_name,
            'supplier' => $lot->supplier?->supplier_name,
            'po_id' => $lot->po_id,
            'po_number' => $lot->order?->po_number,
            'uom' => $lot->unitOfMeasure?->uom_code,
            'qty_received' => (float) $lot->qty_received,
            'qty_issued' => (float) $lot->qty_issued,
            'qty_reserved' => (float) $lot->qty_reserved,
            'qty_on_hand' => (float) $lot->qty_on_hand,
            'qty_available' => (float) $lot->qty_available,
            'reorder_level' => $lot->material?->reorder_level === null
                ? null
                : (float) $lot->material->reorder_level,
            'below_reorder' => $lot->material?->reorder_level !== null
                && (float) $lot->qty_on_hand < (float) $lot->material->reorder_level,
            'last_movement_at' => $lot->last_movement_at?->toIso8601String(),
        ])->values());
    }

    // --------------------------------------------------------- the shaping

    /**
     * The lots this module is responsible for.
     *
     * Anything sitting in an accessories store. Yarn in the yarn store is the
     * other module's, and a floor's own location is nobody's shelf — it is
     * material already issued.
     */
    private function accessoryLots()
    {
        return StockItem::query()
            ->with([
                'material:material_id,material_code,material_name,material_category,reorder_level',
                'location:location_id,location_code,location_name',
                'supplier:supplier_id,supplier_name',
                'unitOfMeasure:uom_id,uom_code',
                'order:po_id,po_number',
            ])
            ->whereIn(
                'location_id',
                DB::table('stock_locations')
                    ->select('location_id')
                    ->where('location_type', 'accessories_store')
            )
            ->orderBy('lot_no')
            ->get();
    }

    private function receiptRow(StoreAccessoryReceipt $r): array
    {
        return [
            'id' => $r->receipt_id,
            'receipt_no' => $r->receipt_no,
            'po_id' => $r->po_id,
            'po_number' => $r->order?->po_number,
            'supplier' => $r->supplier?->supplier_name,
            'challan_no' => $r->challan_no,
            'batch_number' => $r->batch_number,
            'receive_date' => $r->receive_date?->toDateString(),
            'location' => $r->location?->location_name ?? $r->location?->location_code,
            'status' => $r->status,
            'received_qty' => round((float) $r->lines->sum('received_qty'), 3),
            'accepted_qty' => round((float) $r->lines->sum('accepted_qty'), 3),
            'rejected_qty' => round((float) $r->lines->sum('rejected_qty'), 3),
            'created_by' => $r->createdBy?->full_name,
            'remarks' => $r->remarks,
            'lines' => $r->lines->map(fn (StoreAccessoryReceiptLine $line) => [
                'id' => $line->line_id,
                'material_id' => $line->material_id,
                'material' => $line->material?->material_name,
                'material_code' => $line->material?->material_code,
                'uom' => $line->uom?->uom_code,
                'received_qty' => (float) $line->received_qty,
                'accepted_qty' => (float) $line->accepted_qty,
                'rejected_qty' => (float) $line->rejected_qty,
                'undecided_qty' => $line->undecidedQty(),
                'stock_item_id' => $line->stock_item_id,
                'remarks' => $line->remarks,
            ])->values(),
        ];
    }

    private function issueRow(StoreIssue $i): array
    {
        return [
            'id' => $i->issue_id,
            'issue_no' => $i->issue_no,
            'requisition_id' => $i->requisition_id,
            'requisition_no' => $i->requisition?->requisition_no,
            'po_id' => $i->po_id,
            'po_number' => $i->order?->po_number,
            'to_stage' => $i->to_stage,
            'issue_date' => $i->issue_date?->toDateString(),
            'issued_by' => $i->issuedBy?->full_name,
            'received_by_name' => $i->received_by_name,
            'status' => $i->status,
            'total_qty' => round((float) $i->lines->sum('issued_qty'), 3),
            'lines' => $i->lines->map(fn ($line) => [
                'id' => $line->line_id,
                'stock_item_id' => $line->stock_item_id,
                'requisition_line_id' => $line->requisition_line_id,
                'lot_no' => $line->stockItem?->lot_no,
                'material' => $line->stockItem?->material?->material_name,
                'issued_qty' => (float) $line->issued_qty,
                'movement_id' => $line->movement_id,
            ])->values(),
            'remarks' => $i->remarks,
        ];
    }
}
