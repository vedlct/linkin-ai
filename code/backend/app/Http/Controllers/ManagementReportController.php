<?php

namespace App\Http\Controllers;

use App\Services\Reports\ProductionDashboard;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The management reports.
 *
 * Every one of these reads a database view rather than assembling its figures
 * here. That is deliberate: the same numbers are quoted in a meeting, exported
 * to a spreadsheet and read off a screen, and three implementations of one
 * total is three answers to one question.
 *
 * Company scoping is applied by this layer, because a view cannot see who is
 * asking. Every report is filtered to the acting company by default, and the
 * two that are genuinely group-wide — the production summary across BWSL and
 * DISL, which is what the client's own report is called — take an explicit
 * `both_companies` flag rather than leaking by omission.
 */
class ManagementReportController extends Controller
{
    /**
     * PO Detail Tracker — where every order has reached, across every
     * department, in one view.
     */
    public function poTracker(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer' => ['nullable', 'string', 'max:120'],
            'stage' => ['nullable', 'string', 'max:40'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $rows = $this->scoped('vw_po_detail_tracker')
            ->when($filters['buyer'] ?? null, fn ($q, $v) => $q->where('buyer_name', $v))
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->where('stage_code', $v))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('po_number', 'like', "%{$v}%")
                    ->orWhere('style_no', 'like', "%{$v}%")
                    ->orWhere('buyer_name', 'like', "%{$v}%");
            }))
            ->orderByDesc('po_id')
            ->limit(500)
            ->get();

        return ApiResponse::ok($rows);
    }

    /**
     * Order Booking Summary — buyer-wise, and by month and stage.
     *
     * Two cuts of one question, returned together because the screen shows them
     * together and a second round trip for the second half would let one be
     * refreshed without the other.
     */
    public function orderBookingSummary(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'from_month' => ['nullable', 'string', 'max:7'],
            'to_month' => ['nullable', 'string', 'max:7'],
        ]);

        return ApiResponse::ok([
            'by_buyer' => $this->scoped('vw_order_summary_buyer_wise')
                ->orderByDesc('total_confirmed_qty')
                ->get(),
            'by_month' => $this->scoped('vw_order_summary_monthly_status')
                ->when($filters['from_month'] ?? null, fn ($q, $v) => $q->where('order_month', '>=', $v))
                ->when($filters['to_month'] ?? null, fn ($q, $v) => $q->where('order_month', '<=', $v))
                ->orderBy('order_month')
                ->orderBy('sequence_order')
                ->get(),
        ]);
    }

    /**
     * Month-wise Confirmed Quantity.
     */
    public function monthlyConfirmedQty(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer' => ['nullable', 'string', 'max:120'],
            'year' => ['nullable', 'integer'],
            'from_month' => ['nullable', 'string', 'max:7'],
            'to_month' => ['nullable', 'string', 'max:7'],
        ]);

        $rows = $this->scoped('vw_monthly_confirmed_qty')
            ->when($filters['buyer'] ?? null, fn ($q, $v) => $q->where('buyer_name', $v))
            ->when($filters['year'] ?? null, fn ($q, $v) => $q->where('booking_year', $v))
            ->when($filters['from_month'] ?? null, fn ($q, $v) => $q->where('booking_month', '>=', $v))
            ->when($filters['to_month'] ?? null, fn ($q, $v) => $q->where('booking_month', '<=', $v))
            ->orderBy('booking_month')
            ->orderBy('buyer_name')
            ->get();

        return ApiResponse::ok($rows);
    }

    /**
     * Initial Booking vs Confirmed Balance.
     *
     * The variance the whole pre-booking module exists to produce. The view
     * reports the declared figure and the linked orders side by side, and the
     * gap between them — a booking where those two disagree is the row this
     * report is opened for.
     */
    public function bookingVsConfirmed(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer' => ['nullable', 'string', 'max:120'],
            'status' => ['nullable', 'string', 'max:30'],
            'from_month' => ['nullable', 'date'],
            'to_month' => ['nullable', 'date'],
            'gaps_only' => ['nullable', 'boolean'],
        ]);

        $rows = $this->scoped('vw_initial_booking_cfmd_balance')
            ->when($filters['buyer'] ?? null, fn ($q, $v) => $q->where('buyer_name', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['from_month'] ?? null, fn ($q, $v) => $q->whereDate('booking_month', '>=', $v))
            ->when($filters['to_month'] ?? null, fn ($q, $v) => $q->whereDate('booking_month', '<=', $v))
            // Only the bookings whose declared figure and whose real orders
            // disagree — which is what somebody opening this report is after.
            ->when($filters['gaps_only'] ?? false, fn ($q) => $q->whereRaw('ABS(reconciliation_gap) > 0.001'))
            ->orderByDesc('booking_month')
            ->get()
            // DECIMAL columns arrive from PDO as strings. Every other report
            // here is read as loose columns and coerced where it is shown, but
            // this one has a named shape the client sorts by quantity and by
            // gap — and "10000.00" sorts before "9000.00" as text. Cast once,
            // at the edge, rather than in each place a figure is read.
            ->map(function (object $row): object {
                foreach ([
                    'booking_qty',
                    'declared_confirmed_qty',
                    'linked_order_qty',
                    'actual_balance_qty',
                    'reconciliation_gap',
                    'conversion_pct',
                ] as $column) {
                    $row->{$column} = (float) $row->{$column};
                }

                return $row;
            });

        return ApiResponse::ok($rows);
    }

    /**
     * BWSL / DISL Production Summary.
     *
     * The one report meant to be read across both companies as well as within
     * one — it is what the client calls it. Scoped by default all the same, and
     * widened only when asked.
     */
    public function productionSummary(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'both_companies' => ['nullable', 'boolean'],
            'stage' => ['nullable', 'string', 'max:20'],
            'from_month' => ['nullable', 'string', 'max:7'],
            'to_month' => ['nullable', 'string', 'max:7'],
        ]);

        $query = DB::table('vw_bwsl_disl_production_summary');

        if (! ($filters['both_companies'] ?? false)) {
            $query->where('company_id', ActingContext::companyId());
        }

        $rows = $query
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->where('production_stage', $v))
            ->when($filters['from_month'] ?? null, fn ($q, $v) => $q->where('production_month', '>=', $v))
            ->when($filters['to_month'] ?? null, fn ($q, $v) => $q->where('production_month', '<=', $v))
            ->orderBy('production_month')
            ->orderBy('unit_code')
            ->get();

        return ApiResponse::ok($rows);
    }

    /**
     * The GM's production dashboard: capacity against booking by gauge group,
     * the month's order pipeline, yarn that has not arrived for inspections
     * that are close, shipped value, the largest buyers, the machines, and
     * minutes by month and gauge group.
     *
     * Unlike the reports above it is assembled rather than read from one view
     * — eight figures from six tables — so the arithmetic lives in one service
     * the tests hold to the master schedule's own totals. Scoped to the acting
     * company unless both companies are asked for, like the production summary.
     */
    public function productionDashboard(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'month' => ['nullable', 'date_format:Y-m'],
            'both_companies' => ['nullable', 'boolean'],
        ]);

        $both = (bool) ($filters['both_companies'] ?? false);
        $companyId = ActingContext::companyId();

        if (! $both && $companyId === null) {
            return ApiResponse::ok([]);
        }

        return ApiResponse::ok(
            (new ProductionDashboard($both ? null : $companyId))->build($filters['month'] ?? null)
        );
    }

    /**
     * The management dashboard's own figures.
     */
    public function dashboard(): JsonResponse
    {
        $metrics = DB::table('vw_dashboard_metrics')
            ->where('company_id', ActingContext::companyId())
            ->first();

        if ($metrics === null) {
            return ApiResponse::ok([]);
        }

        // The two money-and-quantity columns come back as decimal strings; the
        // counts are already integers. The dashboard colours a figure by
        // comparing it with zero, and "0.00" is not zero to a comparison.
        $metrics->total_confirmed_qty = (float) $metrics->total_confirmed_qty;
        $metrics->budget_remaining_usd = (float) $metrics->budget_remaining_usd;

        return ApiResponse::ok($metrics);
    }

    /**
     * A view, filtered to the company asking.
     *
     * A view cannot see who is asking, so the boundary is applied here. With no
     * acting company this returns nothing rather than everything — the same way
     * the model scope behaves, and for the same reason.
     */
    private function scoped(string $view): Builder
    {
        $companyId = ActingContext::companyId();

        $query = DB::table($view);

        return $companyId === null
            ? $query->whereRaw('1 = 0')
            : $query->where('company_id', $companyId);
    }
}
