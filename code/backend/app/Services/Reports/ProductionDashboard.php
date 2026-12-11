<?php

namespace App\Services\Reports;

use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * The production dashboard the GM reads: the factories' month at a glance.
 *
 * Eight figures, each worked out the way the client's own master schedule works
 * it out, but from the system's records — so an order typed in here and an
 * order imported from the workbook count the same way.
 *
 * Booked minutes are quantity × costing minutes, for orders and for pre-bookings
 * together, because machine time held for an expected order is machine time
 * nobody else can have. Capacity is production machines × working days × shifts
 * × minutes, from machine_capacities. A month is the month an order is
 * scheduled for — or, for an order entered here without a schedule month, the
 * month of its order date.
 */
final class ProductionDashboard
{
    private const GROUPS = ['3GG', 'MULTI', '9GG', '12GG'];

    /** Days ahead an inspection counts as close enough to worry about yarn. */
    private const YARN_WINDOW_DAYS = 14;

    public function __construct(private readonly ?int $companyId) {}

    /**
     * @return array<string, mixed>
     */
    public function build(?string $month, ?CarbonImmutable $today = null): array
    {
        $today ??= CarbonImmutable::today();
        $months = $this->availableMonths();
        $month = $this->chooseMonth($month, $months, $today);
        $start = CarbonImmutable::parse($month.'-01');

        return [
            'month' => $month,
            'months' => $months,
            'scope' => $this->companyId === null ? 'both' : 'company',
            'as_of' => $today->toDateString(),
            'last_import' => DB::table('master_schedule_imports')
                ->orderByDesc('import_id')
                ->first(['file_name', 'schedule_updated_at', 'imported_at']),
            'groups' => DB::table('gauge_groups')->orderBy('sort_order')->get(['group_code', 'group_name']),
            'capacity' => $this->capacity($start),
            'pipeline' => $this->pipeline($start),
            'yarn_risk' => $this->yarnRisk($start, $today),
            'shipped' => $this->shipped($start),
            'top_buyers' => $this->topBuyers($start),
            'machines' => $this->machines(),
            'costing_minutes' => $this->costingMinutes($start),
            'month_by_group' => $this->monthByGroup($start),
            'month_by_gauge' => $this->monthByGauge($start),
            'factory_shipments' => $this->factoryShipments($start),
            'booking_promise' => $this->bookingPromise($start),
        ];
    }

    // ------------------------------------------------------------ 1. capacity vs booking

    /** @return array<int, array<string, mixed>> */
    private function capacity(CarbonImmutable $month): array
    {
        $capacity = $this->scoped(DB::table('machine_capacities as mc'), 'mc')
            ->join('gauges as g', 'g.gauge_id', '=', 'mc.gauge_id')
            ->join('gauge_groups as gg', 'gg.group_id', '=', 'g.gauge_group_id')
            ->where('mc.capacity_month', $month->toDateString())
            ->groupBy('gg.group_code')
            ->selectRaw('gg.group_code, SUM(mc.available_minutes) AS minutes, SUM(mc.machine_count) AS machines')
            ->get()
            ->keyBy('group_code');

        $booked = $this->booked($month, $month->endOfMonth())->keyBy('code');

        $rows = [];

        foreach (self::GROUPS as $code) {
            $rows[] = $this->capacityRow(
                $code,
                (float) ($capacity[$code]->minutes ?? 0),
                (float) ($booked[$code]->minutes ?? 0),
                (float) ($booked[$code]->qty ?? 0),
                (int) ($capacity[$code]->machines ?? 0),
            );
        }

        $rows[] = $this->capacityRow(
            'ALL',
            array_sum(array_column($rows, 'capacity_minutes')),
            array_sum(array_column($rows, 'booked_minutes')),
            array_sum(array_column($rows, 'booked_qty')),
            array_sum(array_column($rows, 'machines')),
        );

        return $rows;
    }

