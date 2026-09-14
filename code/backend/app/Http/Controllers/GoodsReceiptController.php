<?php

namespace App\Http\Controllers;

use App\Models\MaterialDeliveryReceipt;
use App\Services\CommercialService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Goods arriving against an invoice (Q22).
 *
 * Several deliveries against one invoice is normal, so each is its own document
 * with its own challan and date. Booking one is the point where the commercial
 * paperwork becomes stock: the accepted quantity goes to the ledger, advances
 * the invoice line, and through it the requirement the material was bought for.
 *
 * Rejected quantity is recorded and goes nowhere. It is in the building, but it
 * is not stock.
 */
class GoodsReceiptController extends Controller
{
    public function __construct(private readonly CommercialService $commercial) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'pi_id' => ['nullable', 'integer'],
            'supplier_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:30'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = MaterialDeliveryReceipt::query()
            ->with([
                'pi:pi_id,pi_no,currency_code,status',
                'supplier:supplier_id,supplier_name',
                'location:location_id,location_code,location_name',
                'receivedBy:user_id,full_name',
            ])
            ->withCount('lines')
            ->when($filters['pi_id'] ?? null, fn ($q, $v) => $q->where('pi_id', $v))
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('receipt_no', 'like', "%{$v}%")
                        ->orWhere('challan_no', 'like', "%{$v}%")
                        ->orWhere('bl_awb_no', 'like', "%{$v}%")
                        ->orWhereHas('pi', fn ($p) => $p->where('pi_no', 'like', "%{$v}%"));
                });
            })
            ->orderByDesc('receive_date')
            ->orderByDesc('receipt_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($r) => $this->summary($r))->values()
        );
    }

    public function show(int $id): JsonResponse
    {
        return ApiResponse::ok($this->detail($this->load($id)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'pi_id' => ['required', 'integer'],
            'location_id' => ['required', 'integer'],
            'receipt_no' => ['nullable', 'string', 'max:40'],
            'challan_no' => ['nullable', 'string', 'max:60'],
            'invoice_no' => ['nullable', 'string', 'max:60'],
            'bl_awb_no' => ['nullable', 'string', 'max:60'],
            'receive_date' => ['nullable', 'date'],
            'status' => ['nullable', 'in:Received,Under Inspection,Accepted,Partially Accepted,Rejected'],
            'is_final_delivery' => ['nullable', 'boolean'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.pi_line_id' => ['nullable', 'integer'],
            'lines.*.material_id' => ['nullable', 'integer'],
            'lines.*.uom_id' => ['nullable', 'integer'],
            'lines.*.lot_no' => ['nullable', 'string', 'max:60'],
            'lines.*.received_qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.accepted_qty' => ['nullable', 'numeric', 'min:0'],
            'lines.*.rejected_qty' => ['nullable', 'numeric', 'min:0'],
            'lines.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $lines = $data['lines'];
        unset($data['lines']);

        $receipt = $this->commercial->receiveDelivery($data, $lines);

        return ApiResponse::created($this->detail($this->load($receipt->getKey())));
    }

    private function load(int $id): MaterialDeliveryReceipt
    {
        return MaterialDeliveryReceipt::query()
            ->with([
                'pi:pi_id,pi_no,currency_code,status,supplier_id',
                'supplier:supplier_id,supplier_name',
                'location:location_id,location_code,location_name',
                'receivedBy:user_id,full_name',
                'lines.material:material_id,material_code,material_name',
                'lines.unitOfMeasure:uom_id,uom_code',
                'lines.stockItem:stock_item_id,lot_no,qty_on_hand',
            ])
            ->findOrFail($id);
    }

    private function summary(MaterialDeliveryReceipt $r): array
    {
        return [
            'id' => $r->receipt_id,
            'receipt_no' => $r->receipt_no,
            'pi_id' => $r->pi_id,
            'pi_no' => $r->pi?->pi_no,
            'supplier' => $r->supplier?->supplier_name,
            'delivery_no' => $r->delivery_no,
            'challan_no' => $r->challan_no,
            'bl_awb_no' => $r->bl_awb_no,
            'receive_date' => $r->receive_date?->toDateString(),
            'location' => $r->location?->location_name,
            'status' => $r->status,
            'is_final_delivery' => (bool) $r->is_final_delivery,
            'line_count' => $r->lines_count ?? null,
            'received_by' => $r->receivedBy?->full_name,
        ];
    }

    private function detail(MaterialDeliveryReceipt $r): array
    {
        return $this->summary($r) + [
            'invoice_no' => $r->invoice_no,
            'remarks' => $r->remarks,
            'lines' => $r->lines->map(fn ($line) => [
                'id' => $line->line_id,
                'pi_line_id' => $line->pi_line_id,
                'requirement_id' => $line->requirement_id,
                'material' => $line->material?->material_name,
                'material_code' => $line->material?->material_code,
                'uom' => $line->unitOfMeasure?->uom_code,
                'lot_no' => $line->lot_no,
                'received_qty' => (float) $line->received_qty,
                'accepted_qty' => (float) $line->accepted_qty,
                'rejected_qty' => (float) $line->rejected_qty,
                // Which lot the accepted quantity became, so a bag on the floor
                // traces back to the delivery it arrived on.
                'stock_item_id' => $line->stock_item_id,
                'movement_id' => $line->movement_id,
                'remarks' => $line->remarks,
            ])->values(),
        ];
    }
}
