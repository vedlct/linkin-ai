<?php

namespace App\Http\Controllers;

use App\Models\PurchaseOrder;
use App\Services\DepartmentProgressService;
use App\Services\OrderMaterialViewService;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * A department's orders, and its block of the PO list kept from its own page.
 *
 * Design, Yarn and the Store each open the orders that are with them — or all
 * open orders, since yarn is often bought before Design is done — see what the
 * PO list shows of their part, write it, and move the order on.
 */
class DepartmentProgressController extends Controller
{
    public function __construct(
        private readonly DepartmentProgressService $progress,
        private readonly OrderMaterialViewService $materials,
    ) {}

    public function board(string $block, Request $request): JsonResponse
    {
        if (! in_array($block, DepartmentProgressService::BLOCKS, true)) {
            return ApiResponse::error('not_found', 'No such department.', 404);
        }

        $user = ActingContext::user();

        if (! DepartmentProgressService::canRead($user, $block)) {
            return ApiResponse::error('module_forbidden', 'Your role does not open this department.', 403);
        }

        $filters = $request->validate([
            'scope' => ['nullable', 'in:with_us,all'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $withUs = DepartmentProgressService::WITH[$block];

        $open = fn () => PurchaseOrder::query()
            ->join('po_statuses as st', 'st.status_id', '=', 'purchase_orders.status_id')
            ->where('st.is_terminal', 0)
            ->where('purchase_orders.is_cancelled', 0);

        $counts = [
            'with_us' => $open()->whereIn('st.status_code', $withUs)->count(),
            'all' => $open()->count(),
        ];

        $scope = $filters['scope'] ?? 'with_us';

        $orders = $open()
            ->select('purchase_orders.*')
            ->with(['buyer:buyer_id,buyer_name', 'style', 'status', 'createdBy:user_id,full_name'])
            ->when($scope === 'with_us', fn ($q) => $q->whereIn('st.status_code', $withUs))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(fn ($w) => $w
                ->where('purchase_orders.po_number', 'like', "%{$v}%")
                ->orWhere('purchase_orders.schedule_buyer_label', 'like', "%{$v}%")
                ->orWhere('purchase_orders.merchandiser_name', 'like', "%{$v}%")
                ->orWhereHas('style', fn ($s) => $s->where('style_no', 'like', "%{$v}%"))
                ->orWhereHas('buyer', fn ($b) => $b->where('buyer_name', 'like', "%{$v}%"))))
            ->orderByRaw('COALESCE(purchase_orders.schedule_month, purchase_orders.order_date)')
            ->orderBy('purchase_orders.schedule_line')
            ->orderBy('purchase_orders.po_id')
            ->get();

        $ids = $orders->pluck('po_id')->map(fn ($id) => (int) $id)->all();
        $materials = $this->materials->forOrders($ids);
        $kept = $this->progress->forOrders($ids);
        $sheets = \App\Services\DesignRequestService::sheetsFor($ids);
        $names = DB::table('users')
            ->whereIn('user_id', collect($kept)->flatMap(fn ($k) => [$k->design_updated_by, $k->yarn_updated_by, $k->store_updated_by])->filter()->unique()->values())
            ->pluck('full_name', 'user_id');

        $role = DepartmentProgressService::ROLE[$block];
        $canWrite = DepartmentProgressService::canWrite($user, $block);

        // This department's moves, from each status, read once for the page.
        $moves = DB::table('po_status_transitions as t')
            ->join('po_statuses as s', 's.status_id', '=', 't.to_status_id')
            ->join('roles as r', 'r.role_id', '=', 't.required_role_id')
            ->where('r.role_code', $role)
            ->where('t.requires_remark', 0)
            ->orderBy('s.sequence_order')
            ->get(['t.from_status_id', 's.status_code', 's.status_label'])
            ->groupBy(fn ($row) => (int) $row->from_status_id)
            ->map(fn ($rows) => $rows->map(fn ($row) => [
                'status_code' => $row->status_code,
                'status_label' => $row->status_label,
            ])->values()->all());

        $rows = $orders->map(function (PurchaseOrder $po) use ($block, $materials, $kept, $sheets, $names, $moves, $canWrite) {
            $hand = $kept[(int) $po->po_id] ?? null;
            $by = $hand?->{"{$block}_updated_by"};

            return [
                'po_id' => (int) $po->po_id,
                'po_number' => $po->po_number,
                'buyer' => $po->schedule_buyer_label ?: $po->buyer?->buyer_name,
                'style_no' => $po->style?->style_no,
                'style_name' => $po->style?->style_name,
                'item' => $po->schedule_style_details ?? $po->item_name_code,
                'order_qty' => $po->order_qty === null ? null : (float) $po->order_qty,
                'ccd' => $po->ccd?->toDateString(),
                'delivery_date' => $po->delivery_date?->toDateString(),
                'schedule_month' => $po->schedule_month === null ? null : substr((string) $po->schedule_month, 0, 10),
                'merchandiser' => $po->merchandiser_name ?: $po->createdBy?->full_name,
                'status' => ['code' => $po->status?->status_code, 'label' => $po->status?->status_label],
                'design' => [
                    'total_yarn_kg' => $po->total_yarn_kg === null ? null : (float) $po->total_yarn_kg,
                    'total_fabric_kg' => $po->total_fabric_kg === null ? null : (float) $po->total_fabric_kg,
                    'total_accessories_qty' => $po->total_accessories_qty === null ? null : (float) $po->total_accessories_qty,
                    'sheet_id' => isset($sheets[(int) $po->po_id]) ? (int) $sheets[(int) $po->po_id]->request_id : null,
                    'sheet_status' => $sheets[(int) $po->po_id]->status ?? null,
                ],
                'yarn' => $materials[(int) $po->po_id]['yarn'] ?? null,
                'store' => $materials[(int) $po->po_id]['accessories'] ?? null,
                'updated_by' => $by === null ? null : ($names[$by] ?? null),
                'updated_at' => $hand?->{"{$block}_updated_at"},
                'can_update' => $canWrite,
                'next_moves' => $moves[(int) $po->status_id] ?? [],
            ];
        })->values();

        return ApiResponse::ok([
            'block' => $block,
            'scope' => $scope,
            'counts' => $counts,
            'can_update' => $canWrite,
            'inspection_options' => match ($block) {
                'yarn' => DepartmentProgressService::YARN_INSPECTION,
                'store' => DepartmentProgressService::STORE_INSPECTION,
                default => [],
            },
            'orders' => $rows,
        ]);
    }

    public function update(int $id, string $block, Request $request): JsonResponse
    {
        if (! in_array($block, DepartmentProgressService::BLOCKS, true)) {
            return ApiResponse::error('not_found', 'No such department.', 404);
        }

        if (! DepartmentProgressService::canWrite(ActingContext::user(), $block)) {
            return ApiResponse::error('read_only', 'Only '.DepartmentProgressService::LABEL[$block].' updates these columns.', 403);
        }

        $po = PurchaseOrder::query()->findOrFail($id);
        $data = $request->validate(DepartmentProgressService::rules($block));

        $this->progress->update($po, $block, $data);

        return ApiResponse::ok([
            'po_id' => (int) $po->po_id,
            'materials' => $this->materials->forOrders([(int) $po->po_id])[(int) $po->po_id] ?? null,
        ]);
    }
}
