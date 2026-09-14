<?php

namespace App\Http\Controllers;

use App\Models\ExportShipment;
use App\Models\Shipment;
use App\Services\ExportService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Export documents and proceeds.
 *
 * The selling half of Commercial, and the one with a clock on it: between the
 * goods leaving and the money landing sits a set of documents, and every day
 * they are not with the bank is a day the company has shipped and not been
 * paid. So the list is ordered by how long each has been waiting, and the
 * shipments with no file at all are offered alongside — an export nobody opened
 * a file for is the one that goes unnoticed longest.
 */
class ExportController extends Controller
{
    public function __construct(private readonly ExportService $exports) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'status' => ['nullable', 'string', 'max:30'],
            'outstanding_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = ExportShipment::query()
            ->with([
                'shipment:shipment_id,shipment_no,buyer_id,shipment_mode,actual_ship_date,invoice_value,currency_code,status',
                'shipment.buyer:buyer_id,buyer_name',
                'bank:bank_id,bank_name',
                'handledBy:user_id,full_name',
            ])
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['outstanding_only'] ?? false, fn ($q) => $q->outstanding())
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('export_invoice_no', 'like', "%{$v}%")
                        ->orWhere('export_lc_no', 'like', "%{$v}%")
                        ->orWhere('bl_awb_no', 'like', "%{$v}%")
                        ->orWhere('exp_form_no', 'like', "%{$v}%")
                        ->orWhereHas('shipment', fn ($s) => $s->where('shipment_no', 'like', "%{$v}%"));
                });
            })
            // The ones waiting longest first; a file with no submission date has
            // not started waiting yet.
            ->orderByRaw('doc_submission_date IS NULL, doc_submission_date')
            ->orderByDesc('export_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($e) => $this->present($e))->values()
        );
    }

    /**
     * Shipments that have gone out with no export file opened for them.
     */
    public function undocumented(): JsonResponse
    {
        $shipments = Shipment::query()
            ->despatched()
            ->whereDoesntHave('export')
            ->with('buyer:buyer_id,buyer_name')
            ->orderBy('actual_ship_date')
            ->get();

        return ApiResponse::ok($shipments->map(fn (Shipment $s) => [
            'shipment_id' => $s->shipment_id,
            'shipment_no' => $s->shipment_no,
            'buyer' => $s->buyer?->buyer_name,
            'mode' => $s->shipment_mode,
            'shipped_on' => $s->actual_ship_date?->toDateString(),
            'invoice_no' => $s->invoice_no,
            'invoice_value' => $s->invoice_value === null ? null : (float) $s->invoice_value,
            'currency' => $s->currency_code,
            'days_since_shipment' => $s->actual_ship_date
                ? (int) $s->actual_ship_date->diffInDays(now()->startOfDay())
                : null,
        ])->values());
    }

    public function show(int $id): JsonResponse
    {
        return ApiResponse::ok($this->present($this->load($id), detailed: true));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'shipment_id' => ['required', 'integer'],
            'export_lc_no' => ['nullable', 'string', 'max:60'],
            'export_invoice_no' => ['nullable', 'string', 'max:60'],
            'packing_list_no' => ['nullable', 'string', 'max:60'],
            'bl_awb_no' => ['nullable', 'string', 'max:60'],
            'coo_no' => ['nullable', 'string', 'max:60'],
            'gsp_no' => ['nullable', 'string', 'max:60'],
            'exp_form_no' => ['nullable', 'string', 'max:60'],
            'customs_ref' => ['nullable', 'string', 'max:60'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'bank_id' => ['nullable', 'integer'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $export = $this->exports->open($data['shipment_id'], $data);

        return ApiResponse::created($this->present($this->load($export->getKey()), detailed: true));
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'export_lc_no' => ['nullable', 'string', 'max:60'],
            'export_invoice_no' => ['nullable', 'string', 'max:60'],
            'packing_list_no' => ['nullable', 'string', 'max:60'],
            'bl_awb_no' => ['nullable', 'string', 'max:60'],
            'coo_no' => ['nullable', 'string', 'max:60'],
            'gsp_no' => ['nullable', 'string', 'max:60'],
            'exp_form_no' => ['nullable', 'string', 'max:60'],
            'customs_ref' => ['nullable', 'string', 'max:60'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'bank_id' => ['nullable', 'integer'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $export = ExportShipment::query()->findOrFail($id);

        $this->exports->update($export, $data);

        return ApiResponse::ok($this->present($this->load($id), detailed: true));
    }

    /**
     * Move the file to its next step.
     */
    public function advance(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'status' => ['required', 'in:Documents Prepared,Submitted To Bank,Negotiated,Realised,Discrepant,Cancelled'],
            'doc_submission_date' => ['nullable', 'date'],
            'negotiation_date' => ['nullable', 'date'],
            'realisation_date' => ['nullable', 'date'],
            'realised_amount' => ['nullable', 'numeric', 'min:0'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'bank_id' => ['nullable', 'integer'],
            'export_invoice_no' => ['nullable', 'string', 'max:60'],
            'packing_list_no' => ['nullable', 'string', 'max:60'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $export = ExportShipment::query()->findOrFail($id);

        $this->exports->advance($export, $data['status'], $data);

        return ApiResponse::ok($this->present($this->load($id), detailed: true));
    }

    private function load(int $id): ExportShipment
    {
        return ExportShipment::query()
            ->with([
                'shipment.buyer:buyer_id,buyer_name',
                'bank:bank_id,bank_name',
                'handledBy:user_id,full_name',
            ])
            ->findOrFail($id);
    }

    private function present(ExportShipment $e, bool $detailed = false): array
    {
        $row = [
            'id' => $e->export_id,
            'shipment_id' => $e->shipment_id,
            'shipment_no' => $e->shipment?->shipment_no,
            'buyer' => $e->shipment?->buyer?->buyer_name,
            'mode' => $e->shipment?->shipment_mode,
            'shipped_on' => $e->shipment?->actual_ship_date?->toDateString(),
            'invoice_value' => $e->shipment?->invoice_value === null
                ? null
                : (float) $e->shipment->invoice_value,
            'export_invoice_no' => $e->export_invoice_no,
            'export_lc_no' => $e->export_lc_no,
            'bl_awb_no' => $e->bl_awb_no,
            'bank' => $e->bank?->bank_name,
            'currency' => $e->currency_code,
            'doc_submission_date' => $e->doc_submission_date?->toDateString(),
            'negotiation_date' => $e->negotiation_date?->toDateString(),
            'realisation_date' => $e->realisation_date?->toDateString(),
            'realised_amount' => $e->realised_amount === null ? null : (float) $e->realised_amount,
            'status' => $e->status,
            // Null once the money is in — the clock has stopped.
            'days_awaiting_proceeds' => $e->daysAwaitingProceeds(),
            'handled_by' => $e->handledBy?->full_name,
        ];

        if (! $detailed) {
            return $row;
        }

        return $row + [
            'packing_list_no' => $e->packing_list_no,
            'coo_no' => $e->coo_no,
            'gsp_no' => $e->gsp_no,
            'exp_form_no' => $e->exp_form_no,
            'customs_ref' => $e->customs_ref,
            'bank_id' => $e->bank_id,
            'remarks' => $e->remarks,
            // What the bank paid against what was invoiced. A shortfall is the
            // thing a reconciliation is opened for.
            'shortfall' => $e->realised_amount !== null && $e->shipment?->invoice_value !== null
                ? round((float) $e->shipment->invoice_value - (float) $e->realised_amount, 2)
                : null,
        ];
    }
}
