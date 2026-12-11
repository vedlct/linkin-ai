<?php

namespace App\Http\Controllers;

use App\Models\ProductionTransfer;
use App\Models\StockItem;
use App\Models\StockMovement;
use App\Services\TransferService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The stock ledger, and the hand-overs between floors.
 *
 * Two questions that turn out to be one: where did this quantity come from, and
 * where did it go. Every balance in the system is the sum of the ledger's
 * entries, so when a figure looks wrong this is the only screen that can say
 * why — and it is read-only, because a ledger that can be edited is not a
 * ledger. A mistake is undone by a reversing entry, not by changing the
 * original.
 *
 * The floor hand-overs sit beside it for the same reason: sixty pieces that
 * left knitting and did not arrive at linking are the same kind of question as
 * a balance that does not add up, asked about garments instead of yarn.
 */
class StockLedgerController extends Controller
{
    public function __construct(private readonly TransferService $transfers) {}

    // ------------------------------------------------------------ the ledger

    public function movements(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'stock_item_id' => ['nullable', 'integer'],
            'material_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'movement_type' => ['nullable', 'string', 'max:20'],
            'from_date' => ['nullable', 'date'],
            'to_date' => ['nullable', 'date'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = StockMovement::query()
            ->with([
                'stockItem:stock_item_id,material_id,location_id,lot_no',
                'stockItem.material:material_id,material_code,material_name,material_category',
                'stockItem.location:location_id,location_code,location_name',
                'order:po_id,po_number',
                'movedBy:user_id,full_name',
            ])
            ->when($filters['stock_item_id'] ?? null, fn ($q, $v) => $q->where('stock_item_id', $v))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['movement_type'] ?? null, fn ($q, $v) => $q->where('movement_type', $v))
            ->when($filters['from_date'] ?? null, fn ($q, $v) => $q->whereDate('moved_at', '>=', $v))
            ->when($filters['to_date'] ?? null, fn ($q, $v) => $q->whereDate('moved_at', '<=', $v))
            ->when($filters['material_id'] ?? null, fn ($q, $v) => $q->whereIn(
                'stock_item_id',
                DB::table('stock_items')->select('stock_item_id')->where('material_id', $v)
            ))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(fn ($found) => $found
                ->whereIn(
                    'stock_item_id',
                    DB::table('stock_items AS si')
                        ->join('materials AS m', 'm.material_id', '=', 'si.material_id')
                        ->select('si.stock_item_id')
                        ->where(function ($w) use ($v) {
                            $w->where('si.lot_no', 'like', "%{$v}%")
                                ->orWhere('m.material_code', 'like', "%{$v}%")
                                ->orWhere('m.material_name', 'like', "%{$v}%");
                        })
                )
                ->orWhereHas('order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"))))
            ->orderByDesc('movement_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (StockMovement $movement) => [
                'id' => $movement->movement_id,
                'stock_item_id' => $movement->stock_item_id,
                'lot_no' => $movement->stockItem?->lot_no,
                'material_code' => $movement->stockItem?->material?->material_code,
                'material_name' => $movement->stockItem?->material?->material_name,
                'category' => $movement->stockItem?->material?->material_category,
                'location' => $movement->stockItem?->location?->location_name
                    ?? $movement->stockItem?->location?->location_code,
                'movement_type' => $movement->movement_type,
                // Which way it moved the balance. An adjustment carries its
                // sign in the quantity, so it is read rather than assumed.
                'direction' => $movement->direction(),
                'quantity' => (float) $movement->quantity,
                'signed_qty' => $movement->signedQty(),
                'po_id' => $movement->po_id,
                'po_number' => $movement->order?->po_number,
                // The document that caused it, recorded beside it.
                'source_table' => $movement->source_table,
                'source_id' => $movement->source_id,
                'reverses_movement_id' => $movement->reverses_movement_id,
                'moved_by' => $movement->movedBy?->full_name,
                'moved_at' => $movement->moved_at?->toIso8601String(),
                'remarks' => $movement->remarks,
            ])->values()
        );
    }

