<?php

namespace App\Http\Controllers;

use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

/**
 * The screen everybody lands on.
 *
 * It used to be made up. The figures came from a fixed list in the browser
 * bundle, the activity stream was five invented sentences, and the order table
 * was a mock module — with a count of the forms the viewer had typed into their
 * own localStorage added on top. A front door that reports on nothing is worse
 * than no front door, because people believe it.
 *
 * Everything here is read from the database. The figures come from
 * vw_dashboard_metrics, which is the same view management's own reports use, so
 * the number on the front page and the number in the report are one number.
 *
 * No module is required to open this. A dashboard everybody has is the point of
 * having one, and each figure is company-scoped whether or not the person
 * reading it holds the module it came from — which is what makes it safe: a
 * count is not a record.
 */
class DashboardController extends Controller
{
    public function index(): JsonResponse
    {
        $companyId = ActingContext::companyId();

        // A view cannot see who is asking, so the boundary is applied here.
        // With no acting company this returns nothing rather than everything.
        $metrics = $companyId === null
            ? null
            : DB::table('vw_dashboard_metrics')->where('company_id', $companyId)->first();

        return ApiResponse::ok([
            'metrics' => $this->figures($metrics),
            'activity' => $this->recentActivity(),
            'orders' => $this->recentOrders(),
        ]);
    }

    /**
     * The fifteen figures, named as the view names them.
     *
     * Returned whole rather than cut down per role. Which of them a department's
     * dashboard shows is a question about that screen, and the screen is where
     * that answer belongs; what the database owes it is the numbers.
     *
     * @return array<string, int|float>
     */
    private function figures(?object $metrics): array
    {
        // Two of the view's columns are money and quantity, which MySQL hands
        // back as decimal strings. A dashboard colours a figure by comparing it
        // with zero, and "0.00" is not zero to a comparison.
        return [
            'active_orders' => (int) ($metrics->active_orders ?? 0),
            'overdue_orders' => (int) ($metrics->overdue_orders ?? 0),
            'total_confirmed_qty' => (float) ($metrics->total_confirmed_qty ?? 0),
            'samples_with_buyer' => (int) ($metrics->samples_with_buyer ?? 0),
            'pis_awaiting_approval' => (int) ($metrics->pis_awaiting_approval ?? 0),
            'budget_remaining_usd' => (float) ($metrics->budget_remaining_usd ?? 0),
            'budgets_exhausted' => (int) ($metrics->budgets_exhausted ?? 0),
            'requirements_uncovered' => (int) ($metrics->requirements_uncovered ?? 0),
            'payments_pending' => (int) ($metrics->payments_pending ?? 0),
            'lcs_expiring_soon' => (int) ($metrics->lcs_expiring_soon ?? 0),
            'orders_awaiting_review' => (int) ($metrics->orders_awaiting_review ?? 0),
            'capacity_months_overbooked' => (int) ($metrics->capacity_months_overbooked ?? 0),
            'low_stock_items' => (int) ($metrics->low_stock_items ?? 0),
        ];
    }

    /**
     * What has actually happened, newest first.
     *
     * Read from the workflow history, which is the building's own record of who
     * moved which order and when. It is append-only, so this is a report of
     * events rather than a summary somebody could have tidied.
     *
     * The company boundary comes from the orders: the history table has no
     * company of its own, and joining through the scoped model is what keeps a
     * BWSL dashboard from narrating DISL's day.
     *
     * @return list<array<string, mixed>>
     */
    private function recentActivity(): array
    {
        return PurchaseOrder::query()
            ->join('po_workflow_history as h', 'h.po_id', '=', 'purchase_orders.po_id')
            ->leftJoin('po_statuses as f', 'f.status_id', '=', 'h.from_status_id')
            ->join('po_statuses as t', 't.status_id', '=', 'h.to_status_id')
            ->leftJoin('users as u', 'u.user_id', '=', 'h.changed_by')
            ->leftJoin('buyers as b', 'b.buyer_id', '=', 'purchase_orders.buyer_id')
            ->orderByDesc('h.changed_at')
            ->orderByDesc('h.history_id')
            ->limit(15)
            ->get([
                'h.history_id',
                'purchase_orders.po_number',
                'b.buyer_name',
                'f.status_label as from_status',
                't.status_label as to_status',
                't.badge_tone',
                'u.full_name as changed_by',
                'h.changed_at',
                'h.remarks',
            ])
            ->map(fn ($row) => [
                'id' => (int) $row->history_id,
                'po_number' => $row->po_number,
                'buyer' => $row->buyer_name,
                // Null on the first move: an order does not come from anywhere.
                'from_status' => $row->from_status,
                'to_status' => $row->to_status,
                'tone' => $row->badge_tone,
                'changed_by' => $row->changed_by,
                'changed_at' => $row->changed_at,
                'remarks' => $row->remarks,
            ])
            ->all();
    }

    /**
     * The ten most recent orders, for the table under the figures.
     *
     * @return list<array<string, mixed>>
     */
    private function recentOrders(): array
    {
        return PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_name', 'style:style_id,style_no,style_name', 'status'])
            ->orderByDesc('po_id')
            ->limit(10)
            ->get()
            ->map(fn ($po) => [
                'po_id' => $po->po_id,
                'po_number' => $po->po_number,
                'buyer' => $po->buyer?->buyer_name,
                'style' => $po->style?->style_name ?? $po->style?->style_no,
                'status' => $po->status?->status_label,
                'quantity' => (float) $po->order_qty,
                'delivery_date' => $po->ccd?->toDateString() ?? $po->delivery_date?->toDateString(),
            ])
            ->all();
    }
}
