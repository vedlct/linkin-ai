<?php

namespace App\Http\Controllers;

use App\Models\StockItem;
use App\Models\SupplierQuotation;
use App\Models\SwatchCard;
use App\Models\YarnCheckRequest;
use App\Models\YarnDeliveryBatch;
use App\Models\YarnIssue;
use App\Models\YarnSupplierOrder;
use App\Models\YarnTestReport;
use App\Services\YarnService;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The yarn module.
 *
 * One chain, read from either end: merchandising asks whether an order's yarn
 * can be covered, and the floor eventually receives it. Everything between —
 * quotations, the supplier order, each lot that arrives, its inspection, the
 * shade card and the laboratory readings — exists so that the two ends can be
 * connected when somebody asks why.
 *
 * Quantities are never assembled here. Stock comes from the ledger view, an
 * order's received quantity is a running total the batch trigger maintains, and
 * a request's shortfall is generated. What this controller adds is the shape
 * the screens read.
 */
class YarnController extends Controller
{
    public function __construct(private readonly YarnService $yarn) {}

    // ------------------------------------------------------- the dashboard

    /**
     * What the yarn module opens on.
     *
     * The counts that should be acted on today: requests nobody has answered,
     * orders that are late, lots waiting to be inspected, swatches still with
     * the buyer, and lots whose shade came back rejected — which is the one
     * that stops a floor.
     */
    public function dashboard(): JsonResponse
    {
        $orders = YarnSupplierOrder::query()->live()->get();

        return ApiResponse::ok([
            'open_requests' => YarnCheckRequest::query()->open()->count(),
            'requests_short' => YarnCheckRequest::query()
                ->where('status', 'Not Available')
                ->count(),
            'live_orders' => $orders->count(),
            'overdue_orders' => $orders->where('is_overdue', true)->count(),
            'ordered_qty' => round((float) $orders->sum('ordered_qty'), 3),
            'pending_qty' => round((float) $orders->sum('pending_qty'), 3),
            'batches_awaiting_inspection' => YarnDeliveryBatch::query()
                ->awaitingInspection()
                ->count(),
            'swatches_with_buyer' => SwatchCard::query()->pending()->count(),
            'swatches_rejected' => SwatchCard::query()
                ->where('approval_status', 'Rejected')
                ->count(),
            'failed_tests' => YarnTestReport::query()
                ->where('overall_result', 'Fail')
                ->count(),
            'stock_lines' => $this->inventoryQuery()->count(),
            'low_stock_lines' => $this->inventoryQuery()
                ->where('stock_status', 'Below Reorder')
                ->count(),
        ]);
    }

    // --------------------------------------------------- the check requests