    /**
     * What is on the shelf, wherever the shelf is.
     *
     * Yarn and the store each have a richer read of their own, with their own
     * department's actions beside it. This one is the plain question — what is
     * held, where, and how much of it is free — asked by everybody else: a
     * merchandiser wondering whether their order's yarn has landed, a floor
     * deciding what it can call for.
     *
     * It is a read of the same lots those screens show, not a third answer: the
     * quantities all come from the same ledger, and nothing here recomputes one.
     */
    public function inventory(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'category' => ['nullable', 'in:Yarn,Accessory,Fabric,Packaging'],
            'location_type' => ['nullable', 'string', 'max:30'],
            'po_id' => ['nullable', 'integer'],
            'in_stock_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $lots = StockItem::query()
            ->with([
                'material:material_id,material_code,material_name,material_category,composition,count_or_spec,reorder_level',
                'location:location_id,location_code,location_name,location_type',
                'supplier:supplier_id,supplier_name',
                'unitOfMeasure:uom_id,uom_code',
                'order:po_id,po_number',
            ])
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['in_stock_only'] ?? false, fn ($q) => $q->where('qty_on_hand', '>', 0))
            ->when($filters['category'] ?? null, fn ($q, $v) => $q->whereIn(
                'material_id',
                DB::table('materials')->select('material_id')->where('material_category', $v)
            ))
            ->when($filters['location_type'] ?? null, fn ($q, $v) => $q->whereIn(
                'location_id',
                DB::table('stock_locations')->select('location_id')->where('location_type', $v)
            ))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('lot_no', 'like', "%{$v}%")
                    ->orWhereHas('order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"))
                    ->orWhereIn('material_id', DB::table('materials')
                        ->select('material_id')
                        ->where(function ($m) use ($v) {
                            $m->where('material_code', 'like', "%{$v}%")
                                ->orWhere('material_name', 'like', "%{$v}%");
                        }));
            }))
            ->orderBy('lot_no')
            ->limit(500)
            ->get();

        return ApiResponse::ok($lots->map(fn (StockItem $lot) => [
            'stock_item_id' => $lot->stock_item_id,
            'lot_no' => $lot->lot_no,
            'material_id' => $lot->material_id,
            'material_code' => $lot->material?->material_code,
            'material_name' => $lot->material?->material_name,
            'category' => $lot->material?->material_category,
            'composition' => $lot->material?->composition,
            'count_or_spec' => $lot->material?->count_or_spec,
            'location' => $lot->location?->location_name ?? $lot->location?->location_code,
            'location_type' => $lot->location?->location_type,
            'supplier' => $lot->supplier?->supplier_name,
            'po_id' => $lot->po_id,
            'po_number' => $lot->order?->po_number,
            'uom' => $lot->unitOfMeasure?->uom_code,
            'qty_received' => (float) $lot->qty_received,
            'qty_issued' => (float) $lot->qty_issued,
            'qty_reserved' => (float) $lot->qty_reserved,
            'qty_on_hand' => (float) $lot->qty_on_hand,
            // What another order has not already claimed, which is the figure
            // worth reading.
            'qty_available' => (float) $lot->qty_available,
            'reorder_level' => $lot->material?->reorder_level === null
                ? null
                : (float) $lot->material->reorder_level,
            'below_reorder' => $lot->material?->reorder_level !== null
                && (float) $lot->qty_on_hand < (float) $lot->material->reorder_level,
            'last_movement_at' => $lot->last_movement_at?->toIso8601String(),
        ])->values());
    }

    /**
     * One lot's whole story, oldest first, with the balance after each entry.
     *
     * The running total is computed here rather than stored, and only for a
     * single lot in date order — which is the one context in which "the balance
     * after this entry" means anything at all.
     */
    public function lotHistory(int $stockItemId): JsonResponse
    {
        // StockItem is company-scoped through the location it sits in, so a lot
        // belonging to the other company is simply not found — one question
        // rather than a separate check afterwards.
        $lot = StockItem::query()
            ->with(['material:material_id,material_code,material_name', 'location:location_id,location_name'])
            ->find($stockItemId);

        if (! $lot) {
            return ApiResponse::error('not_found', 'No such stock lot.', 404);
        }

        $movements = StockMovement::query()
            ->with(['order:po_id,po_number', 'movedBy:user_id,full_name'])
            ->where('stock_item_id', $stockItemId)
            ->orderBy('movement_id')
            ->get();

        $balance = 0.0;

        return ApiResponse::ok([
            'stock_item_id' => $lot->stock_item_id,
            'lot_no' => $lot->lot_no,
            'material_code' => $lot->material?->material_code,
            'material_name' => $lot->material?->material_name,
            'location' => $lot->location?->location_name,
            'qty_on_hand' => (float) $lot->qty_on_hand,
            'qty_reserved' => (float) $lot->qty_reserved,
            'qty_available' => (float) $lot->qty_available,
            'movements' => $movements->map(function (StockMovement $movement) use (&$balance) {
                $balance = round($balance + $movement->signedQty(), 3);

                return [
                    'id' => $movement->movement_id,
                    'movement_type' => $movement->movement_type,
                    'direction' => $movement->direction(),
                    'quantity' => (float) $movement->quantity,
                    'signed_qty' => $movement->signedQty(),
                    'balance_after' => $balance,
                    'po_number' => $movement->order?->po_number,
                    'source_table' => $movement->source_table,
                    'source_id' => $movement->source_id,
                    'reverses_movement_id' => $movement->reverses_movement_id,
                    'moved_by' => $movement->movedBy?->full_name,
                    'moved_at' => $movement->moved_at?->toIso8601String(),
                    'remarks' => $movement->remarks,
                ];
            })->values(),
        ]);
    }

    // --------------------------------------------------------- the hand-overs

    public function transfers(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'to_stage_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'in:Sent,Received,Disputed'],
            'open_only' => ['nullable', 'boolean'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = ProductionTransfer::query()
            ->with([
                'order:po_id,po_number,style_id',
                'order.style:style_id,style_no',
                'fromStage:prod_stage_id,stage_code,stage_name',
                'toStage:prod_stage_id,stage_code,stage_name',
                'transferredBy:user_id,full_name',
                'receivedBy:user_id,full_name',
            ])
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['to_stage_id'] ?? null, fn ($q, $v) => $q->where('to_stage_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when(
                $filters['open_only'] ?? false,
                fn ($q) => $q->whereIn('status', ['Sent', 'Disputed'])
            )
            ->orderByDesc('transfer_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($t) => $this->transferRow($t))->values()
        );
    }

    /**
     * What is waiting on somebody.
     *
     * Hand-overs nobody has counted in, and counts that disagree. Both are
     * work in progress that cannot be located, which is the thing this whole
     * table exists to prevent.
     */
    public function transferSummary(): JsonResponse
    {
        $open = ProductionTransfer::query()
            ->whereIn('status', ['Sent', 'Disputed'])
            ->get(['status', 'transferred_qty', 'received_qty', 'discrepancy_qty']);

        return ApiResponse::ok([
            'awaiting_count' => $open->where('status', 'Sent')->count(),
            'disputed' => $open->where('status', 'Disputed')->count(),
            'qty_in_flight' => round((float) $open->where('status', 'Sent')->sum('transferred_qty'), 2),
            'qty_disputed' => round((float) $open->where('status', 'Disputed')->sum('discrepancy_qty'), 2),
        ]);
    }

    public function storeTransfer(Request $request): JsonResponse
    {
        $input = $request->validate([
            'po_id' => ['required', 'integer'],
            'to_stage_id' => ['required', 'integer'],
            'transferred_qty' => ['required', 'numeric', 'min:0.01'],
            'from_stage_id' => ['nullable', 'integer'],
            'transfer_date' => ['nullable', 'date'],
            'transfer_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created(
            $this->transferRow($this->transfers->send($input)->load([
                'order:po_id,po_number',
                'fromStage:prod_stage_id,stage_code,stage_name',
                'toStage:prod_stage_id,stage_code,stage_name',
                'transferredBy:user_id,full_name',
            ]))
        );
    }

    /** The receiving floor's own count. */
    public function receiveTransfer(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'received_qty' => ['required', 'numeric', 'min:0'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $transfer = ProductionTransfer::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->transferRow($this->transfers->receive($transfer, $input)->load([
                'order:po_id,po_number',
                'fromStage:prod_stage_id,stage_code,stage_name',
                'toStage:prod_stage_id,stage_code,stage_name',
                'transferredBy:user_id,full_name',
                'receivedBy:user_id,full_name',
            ]))
        );
    }

    public function settleTransfer(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'explanation' => ['required', 'string', 'max:400'],
        ]);

        $transfer = ProductionTransfer::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->transferRow($this->transfers->settle($transfer, $input['explanation'])->load([
                'order:po_id,po_number',
                'fromStage:prod_stage_id,stage_code,stage_name',
                'toStage:prod_stage_id,stage_code,stage_name',
                'transferredBy:user_id,full_name',
                'receivedBy:user_id,full_name',
            ]))
        );
    }

    private function transferRow(ProductionTransfer $t): array
    {
        return [
            'id' => $t->transfer_id,
            'transfer_no' => $t->transfer_no,
            'po_id' => $t->po_id,
            'po_number' => $t->order?->po_number,
            'style_no' => $t->order?->style?->style_no,
            'from_stage' => $t->fromStage?->stage_name ?? 'Goods in',
            'from_stage_id' => $t->from_stage_id,
            'to_stage' => $t->toStage?->stage_name,
            'to_stage_id' => $t->to_stage_id,
            'transfer_date' => $t->transfer_date?->toDateString(),
            'transferred_qty' => (float) $t->transferred_qty,
            // Null until the receiving floor has counted. Nothing is wrong yet,
            // because nobody has looked.
            'received_qty' => $t->received_qty === null ? null : (float) $t->received_qty,
            // Generated by the database, so a floor cannot declare that nothing
            // is missing.
            'discrepancy_qty' => (float) $t->discrepancy_qty,
            'status' => $t->status,
            'state' => $t->state(),
            'transferred_by' => $t->transferredBy?->full_name,
            'received_by' => $t->receivedBy?->full_name,
            'remarks' => $t->remarks,
        ];
    }
}
