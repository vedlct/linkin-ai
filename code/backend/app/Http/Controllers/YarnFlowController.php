<?php

namespace App\Http\Controllers;

use App\Services\YarnFlow;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The yarn workflow, each department working its own stages from its own module:
 *
 *  - Merchandiser (merchandise module): requirement, dyeing order, PI handover
 *    (stages 3–5); hears of arrivals and final quantities.
 *  - Yarn controller (yarn module): records the PI, receives the lot,
 *    confirms the final accepted qty (stages 5, 6, 8).
 *  - QC team (quality module): the QC report (stage 7).
 *
 * Every department reads the same inventory (stage 9).
 */
class YarnFlowController extends Controller
{
    public function __construct(private readonly YarnFlow $flow) {}

    // ======================================================= merchandiser

    /** The orders to work a requirement for (the merchandiser's own first), and the vendors on file. */
    public function orders(): JsonResponse
    {
        $me = ActingContext::userId();
        $company = $this->flow->company();

        $orders = DB::table('purchase_orders as po')
            ->leftJoin('styles as s', 's.style_id', '=', 'po.style_id')
            ->leftJoin('buyers as b', 'b.buyer_id', '=', 'po.buyer_id')
            ->where('po.company_id', $company)
            ->whereNull('po.deleted_at')
            ->orderByRaw('po.created_by = ? DESC', [$me])
            ->orderByDesc('po.po_id')
            ->limit(4000)
            ->get(['po.po_id as id', 'po.po_number as po_no', 's.style_no as style', 'b.buyer_name as buyer', 'po.schedule_buyer_label as label', 'po.created_by']);

        $suppliers = DB::table('suppliers')->whereNull('deleted_at')->whereIn('supplier_type', ['Yarn', 'Both'])
            ->where(fn ($q) => $q->whereNull('company_id')->orWhere('company_id', $company))->pluck('supplier_name')
            ->merge(DB::table('yarn_dyeing_orders')->where('company_id', $company)->pluck('supplier_name'))
            ->map(fn ($n) => trim((string) $n))->filter()->unique(fn ($n) => mb_strtolower($n))->sort(SORT_NATURAL | SORT_FLAG_CASE)->values();

        return ApiResponse::ok([
            'orders' => $orders->map(fn ($o) => [
                'id' => (int) $o->id,
                'po_no' => $o->po_no,
                'style' => $o->style,
                'buyer' => $o->buyer ?? $o->label,
                'mine' => $me !== null && (int) $o->created_by === $me,
            ])->values(),
            'suppliers' => $suppliers,
        ]);
    }

    /** Stage 3. */
    public function requirement(int $poId): JsonResponse
    {
        return ApiResponse::ok($this->flow->requirement($poId));
    }

    /** Stage 4. */
    public function placeDyeingOrder(Request $request): JsonResponse
    {
        $input = $request->validate([
            'do_no' => ['required', 'string', 'max:60'],
            'do_date' => ['required', 'date'],
            'supplier' => ['required', 'string', 'max:150'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'lines' => ['required', 'array', 'min:1', 'max:200'],
            'lines.*.po_id' => ['required', 'integer'],
            'lines.*.composition' => ['required', 'string', 'max:200'],
            'lines.*.colour' => ['present', 'nullable', 'string', 'max:150'],
            'lines.*.order_qty' => ['required', 'numeric', 'min:0.001'],
        ]);

        return ApiResponse::created($this->flow->placeDyeingOrder($input, (int) ActingContext::userId()));
    }

    public function dyeingOrders(Request $request): JsonResponse
    {
        return ApiResponse::ok($this->flow->dyeingOrders($this->whose($request)));
    }

    /** Stage 5: the vendor PI handed to the yarn controller. */
    public function handOver(Request $request): JsonResponse
    {
        $input = $request->validate([
            'pi_no' => ['required', 'string', 'max:60'],
            'pi_date' => ['nullable', 'date'],
            'expected_date' => ['nullable', 'date'],
            'supplier' => ['required', 'string', 'max:150'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'file' => ['nullable', 'file', 'max:15360', 'mimes:pdf,jpg,jpeg,png,webp,xlsx,xls,doc,docx'],
            'lines' => ['required', 'array', 'min:1', 'max:200'],
            'lines.*.do_line_id' => ['required', 'integer', 'distinct'],
            'lines.*.pi_qty' => ['required', 'numeric', 'min:0.001'],
        ]);

        return ApiResponse::created($this->flow->handOver($input, (int) ActingContext::userId(), $request->file('file')));
    }

    /** The PI document the merchandiser attached. */
    public function piFile(int $id)
    {
        return $this->flow->piFile($id);
    }

    // ==================================================== yarn controller

    /** Stage 5: the controller records the PI and waits for delivery. */
    public function record(int $id): JsonResponse
    {
        $this->flow->record($id);

        return ApiResponse::ok(['recorded' => true]);
    }

    public function nextRef(): JsonResponse
    {
        return ApiResponse::ok(['ref' => $this->flow->nextRef($this->flow->company())]);
    }

    /** Stage 6: the lot received at the factory, one allocation row per PI line it carries. */
    public function receive(Request $request): JsonResponse
    {
        $input = $request->validate([
            'receive_date' => ['required', 'date'],
            'supplier' => ['required', 'string', 'max:150'],
            'challan_no' => ['nullable', 'string', 'max:60'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'rows' => ['required', 'array', 'min:1', 'max:300'],
            'rows.*.line_id' => ['required', 'integer', 'distinct'],
            'rows.*.qty' => ['required', 'numeric', 'min:0.001'],
            'rows.*.lot_no' => ['nullable', 'string', 'max:60'],
        ], [
            'rows.*.line_id.distinct' => 'A PI line can be given only once in a delivery.',
        ]);

        return ApiResponse::created(['ref' => $this->flow->receive($input)]);
    }

    /** Stage 8. */
    public function confirm(int $id): JsonResponse
    {
        return ApiResponse::ok(['rev' => $this->flow->confirm($id)]);
    }

    // ============================================================= QC

    /** Stage 7: QC's report on one delivery. */
    public function qcReport(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'qc_date' => ['required', 'date'],
            'qc_status' => ['required', 'in:'.implode(',', YarnFlow::QC_STATUSES)],
            'remarks' => ['nullable', 'string', 'max:500'],
            'rows' => ['required', 'array', 'min:1'],
            'rows.*.row_id' => ['required', 'integer', 'distinct'],
            'rows.*.inspected' => ['required', 'numeric', 'min:0'],
            'rows.*.accepted' => ['required', 'numeric', 'min:0'],
            'rows.*.rejected' => ['required', 'numeric', 'min:0'],
        ]);

        return ApiResponse::ok(['rev' => $this->flow->qcReport($id, $input)]);
    }

    // ================================================= everybody reads

    public function pis(Request $request): JsonResponse
    {
        return ApiResponse::ok($this->flow->pis($this->whose($request)));
    }

    public function lines(Request $request): JsonResponse
    {
        return ApiResponse::ok($this->flow->lines($this->whose($request)));
    }

    public function deliveries(Request $request): JsonResponse
    {
        return ApiResponse::ok($this->flow->deliveries($this->whose($request)));
    }

    /** ?mine=1 narrows to the signed-in merchandiser's own PIs. */
    private function whose(Request $request): ?int
    {
        return $request->boolean('mine') ? ActingContext::userId() : null;
    }
}