    public function requests(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:20'],
            'open_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = YarnCheckRequest::query()
            ->with([
                'order:po_id,po_number,buyer_id',
                'order.buyer:buyer_id,buyer_name',
                'material:material_id,material_code,material_name',
                'colour:colour_id,colour_name',
                'uom:uom_id,uom_code',
                'requestedBy:user_id,full_name',
                'checkedBy:user_id,full_name',
            ])
            ->withCount('quotations')
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['open_only'] ?? false, fn ($q) => $q->open())
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('request_no', 'like', "%{$v}%")
                    ->orWhere('yarn_composition', 'like', "%{$v}%")
                    ->orWhereHas('order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
            }))
            ->orderByDesc('request_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($r) => $this->requestRow($r))->values()
        );
    }

    public function showRequest(int $id): JsonResponse
    {
        $checkRequest = YarnCheckRequest::query()
            ->with([
                'order:po_id,po_number,buyer_id',
                'order.buyer:buyer_id,buyer_name',
                'material:material_id,material_code,material_name',
                'colour:colour_id,colour_name',
                'uom:uom_id,uom_code',
                'requestedBy:user_id,full_name',
                'checkedBy:user_id,full_name',
                'quotations.supplier:supplier_id,supplier_code,supplier_name',
                'supplierOrders:order_id,request_id,order_no,status,ordered_qty,received_qty',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->requestRow($checkRequest) + [
            'quotations' => $checkRequest->quotations->map(fn (SupplierQuotation $q) => $this->quotationRow($q))->values(),
            'supplier_orders' => $checkRequest->supplierOrders->map(fn ($o) => [
                'id' => $o->order_id,
                'order_no' => $o->order_no,
                'status' => $o->status,
                'ordered_qty' => (float) $o->ordered_qty,
                'received_qty' => (float) $o->received_qty,
            ])->values(),
        ]);
    }

    public function storeRequest(Request $request): JsonResponse
    {
        $input = $request->validate([
            'po_id' => ['required', 'integer'],
            'yarn_composition' => ['required', 'string', 'max:150'],
            'uom_id' => ['required', 'integer'],
            'required_qty' => ['required', 'numeric', 'min:0.001'],
            'material_id' => ['nullable', 'integer'],
            'colour_id' => ['nullable', 'integer'],
            'required_by_date' => ['nullable', 'date'],
            'request_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created(
            $this->requestRow($this->yarn->raiseCheckRequest($input)->load([
                'order:po_id,po_number', 'uom:uom_id,uom_code',
            ]))
        );
    }

    /** The store's answer: this much of it is already here. */
    public function recordAvailability(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'available_qty' => ['required', 'numeric', 'min:0'],
            'material_id' => ['nullable', 'integer'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $checkRequest = YarnCheckRequest::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->requestRow($this->yarn->recordAvailability($checkRequest, $input)->load([
                'order:po_id,po_number', 'uom:uom_id,uom_code', 'checkedBy:user_id,full_name',
            ]))
        );
    }

    // ------------------------------------------------------ the quotations

    public function storeQuotation(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'supplier_id' => ['required', 'integer'],
            'unit_price' => ['required', 'numeric', 'min:0'],
            'quoted_qty' => ['nullable', 'numeric', 'min:0'],
            'item_category' => ['nullable', 'in:Yarn,Accessories'],
            'item_description' => ['nullable', 'string', 'max:200'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'valid_until' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $checkRequest = YarnCheckRequest::query()->findOrFail($id);

        return ApiResponse::created(
            $this->quotationRow(
                $this->yarn->recordQuotation($checkRequest, $input)
                    ->load('supplier:supplier_id,supplier_code,supplier_name')
            )
        );
    }

    public function selectQuotation(int $id): JsonResponse
    {
        $quotation = SupplierQuotation::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->quotationRow(
                $this->yarn->selectQuotation($quotation)
                    ->load('supplier:supplier_id,supplier_code,supplier_name')
            )
        );
    }

    // -------------------------------------------------- the supplier orders

    public function orders(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'supplier_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:20'],
            'live_only' => ['nullable', 'boolean'],
            'overdue_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = YarnSupplierOrder::query()
            ->with([
                'supplier:supplier_id,supplier_code,supplier_name',
                'order:po_id,po_number',
                'material:material_id,material_code,material_name',
                'colour:colour_id,colour_name',
                'uom:uom_id,uom_code',
            ])
            ->withCount('batches')
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['live_only'] ?? false, fn ($q) => $q->live())
            ->when($filters['overdue_only'] ?? false, fn ($q) => $q->where('is_overdue', true))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('order_no', 'like', "%{$v}%")
                    ->orWhere('item_name', 'like', "%{$v}%")
                    ->orWhere('yarn_type', 'like', "%{$v}%")
                    ->orWhereHas('order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
            }))
            ->orderByDesc('order_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($o) => $this->orderRow($o))->values()
        );
    }

    public function showOrder(int $id): JsonResponse
    {
        $order = YarnSupplierOrder::query()
            ->with([
                'supplier:supplier_id,supplier_code,supplier_name',
                'order:po_id,po_number',
                'material:material_id,material_code,material_name',
                'colour:colour_id,colour_name',
                'uom:uom_id,uom_code',
                'request:request_id,request_no,required_qty,available_qty',
                'quotation:quotation_id,unit_price,currency_code,lead_time_days',
                'batches.inspections.inspectedBy:user_id,full_name',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->orderRow($order) + [
            'request_no' => $order->request?->request_no,
            'batches' => $order->batches->map(fn (YarnDeliveryBatch $b) => $this->batchRow($b))->values(),
        ]);
    }

    public function storeOrder(Request $request): JsonResponse
    {
        $input = $request->validate([
            'ordered_qty' => ['required', 'numeric', 'min:0.001'],
            'supplier_id' => ['required_without:quotation_id', 'nullable', 'integer'],
            'quotation_id' => ['nullable', 'integer'],
            'request_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'material_id' => ['nullable', 'integer'],
            'item_category' => ['nullable', 'in:Yarn,Accessories'],
            'yarn_type' => ['nullable', 'string', 'max:100'],
            'item_name' => ['nullable', 'string', 'max:200'],
            'colour_id' => ['nullable', 'integer'],
            'uom_id' => ['nullable', 'integer'],
            'unit_price' => ['nullable', 'numeric', 'min:0'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'expected_arrival' => ['nullable', 'date'],
            'status' => ['nullable', 'in:Draft,Ordered,In Transit'],
            'order_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created(
            $this->orderRow($this->yarn->placeOrder($input)->load([
                'supplier:supplier_id,supplier_code,supplier_name',
                'order:po_id,po_number',
                'uom:uom_id,uom_code',
            ]))
        );
    }

    /**
     * The few things about an order that may change after it is placed.
     *
     * Not the quantity or the price: those are what the supplier agreed to, and
     * changing them here would leave the order disagreeing with the quotation
     * it was based on. A revised order is a new one.
     */
    public function updateOrder(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'expected_arrival' => ['nullable', 'date'],
            'delivery_date' => ['nullable', 'date'],
            'status' => ['nullable', 'in:Draft,Ordered,In Transit,Cancelled'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $order = YarnSupplierOrder::query()->findOrFail($id);

        $order->forceFill(array_filter([
            'expected_arrival' => $input['expected_arrival'] ?? null,
            'delivery_date' => $input['delivery_date'] ?? null,
            'status' => $input['status'] ?? null,
            'remarks' => $input['remarks'] ?? null,
        ], fn ($value) => $value !== null))->save();

        return ApiResponse::ok($this->orderRow($order->refresh()->load([
            'supplier:supplier_id,supplier_code,supplier_name',
            'uom:uom_id,uom_code',
        ])));
    }

    // ------------------------------------------------------- the deliveries

    public function batches(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'supplier_order_id' => ['nullable', 'integer'],
            'inspection_status' => ['nullable', 'string', 'max:30'],
            'awaiting_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = YarnDeliveryBatch::query()
            ->with([
                'supplierOrder:order_id,order_no,supplier_id,item_name',
                'supplierOrder.supplier:supplier_id,supplier_name',
                'order:po_id,po_number',
                'uom:uom_id,uom_code',
                'inspections.inspectedBy:user_id,full_name',
            ])
            ->when($filters['supplier_order_id'] ?? null, fn ($q, $v) => $q->where('supplier_order_id', $v))
            ->when($filters['inspection_status'] ?? null, fn ($q, $v) => $q->where('inspection_status', $v))
            ->when($filters['awaiting_only'] ?? false, fn ($q) => $q->awaitingInspection())
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('batch_number', 'like', "%{$v}%")
                    ->orWhere('challan_no', 'like', "%{$v}%")
                    ->orWhereHas('order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
            }))
            ->orderByDesc('batch_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($b) => $this->batchRow($b))->values()
        );
    }

    public function storeBatch(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'batch_number' => ['required', 'string', 'max:60'],
            'quantity' => ['required', 'numeric', 'min:0.001'],
            'challan_no' => ['nullable', 'string', 'max:60'],
            'po_id' => ['nullable', 'integer'],
            'uom_id' => ['nullable', 'integer'],
            'delivery_date' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $order = YarnSupplierOrder::query()->findOrFail($id);

        return ApiResponse::created(
            $this->batchRow($this->yarn->recordArrival($order, $input)->load([
                'supplierOrder:order_id,order_no,supplier_id',
                'uom:uom_id,uom_code',
            ]))
        );
    }

    /** The verdict on a lot — and the thing that puts it in stock. */
    public function inspectBatch(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'accepted_qty' => ['required', 'numeric', 'min:0'],
            'rejected_qty' => ['nullable', 'numeric', 'min:0'],
            'location_id' => ['nullable', 'integer'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $batch = YarnDeliveryBatch::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->batchRow($this->yarn->inspectBatch($batch, $input)->load([
                'supplierOrder:order_id,order_no,supplier_id',
                'uom:uom_id,uom_code',
                'inspections.inspectedBy:user_id,full_name',
            ]))
        );
    }

    // ---------------------------------------------------------- the swatches

    public function swatches(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'approval_status' => ['nullable', 'string', 'max:20'],
            'pending_only' => ['nullable', 'boolean'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = SwatchCard::query()
            ->with([
                'order:po_id,po_number,buyer_id',
                'order.buyer:buyer_id,buyer_name',
                'supplierOrder:order_id,order_no',
                'batch:batch_id,batch_number',
                'colour:colour_id,colour_name',
                'approvedBy:user_id,full_name',
            ])
            ->withCount('testReports')
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['approval_status'] ?? null, fn ($q, $v) => $q->where('approval_status', $v))
            ->when($filters['pending_only'] ?? false, fn ($q) => $q->pending())
            ->orderByDesc('swatch_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($s) => $this->swatchRow($s))->values()
        );
    }

    public function storeSwatch(Request $request): JsonResponse
    {
        $input = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'supplier_order_id' => ['nullable', 'integer'],
            'batch_id' => ['nullable', 'integer'],
            'colour_id' => ['nullable', 'integer'],
            'submitted_at' => ['nullable', 'date'],
            'swatch_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created(
            $this->swatchRow($this->yarn->submitSwatch($input)->load([
                'order:po_id,po_number', 'batch:batch_id,batch_number', 'colour:colour_id,colour_name',
            ]))
        );
    }

    public function decideSwatch(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'approval_status' => ['required', 'in:Approved,Rejected,Resubmit'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $swatch = SwatchCard::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->swatchRow(
                $this->yarn->decideSwatch($swatch, $input['approval_status'], $input['reason'] ?? null)
                    ->load([
                        'order:po_id,po_number',
                        'batch:batch_id,batch_number',
                        'colour:colour_id,colour_name',
                        'approvedBy:user_id,full_name',
                    ])
            )
        );
    }

    // -------------------------------------------------------- the laboratory

    public function testReports(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'batch_id' => ['nullable', 'integer'],
            'swatch_id' => ['nullable', 'integer'],
            'overall_result' => ['nullable', 'in:Pass,Fail,Conditional Pass'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = YarnTestReport::query()
            ->with([
                'batch:batch_id,batch_number,supplier_order_id',
                'batch.supplierOrder:order_id,order_no,supplier_id',
                'swatch:swatch_id,swatch_no',
                'parameters',
                'testedBy:user_id,full_name',
            ])
            ->when($filters['batch_id'] ?? null, fn ($q, $v) => $q->where('batch_id', $v))
            ->when($filters['swatch_id'] ?? null, fn ($q, $v) => $q->where('swatch_id', $v))
            ->when($filters['overall_result'] ?? null, fn ($q, $v) => $q->where('overall_result', $v))
            ->orderByDesc('report_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($r) => $this->testReportRow($r))->values()
        );
    }

    public function storeTestReport(Request $request): JsonResponse
    {
        $input = $request->validate([
            'overall_result' => ['required', 'in:Pass,Fail,Conditional Pass'],
            'batch_id' => ['nullable', 'integer'],
            'inspection_id' => ['nullable', 'integer'],
            'swatch_id' => ['nullable', 'integer'],
            'test_category' => ['nullable', 'in:Yarn Physical,Swatch Physical,Shade,Shrinkage,Other'],
            'tested_at' => ['nullable', 'date'],
            'report_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'parameters' => ['nullable', 'array'],
            'parameters.*.parameter_name' => ['required', 'string', 'max:120'],
            'parameters.*.measured_value' => ['required', 'string', 'max:60'],
            'parameters.*.tolerance_min' => ['nullable', 'numeric'],
            'parameters.*.tolerance_max' => ['nullable', 'numeric'],
            'parameters.*.result' => ['required', 'in:Pass,Fail'],
        ]);

        return ApiResponse::created(
            $this->testReportRow($this->yarn->recordTestReport($input)->load([
                'batch:batch_id,batch_number', 'swatch:swatch_id,swatch_no', 'parameters',
            ]))
        );
    }

    // ---------------------------------------------------------- the store

    /**
     * What is actually on the shelf.
     *
     * Read from vw_yarn_inventory, which derives every quantity from the stock
     * ledger. The company boundary is applied here because a view cannot see
     * who is asking.
     */
    public function inventory(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'location_code' => ['nullable', 'string', 'max:20'],
            'supplier_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'low_only' => ['nullable', 'boolean'],
            'in_stock_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $rows = $this->inventoryQuery()
            ->when($filters['location_code'] ?? null, fn ($q, $v) => $q->where('location_code', $v))
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['low_only'] ?? false, fn ($q) => $q->where('stock_status', 'Below Reorder'))
            ->when($filters['in_stock_only'] ?? false, fn ($q) => $q->where('qty_on_hand', '>', 0))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('material_name', 'like', "%{$v}%")
                    ->orWhere('material_code', 'like', "%{$v}%")
                    ->orWhere('lot_no', 'like', "%{$v}%")
                    ->orWhere('colour_name', 'like', "%{$v}%")
                    ->orWhere('po_number', 'like', "%{$v}%");
            }))
            ->orderBy('material_name')
            ->orderBy('lot_no')
            ->limit(500)
            ->get();

        return ApiResponse::ok($rows);
    }

    /**
     * How each supplier has actually performed.
     *
     * Lead times against what was agreed, and rejected lots as a share of lots
     * delivered. The view spans companies because a supplier is a supplier to
     * the group, not to one mill.
     */
    public function supplierPerformance(): JsonResponse
    {
        return ApiResponse::ok(
            DB::table('vw_supplier_performance')
                ->orderByDesc('total_orders')
                ->get()
        );
    }

    // ---------------------------------------------------------- the issuing

    public function issues(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:20'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = YarnIssue::query()
            ->with([
                'order:po_id,po_number',
                'toLocation:location_id,location_code,location_name',
                'issuedBy:user_id,full_name',
                'lines.stockItem:stock_item_id,material_id,lot_no',
                'lines.stockItem.material:material_id,material_code,material_name',
            ])
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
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
            'lines.*.remarks' => ['nullable', 'string', 'max:500'],
            'po_id' => ['nullable', 'integer'],
            'to_location_id' => ['nullable', 'integer'],
            'issue_date' => ['nullable', 'date'],
            'received_by_name' => ['nullable', 'string', 'max:120'],
            'issue_no' => ['nullable', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created(
            $this->issueRow($this->yarn->issueToFloor($input)->load([
                'order:po_id,po_number',
                'toLocation:location_id,location_code,location_name',
                'issuedBy:user_id,full_name',
                'lines.stockItem:stock_item_id,material_id,lot_no',
                'lines.stockItem.material:material_id,material_code,material_name',
            ]))
        );
    }

    /**
     * The lots that could go up to the floor, and whether their shade is clear.
     *
     * The issue screen needs both facts in one place: a lot with stock but a
     * rejected swatch looks available and is not.
     */
    public function issuableLots(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'po_id' => ['nullable', 'integer'],
            'material_id' => ['nullable', 'integer'],
        ]);

        $lots = StockItem::query()
            ->with(['material:material_id,material_code,material_name', 'location:location_id,location_code'])
            ->where('qty_available', '>', 0)
            // Yarn only. Buttons and labels are in the same ledger and go out
            // on the same kind of note, but through the store module — a
            // knitting floor sent a box of buttons has been sent the wrong box.
            ->whereIn(
                'material_id',
                DB::table('materials')->select('material_id')->where('material_category', 'Yarn')
            )
            ->when($filters['material_id'] ?? null, fn ($q, $v) => $q->where('material_id', $v))
            ->orderBy('lot_no')
            ->limit(300)
            ->get();

        $shade = DB::table('yarn_delivery_batches AS b')
            ->leftJoin('swatch_cards AS s', 's.batch_id', '=', 'b.batch_id')
            ->whereIn('b.stock_item_id', $lots->pluck('stock_item_id'))
            ->select('b.stock_item_id', 's.approval_status')
            ->get()
            ->groupBy('stock_item_id');

        return ApiResponse::ok($lots->map(function (StockItem $lot) use ($shade) {
            $cards = ($shade[$lot->stock_item_id] ?? collect())
                ->pluck('approval_status')
                ->filter();

            return [
                'stock_item_id' => $lot->stock_item_id,
                'lot_no' => $lot->lot_no,
                'material_code' => $lot->material?->material_code,
                'material_name' => $lot->material?->material_name,
                'location_code' => $lot->location?->location_code,
                'qty_available' => (float) $lot->qty_available,
                // No card at all is not the same as a card that says no: trial
                // quantities are issued before any swatch exists, and the
                // screen says which of the two this is.
                'shade' => match (true) {
                    $cards->isEmpty() => 'No Card',
                    $cards->contains('Approved') => 'Approved',
                    default => $cards->first(),
                },
                'issuable' => $cards->isEmpty() || $cards->contains('Approved'),
            ];
        })->values());
    }

    // --------------------------------------------------------- the shaping

    private function inventoryQuery(): Builder
    {
        $companyId = ActingContext::companyId();

        $query = DB::table('vw_yarn_inventory');

        return $companyId === null
            ? $query->whereRaw('1 = 0')
            : $query->where('company_id', $companyId);
    }

    private function requestRow(YarnCheckRequest $r): array
    {
        return [
            'id' => $r->request_id,
            'request_no' => $r->request_no,
            'po_id' => $r->po_id,
            'po_number' => $r->order?->po_number,
            'buyer' => $r->order?->buyer?->buyer_name,
            'material_id' => $r->material_id,
            'material' => $r->material?->material_name,
            'yarn_composition' => $r->yarn_composition,
            'colour' => $r->colour?->colour_name,
            'uom' => $r->uom?->uom_code,
            'required_qty' => (float) $r->required_qty,
            'available_qty' => (float) $r->available_qty,
            // Generated by the database — what actually has to be bought.
            'shortfall_qty' => (float) $r->shortfall_qty,
            'required_by_date' => $r->required_by_date?->toDateString(),
            'status' => $r->status,
            'quotation_count' => $r->quotations_count ?? null,
            'requested_by' => $r->requestedBy?->full_name,
            'requested_at' => $r->requested_at?->toIso8601String(),
            'checked_by' => $r->checkedBy?->full_name,
            'checked_at' => $r->checked_at?->toIso8601String(),
            'remarks' => $r->remarks,
        ];
    }

    private function quotationRow(SupplierQuotation $q): array
    {
        return [
            'id' => $q->quotation_id,
            'request_id' => $q->request_id,
            'supplier_id' => $q->supplier_id,
            'supplier' => $q->supplier?->supplier_name,
            'item_category' => $q->item_category,
            'item_description' => $q->item_description,
            'quoted_qty' => (float) $q->quoted_qty,
            'unit_price' => (float) $q->unit_price,
            'currency_code' => $q->currency_code,
            'quoted_value' => (float) $q->quoted_value,
            'lead_time_days' => $q->lead_time_days,
            'valid_until' => $q->valid_until?->toDateString(),
            'status' => $q->status,
            'decided_at' => $q->decided_at?->toIso8601String(),
            'remarks' => $q->remarks,
        ];
    }

    private function orderRow(YarnSupplierOrder $o): array
    {
        return [
            'id' => $o->order_id,
            'order_no' => $o->order_no,
            'po_id' => $o->po_id,
            'po_number' => $o->order?->po_number,
            'supplier_id' => $o->supplier_id,
            'supplier' => $o->supplier?->supplier_name,
            'item_category' => $o->item_category,
            'item_name' => $o->item_name,
            'yarn_type' => $o->yarn_type,
            'material' => $o->material?->material_name,
            'colour' => $o->colour?->colour_name,
            'uom' => $o->uom?->uom_code,
            'ordered_qty' => (float) $o->ordered_qty,
            // A running total the batch trigger keeps; pending follows from it.
            'received_qty' => (float) $o->received_qty,
            'pending_qty' => (float) $o->pending_qty,
            'unit_price' => $o->unit_price === null ? null : (float) $o->unit_price,
            'currency_code' => $o->currency_code,
            'order_value' => $o->order_value === null ? null : (float) $o->order_value,
            'ordered_at' => $o->ordered_at?->toIso8601String(),
            'expected_arrival' => $o->expected_arrival?->toDateString(),
            'delivery_date' => $o->delivery_date?->toDateString(),
            'is_overdue' => (bool) $o->is_overdue,
            'status' => $o->status,
            'state' => $o->state(),
            'batch_count' => $o->batches_count ?? null,
            'remarks' => $o->remarks,
        ];
    }

    private function batchRow(YarnDeliveryBatch $b): array
    {
        return [
            'id' => $b->batch_id,
            'supplier_order_id' => $b->supplier_order_id,
            'order_no' => $b->supplierOrder?->order_no,
            'supplier' => $b->supplierOrder?->supplier?->supplier_name,
            'item_name' => $b->supplierOrder?->item_name,
            'po_id' => $b->po_id,
            'po_number' => $b->order?->po_number,
            'batch_number' => $b->batch_number,
            'challan_no' => $b->challan_no,
            'quantity' => (float) $b->quantity,
            'accepted_qty' => (float) $b->accepted_qty,
            'rejected_qty' => (float) $b->rejected_qty,
            'undecided_qty' => $b->undecidedQty(),
            'uom' => $b->uom?->uom_code,
            'delivery_date' => $b->delivery_date?->toDateString(),
            'inspection_status' => $b->inspection_status,
            'stock_item_id' => $b->stock_item_id,
            'remarks' => $b->remarks,
            'inspections' => $b->relationLoaded('inspections')
                ? $b->inspections->map(fn ($i) => [
                    'id' => $i->inspection_id,
                    'attempt_no' => (int) $i->attempt_no,
                    'verdict' => $i->verdict,
                    'accepted_qty' => (float) $i->accepted_qty,
                    'rejected_qty' => (float) $i->rejected_qty,
                    'rejection_reason' => $i->rejection_reason,
                    'inspected_by' => $i->inspectedBy?->full_name,
                    'inspected_at' => $i->inspected_at?->toIso8601String(),
                ])->values()
                : null,
        ];
    }

    private function swatchRow(SwatchCard $s): array
    {
        return [
            'id' => $s->swatch_id,
            'swatch_no' => $s->swatch_no,
            'po_id' => $s->po_id,
            'po_number' => $s->order?->po_number,
            'buyer' => $s->order?->buyer?->buyer_name,
            'supplier_order_id' => $s->supplier_order_id,
            'order_no' => $s->supplierOrder?->order_no,
            'batch_id' => $s->batch_id,
            'batch_number' => $s->batch?->batch_number,
            'colour' => $s->colour?->colour_name,
            'submitted_at' => $s->submitted_at?->toIso8601String(),
            'approval_status' => $s->approval_status,
            'approved_by' => $s->approvedBy?->full_name,
            'approved_at' => $s->approved_at?->toIso8601String(),
            'rejection_reason' => $s->rejection_reason,
            'test_report_count' => $s->test_reports_count ?? null,
            'remarks' => $s->remarks,
        ];
    }

    private function testReportRow(YarnTestReport $r): array
    {
        return [
            'id' => $r->report_id,
            'report_no' => $r->report_no,
            'batch_id' => $r->batch_id,
            'batch_number' => $r->batch?->batch_number,
            'order_no' => $r->batch?->supplierOrder?->order_no,
            'swatch_id' => $r->swatch_id,
            'swatch_no' => $r->swatch?->swatch_no,
            'test_category' => $r->test_category,
            'overall_result' => $r->overall_result,
            'tested_by' => $r->testedBy?->full_name,
            'tested_at' => $r->tested_at?->toIso8601String(),
            'remarks' => $r->remarks,
            'parameters' => $r->relationLoaded('parameters')
                ? $r->parameters->map(fn ($p) => [
                    'id' => $p->parameter_id,
                    'parameter_name' => $p->parameter_name,
                    'measured_value' => $p->measured_value,
                    'tolerance_min' => $p->tolerance_min === null ? null : (float) $p->tolerance_min,
                    'tolerance_max' => $p->tolerance_max === null ? null : (float) $p->tolerance_max,
                    'result' => $p->result,
                ])->values()
                : null,
        ];
    }

    private function issueRow(YarnIssue $i): array
    {
        return [
            'id' => $i->issue_id,
            'issue_no' => $i->issue_no,
            'po_id' => $i->po_id,
            'po_number' => $i->order?->po_number,
            'to_location' => $i->toLocation?->location_name ?? $i->toLocation?->location_code,
            'issue_date' => $i->issue_date?->toDateString(),
            'issued_by' => $i->issuedBy?->full_name,
            'received_by_name' => $i->received_by_name,
            'status' => $i->status,
            'total_qty' => round((float) $i->lines->sum('issued_qty'), 3),
            'lines' => $i->lines->map(fn ($l) => [
                'id' => $l->line_id,
                'stock_item_id' => $l->stock_item_id,
                'lot_no' => $l->stockItem?->lot_no,
                'material' => $l->stockItem?->material?->material_name,
                'issued_qty' => (float) $l->issued_qty,
                'movement_id' => $l->movement_id,
            ])->values(),
            'remarks' => $i->remarks,
        ];
    }
}