    /** @return array<string, mixed> */
    private function capacityRow(string $group, float $capacity, float $booked, float $qty, int $machines): array
    {
        return [
            'group_code' => $group,
            'machines' => $machines,
            'capacity_minutes' => $capacity,
            'booked_minutes' => $booked,
            'booked_qty' => $qty,
            'utilisation_pct' => $capacity > 0 ? round($booked / $capacity * 100, 1) : null,
            // Positive: minutes still free. Negative: booked beyond capacity.
            'free_minutes' => $capacity - $booked,
        ];
    }

    // ------------------------------------------------------------ 2. pipeline

    /** @return array<string, int> */
    private function pipeline(CarbonImmutable $month): array
    {
        $knitting = (int) DB::table('po_statuses')->where('status_code', 'KNITTING_IN_PROGRESS')->value('sequence_order');

        $row = $this->ordersInMonths($month, $month->endOfMonth())
            ->join('po_statuses as ps', 'ps.status_id', '=', 'po.status_id')
            ->selectRaw('
                SUM(po.is_cancelled = 1) AS cancelled,
                SUM(po.is_cancelled = 0 AND ps.is_terminal = 1) AS closed,
                SUM(po.is_cancelled = 0 AND ps.is_terminal = 0 AND ps.sequence_order >= ?) AS in_production,
                SUM(po.is_cancelled = 0 AND ps.is_terminal = 0 AND ps.sequence_order < ?) AS not_started,
                COUNT(*) AS total
            ', [$knitting, $knitting])
            ->first();

        $bookings = $this->bookingsInMonths($month, $month->endOfMonth())
            ->selectRaw("SUM(pb.status <> 'Cancelled') AS open, COUNT(*) AS total")
            ->first();

        return [
            'not_started' => (int) $row->not_started,
            'in_production' => (int) $row->in_production,
            'closed' => (int) $row->closed,
            'cancelled' => (int) $row->cancelled,
            'total' => (int) $row->total,
            'pre_bookings_open' => (int) $bookings->open,
            'pre_bookings_total' => (int) $bookings->total,
        ];
    }

    // ------------------------------------------------------------ 3. yarn risk

    /** @return array<string, mixed> */
    private function yarnRisk(CarbonImmutable $month, CarbonImmutable $today): array
    {
        $horizon = $today->addDays(self::YARN_WINDOW_DAYS);

        $rows = $this->ordersInMonths($month, $month->endOfMonth())
            ->join('po_statuses as ps', 'ps.status_id', '=', 'po.status_id')
            ->join('buyers as b', 'b.buyer_id', '=', 'po.buyer_id')
            ->leftJoin('buyer_brands as br', 'br.brand_id', '=', 'po.brand_id')
            ->where('po.is_cancelled', 0)
            ->where('ps.is_terminal', 0)
            ->where('po.yarn_in_house', 0)
            ->where('po.order_qty', '>', 0)
            ->whereNotNull('po.inspection_date')
            ->where('po.inspection_date', '<=', $horizon->toDateString())
            ->orderBy('po.inspection_date')
            ->get([
                'po.po_id', 'po.po_number', 'b.buyer_name', 'br.brand_name', 'po.merchandiser_name',
                'po.order_qty', 'po.inspection_date', 'po.yarn_eta', 'po.yarn_local_status', 'po.yarn_import_status',
                'po.production_status_note',
            ])
            ->map(function (object $row) use ($today) {
                $row->order_qty = (float) $row->order_qty;
                $row->days_to_inspection = $today->diffInDays(CarbonImmutable::parse($row->inspection_date), false);
                $row->overdue = $row->days_to_inspection < 0;

                return $row;
            });

        return [
            'window_days' => self::YARN_WINDOW_DAYS,
            'overdue' => $rows->where('overdue', true)->count(),
            'due_soon' => $rows->where('overdue', false)->count(),
            'rows' => $rows->values(),
        ];
    }

    // ------------------------------------------------------------ 4. shipped value

    /** @return array<int, array<string, mixed>> */
    private function shipped(CarbonImmutable $month): array
    {
        return DB::table('export_month_summaries')
            ->when(
                $this->companyId === null,
                fn ($q) => $q->whereNull('company_id'),
                fn ($q) => $q->where('company_id', $this->companyId),
            )
            ->whereYear('summary_month', $month->year)
            ->orderBy('summary_month')
            ->get(['summary_month', 'order_qty', 'shipped_qty', 'excess_qty', 'shipped_value', 'currency_code'])
            ->map(fn (object $row) => [
                'month' => substr((string) $row->summary_month, 0, 7),
                'order_qty' => (float) $row->order_qty,
                'shipped_qty' => (float) $row->shipped_qty,
                'excess_qty' => (float) $row->excess_qty,
                'shipped_value' => (float) $row->shipped_value,
                'currency_code' => $row->currency_code,
            ])
            ->all();
    }

    // ------------------------------------------------------------ 5. top buyers

    /** @return array<int, array<string, mixed>> */
    private function topBuyers(CarbonImmutable $month): array
    {
        return $this->ordersInMonths($month->startOfYear(), $month->endOfMonth())
            ->join('buyers as b', 'b.buyer_id', '=', 'po.buyer_id')
            ->where('po.is_cancelled', 0)
            ->groupBy('b.buyer_id', 'b.buyer_name')
            ->selectRaw('b.buyer_name, SUM(po.order_qty) AS qty, SUM(COALESCE(po.total_minutes, 0)) AS minutes, COUNT(*) AS orders')
            ->havingRaw('SUM(po.order_qty) > 0')
            ->orderByDesc('qty')
            ->limit(10)
            ->get()
            ->map(fn (object $row) => [
                'buyer_name' => $row->buyer_name,
                'qty' => (float) $row->qty,
                'minutes' => (float) $row->minutes,
                'orders' => (int) $row->orders,
            ])
            ->all();
    }

    // ------------------------------------------------------------ 6 & 7. machines

    /** @return array<int, array<string, mixed>> */
    private function machines(): array
    {
        return $this->scoped(DB::table('machines as m'), 'm')
            ->join('production_units as u', 'u.unit_id', '=', 'm.unit_id')
            ->where('m.is_active', 1)
            ->where('m.status', '<>', 'Retired')
            ->groupBy('u.unit_id', 'u.company_id', 'u.unit_code', 'u.unit_name')
            // A company's units together: Best Wool, Surabari, then Dynamic.
            ->orderBy('u.company_id')
            ->orderBy('u.unit_id')
            ->selectRaw("u.unit_code, u.unit_name, SUM(m.purpose = 'Production') AS production, SUM(m.purpose = 'Sample') AS sample, COUNT(*) AS total")
            ->get()
            ->map(fn (object $row) => [
                'unit_code' => $row->unit_code,
                'unit_name' => $row->unit_name,
                'production' => (int) $row->production,
                'sample' => (int) $row->sample,
                'total' => (int) $row->total,
            ])
            ->all();
    }

    /** @return array<string, float|int> */
    private function costingMinutes(CarbonImmutable $month): array
    {
        $row = $this->ordersInMonths($month, $month->endOfMonth())
            ->selectRaw('SUM(COALESCE(po.costing_minutes, 0)) AS minutes, SUM(po.costing_minutes IS NOT NULL) AS costed, COUNT(*) AS total')
            ->first();

        return [
            'minutes' => (float) $row->minutes,
            'lines_with_costing' => (int) $row->costed,
            'lines' => (int) $row->total,
        ];
    }

    // ------------------------------------------------------------ 8. month × gauge group

    /** @return array<int, array<string, mixed>> */
    private function monthByGroup(CarbonImmutable $month): array
    {
        $from = $month->startOfYear();
        $to = $month->endOfYear();
        $booked = [];

        foreach ($this->booked($from, $to, perMonth: true) as $row) {
            $booked[$row->month][$row->code] = $row;
        }

        $out = [];

        for ($m = $from; $m <= $to; $m = $m->addMonth()) {
            $key = $m->format('Y-m');
            $groups = [];
            $qty = $minutes = 0.0;

            foreach (self::GROUPS as $code) {
                $q = (float) ($booked[$key][$code]->qty ?? 0);
                $min = (float) ($booked[$key][$code]->minutes ?? 0);
                $groups[$code] = ['qty' => $q, 'minutes' => $min, 'avg_minutes' => $q > 0 ? round($min / $q, 2) : null];
                $qty += $q;
                $minutes += $min;
            }

            $out[] = [
                'month' => $key,
                'groups' => $groups,
                'qty' => $qty,
                'minutes' => $minutes,
                'avg_minutes' => $qty > 0 ? round($minutes / $qty, 2) : null,
            ];
        }

        return $out;
    }

    /**
     * The same minutes, gauge by gauge rather than by group.
     *
     * Section 8 of the client's own GM report is written this way — 3, 5, 7, 9
     * and 12 GG each with its minutes and its minutes per piece — and a group
     * total cannot be taken apart into it.
     *
     * @return array<int, array<string, mixed>>
     */
    private function monthByGauge(CarbonImmutable $month): array
    {
        $from = $month->startOfYear();
        $to = $month->endOfYear();
        $codes = DB::table('gauges')->orderBy('sort_order')->pluck('gauge_code')->all();
        $booked = [];

        foreach ($this->booked($from, $to, perMonth: true, by: 'gauge') as $row) {
            $booked[$row->month][$row->code] = $row;
        }

        $out = [];

        for ($m = $from; $m <= $to; $m = $m->addMonth()) {
            $key = $m->format('Y-m');
            $gauges = [];

            foreach ($codes as $code) {
                $qty = (float) ($booked[$key][$code]->qty ?? 0);
                $minutes = (float) ($booked[$key][$code]->minutes ?? 0);
                $gauges[$code] = [
                    'qty' => $qty,
                    'minutes' => $minutes,
                    'avg_minutes' => $qty > 0 ? round($minutes / $qty, 1) : null,
                ];
            }

            $out[] = ['month' => $key, 'gauges' => $gauges];
        }

        return ['codes' => $codes, 'months' => $out];
    }

    // ------------------------------------------------------------ 10. shipped by factory

    /**
     * What each floor shipped, month by month, as the summary sheet states it.
     *
     * The export summary above counts the group and each company; this counts
     * the three floors inside them — Best Wool's two lines and Dynamic — which
     * is how the GM asks the question.
     *
     * @return array<int, array<string, mixed>>
     */
    private function factoryShipments(CarbonImmutable $month): array
    {
        return DB::table('export_factory_months as f')
            ->leftJoin('production_units as u', 'u.unit_id', '=', 'f.unit_id')
            ->when($this->companyId !== null, fn ($q) => $q->where('u.company_id', $this->companyId))
            ->whereYear('f.summary_month', $month->year)
            ->groupBy('f.factory_label')
            ->selectRaw('f.factory_label, SUM(f.shipped_qty) AS qty, MAX(f.summary_month) AS last_month')
            ->havingRaw('SUM(f.shipped_qty) > 0')
            ->orderByDesc('qty')
            ->get()
            ->map(fn (object $row) => [
                'factory' => $row->factory_label,
                'qty' => (float) $row->qty,
                'last_month' => substr((string) $row->last_month, 0, 7),
            ])
            ->all();
    }

    // ------------------------------------------------------------ 11. against the pre-booking

    /**
     * What each buyer promised at the start of the year against what they have
     * confirmed since, from the workbook's comparison sheet.
     *
     * The sheet does not always promise and confirm under one name. MGF holds
     * machine time once and then orders as MGF (Premium Brands), MGF (Victoria's
     * Secret) and MGF (Lane Bryant); Bonobo, Celio and GMS hold theirs together
     * and order one by one. So the promise is what leads here, and against each
     * promise goes the confirmed quantity of every name it covers — which is the
     * same addition the sheet does in its own "MGF ALL BRAND" and
     * "BONOBO/CELIO/GMS" lines, and those lines are left out so nothing counts
     * twice.
     *
     * It is written for the group as a whole, so it reads the same whichever
     * company is being looked at.
     *
     * @return array<int, array<string, mixed>>
     */
    private function bookingPromise(CarbonImmutable $month): array
    {
        $rows = DB::table('schedule_booking_comparison')
            ->where('is_rollup', 0)
            ->whereYear('summary_month', $month->year)
            ->groupBy('buyer_label')
            ->selectRaw(
                "buyer_label,
                 SUM(CASE WHEN measure = 'confirmed' THEN qty ELSE 0 END) AS confirmed,
                 SUM(CASE WHEN measure = 'pre_booked' THEN qty ELSE 0 END) AS pre_booked,
                 SUM(CASE WHEN measure = 'balance' THEN qty ELSE 0 END) AS balance"
            )
            ->get();

        $names = $rows->mapWithKeys(fn (object $row) => [$row->buyer_label => $this->buyersNamedIn($row->buyer_label)]);

        $promise = $rows
            ->filter(fn (object $row) => (float) $row->pre_booked > 0)
            ->map(function (object $row) use ($rows, $names) {
                $covered = $names[$row->buyer_label];
                $confirmed = $rows
                    ->filter(fn (object $other) => array_diff($names[$other->buyer_label], $covered) === [])
                    ->sum(fn (object $other) => (float) $other->confirmed);

                return [
                    'buyer' => $row->buyer_label,
                    'confirmed' => $confirmed,
                    'pre_booked' => (float) $row->pre_booked,
                    'balance' => (float) $row->balance,
                    'filled_pct' => round($confirmed / (float) $row->pre_booked * 100, 1),
                ];
            })
            ->values();

        // Buyers who took orders without holding time first, gathered into one
        // line rather than left out, so the pieces still add up to the year.
        $spoken = $promise->flatMap(fn (array $row) => $names[$row['buyer']])->unique()->all();
        $unpromised = $rows
            ->filter(fn (object $row) => array_diff($names[$row->buyer_label], $spoken) !== [])
            ->sum(fn (object $row) => (float) $row->confirmed);

        $out = $promise->sortByDesc('pre_booked')->values()->take(12)->all();

        if ($unpromised > 0) {
            $out[] = [
                'buyer' => 'Buyers with no pre-booking',
                'confirmed' => $unpromised,
                'pre_booked' => 0.0,
                'balance' => 0.0,
                'filled_pct' => null,
            ];
        }

        return $out;
    }

    /**
     * The buyers a line of the comparison sheet is about.
     *
     * "MGF(PREMIUM BRNDS)" is MGF; "BNB/CELIO/GMS" is three buyers, and the same
     * three the sheet elsewhere writes as "BONOBO/CELIO/GMS".
     *
     * @return array<int, string>
     */
    private function buyersNamedIn(string $label): array
    {
        $text = strtoupper(trim($label));
        $text = preg_replace('/\([^)]*\)/', ' ', $text) ?? $text;
        $text = preg_replace('/\bALL BRANDS?\b|\bQTY\b/', ' ', $text) ?? $text;

        $parts = preg_split('#[/+]#', $text) ?: [];
        $names = [];

        foreach ($parts as $part) {
            $part = trim(preg_replace('/\s+/', ' ', $part) ?? '');
            $part = match ($part) {
                'BNB' => 'BONOBO',
                'JJ' => 'J&J',
                default => $part,
            };

            if ($part !== '') {
                $names[] = $part;
            }
        }

        sort($names);

        return array_values(array_unique($names));
    }

    // ------------------------------------------------------------ the shared pieces

    /**
     * Quantity and minutes booked per gauge group — orders and pre-bookings,
     * neither cancelled.
     */
    private function booked(CarbonImmutable $from, CarbonImmutable $to, bool $perMonth = false, string $by = 'group'): \Illuminate\Support\Collection
    {
        // The dashboard reads the same booking two ways: against capacity, which
        // is planned per gauge group, and in the month-by-month table, which the
        // client's own report writes out gauge by gauge.
        $column = $by === 'gauge' ? 'g.gauge_code' : 'gg.group_code';

        $orders = $this->ordersInMonths($from, $to)
            ->where('po.is_cancelled', 0)
            ->selectRaw("{$this->monthOf('po')} AS month, po.gauge_id, po.order_qty AS qty, COALESCE(po.total_minutes, 0) AS minutes");

        $bookings = $this->bookingsInMonths($from, $to)
            ->where('pb.status', '<>', 'Cancelled')
            ->selectRaw("DATE_FORMAT(pb.booking_month, '%Y-%m') AS month, pb.gauge_id, pb.booking_qty AS qty, COALESCE(pb.total_minutes, 0) AS minutes");

        $query = DB::query()
            ->fromSub($orders->unionAll($bookings), 'x')
            ->join('gauges as g', 'g.gauge_id', '=', 'x.gauge_id')
            ->join('gauge_groups as gg', 'gg.group_id', '=', 'g.gauge_group_id')
            ->selectRaw("{$column} AS code, SUM(x.qty) AS qty, SUM(x.minutes) AS minutes")
            ->groupBy($column);

        if ($perMonth) {
            $query->addSelect('x.month')->groupBy('x.month');
        }

        return $query->get();
    }

    private function ordersInMonths(CarbonImmutable $from, CarbonImmutable $to): Builder
    {
        return $this->scoped(DB::table('purchase_orders as po'), 'po')
            ->whereNull('po.deleted_at')
            ->whereRaw("{$this->monthOf('po')} BETWEEN ? AND ?", [$from->format('Y-m'), $to->format('Y-m')]);
    }

    private function bookingsInMonths(CarbonImmutable $from, CarbonImmutable $to): Builder
    {
        return $this->scoped(DB::table('pre_bookings as pb'), 'pb')
            ->whereBetween('pb.booking_month', [$from->startOfMonth()->toDateString(), $to->endOfMonth()->toDateString()]);
    }

    private function monthOf(string $alias): string
    {
        return "DATE_FORMAT(COALESCE({$alias}.schedule_month, {$alias}.order_date), '%Y-%m')";
    }

    private function scoped(Builder $query, string $alias): Builder
    {
        return $this->companyId === null ? $query : $query->where("{$alias}.company_id", $this->companyId);
    }

    /** @return array<int, string> */
    private function availableMonths(): array
    {
        $orders = $this->scoped(DB::table('purchase_orders as po'), 'po')
            ->whereNull('po.deleted_at')
            ->selectRaw("DISTINCT {$this->monthOf('po')} AS month");
        $capacity = $this->scoped(DB::table('machine_capacities as mc'), 'mc')
            ->selectRaw("DISTINCT DATE_FORMAT(mc.capacity_month, '%Y-%m') AS month");

        return DB::query()
            ->fromSub($orders->union($capacity), 'm')
            ->whereNotNull('month')
            ->orderBy('month')
            ->pluck('month')
            ->all();
    }

    /** @param  array<int, string>  $months */
    private function chooseMonth(?string $asked, array $months, CarbonImmutable $today): string
    {
        if ($asked !== null && preg_match('/^\d{4}-\d{2}$/', $asked)) {
            return $asked;
        }

        $current = $today->format('Y-m');

        if ($months === [] || in_array($current, $months, true)) {
            return $current;
        }

        // The latest month with anything in it that is not in the future.
        $past = array_filter($months, fn ($m) => $m <= $current);

        return $past !== [] ? max($past) : min($months);
    }
}
