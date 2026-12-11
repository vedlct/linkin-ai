<?php

namespace App\Services\MasterSchedule;

use App\Exceptions\DomainRuleException;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * The master schedule, written into the system.
 *
 * One workbook row is one order — or, where the planners are holding machine
 * time for orders not yet received, one pre-booking. Around them: the buyers
 * and brands the rows name, the styles, the factories' machines and the monthly
 * capacity those machines give, and the shipped value per month.
 *
 * Running it again with a newer workbook updates what the older one brought in
 * rather than adding it twice. Each row is known by its month, buyer cell, style
 * cell, gauge and how many identical rows precede it on the sheet — not by its
 * row number, which moves every time a planner inserts a line. An order that
 * has left the schedule is set aside (soft-deleted), not destroyed.
 *
 * Everything happens in one transaction. A dry run does all of it, reports, and
 * rolls back, so what an import would do can be read before it is done.
 */
final class MasterScheduleImporter
{
    private const GROUPS = ['3GG', 'MULTI', '9GG', '12GG'];

    /** @var array<string, int> */
    private array $companies = [];

    /** @var array<string, array{unit_id: int, company_id: int}> */
    private array $units = [];

    /** @var array<string, int> */
    private array $gauges = [];

    /** @var array<string, string> gauge code => group code */
    private array $gaugeGroups = [];

    /** @var array<string, array{id: int, gauge_id: int, name: string}> */
    private array $groups = [];

    /** @var array<string, int> */
    private array $statuses = [];

    /** @var array<int, int> status id => sequence */
    private array $statusOrder = [];

    private int $knitting = 0;

    /** @var array<string, int> */
    private array $buyers = [];

    /** @var array<string, bool> */
    private array $buyersNamed = [];

    /** @var array<string, int> */
    private array $brands = [];

    /** @var array<string, int> */
    private array $styles = [];

    /** @var array<string, ?int> style key => the company it is assigned to, or null for shared */
    private array $styleCompanies = [];

    /** @var array<int, array<string, bool>> */
    private array $poNumbers = [];

    /** @var array<string, int> */
    private array $counts = [];

    /** @var array<int, string> */
    private array $warnings = [];

    public function __construct(private readonly MasterScheduleReader $reader) {}

    /**
     * @return array<string, mixed>
     */
    /**
     * @param  array<int, string>|null  $onlyMonths  Month sheets to take, as 2026-01. Left out, the
     *                                               whole workbook is imported. Given, only those month
     *                                               sheets' orders, pre-bookings and footers come in, and
     *                                               nothing else in the system is touched — no other
     *                                               month's orders are set aside, and the machines, the
     *                                               export tables and the rest of the workbook are left
     *                                               exactly as they are.
     */
    public function import(string $path, bool $dryRun = false, ?int $userId = null, ?string $fileName = null, ?array $onlyMonths = null): array
    {
        $data = $this->reader->read($path);

        $partial = $onlyMonths !== null && $onlyMonths !== [];

        if ($partial) {
            $wanted = fn (?string $month) => $month !== null && in_array(substr($month, 0, 7), $onlyMonths, true);

            $data['months'] = array_values(array_filter($data['months'], fn ($m) => $wanted($m['month'])));
            $data['month_slots'] = array_values(array_filter($data['month_slots'], fn ($r) => $wanted($r['month'])));
            $data['month_gauge_stats'] = array_values(array_filter($data['month_gauge_stats'], fn ($r) => $wanted($r['month'])));

            if ($data['months'] === []) {
                throw new DomainRuleException('The workbook has no month sheet for '.implode(', ', $onlyMonths).'.');
            }
        }

        $this->warnings = $data['warnings'];
        $this->counts = array_fill_keys([
            'orders_created', 'orders_updated', 'orders_cancelled', 'orders_set_aside',
            'pre_bookings_created', 'pre_bookings_updated', 'pre_bookings_cancelled', 'pre_bookings_removed',
            'buyers_created', 'brands_created', 'styles_created', 'styles_shared',
            'machines', 'sample_machines', 'machines_retired', 'capacity_rows', 'export_months',
            'rows_without_costing', 'rows_minutes_disagree',
            'yarn_plan_rows', 'yarn_plan_orders_matched', 'advance_qty_rows', 'comparison_rows',
            'capacity_plan_rows', 'planning_notes', 'production_history_rows',
            'factory_shipment_rows', 'buyer_shipment_rows', 'month_slot_rows', 'month_gauge_stat_rows',
        ], 0);

        DB::beginTransaction();

        try {
            $this->loadReferences();

            // The tables the rest of the workbook goes into say which import
            // brought them, so the import is opened before they are written and
            // closed with its counts once everything is in.
            $importId = (int) DB::table('master_schedule_imports')->insertGetId([
                'file_name' => mb_substr($fileName ?? basename($path), 0, 255),
                'file_sha256' => hash_file('sha256', $path),
                'schedule_updated_at' => $data['updated_at'],
                'imported_by' => $userId,
            ]);

            [$ordersSeen, $bookingsSeen, $actual] = $this->importRows($data['months']);

            if ($partial) {
                // A few months in, not the whole book: what the other months
                // hold is not this import's to set aside, and the capacity,
                // export and summary sheets describe the whole year.
                $capacity = null;
                $this->importMonthFooters($data, $importId);
            } else {
                $this->setAsideWhatLeftTheSchedule($ordersSeen, $bookingsSeen);
                $capacity = $this->importMachines($data['capacity'], array_column($data['months'], 'month'), $data['capacity_summary']);
                $this->importExports($data['exports']);
                $this->importTheRest($data, $importId);
            }

            $report = [
                'dry_run' => $dryRun,
                'file' => $fileName ?? basename($path),
                'schedule_updated_at' => $data['updated_at'],
                'months' => array_column($data['months'], 'sheet'),
                'counts' => $this->counts,
                'reconciliation' => $this->reconcile($actual, $data['booking_summary']),
                'capacity' => $capacity,
                'warning_count' => count($this->warnings),
                'warnings' => $this->warnings,
            ];

            $report['import_id'] = $importId;
            $report['warning_count'] = count($this->warnings);
            $report['warnings'] = $this->warnings;
            $report['counts'] = $this->counts;

            DB::table('master_schedule_imports')->where('import_id', $importId)->update([
                'counts' => json_encode($this->counts),
                'reconciliation' => json_encode(['months' => $report['reconciliation'], 'capacity' => $capacity]),
                'warnings' => json_encode(array_slice($this->warnings, 0, 500)),
            ]);

            $dryRun ? DB::rollBack() : DB::commit();
        } catch (Throwable $e) {
            DB::rollBack();

            throw $e;
        }

        return $report;
    }

    // ------------------------------------------------------------ reference data

    private function loadReferences(): void
    {
        $this->companies = DB::table('companies')->pluck('company_id', 'company_code')->map(fn ($v) => (int) $v)->all();

        foreach (DB::table('production_units')->get() as $unit) {
            $this->units[$unit->unit_code] = ['unit_id' => (int) $unit->unit_id, 'company_id' => (int) $unit->company_id];
        }

        foreach (['BWSL', 'DISL', 'SRB'] as $code) {
            if (! isset($this->units[$code])) {
                throw new DomainRuleException(
                    "The production unit {$code} is not set up. Apply database migration 057 before importing the master schedule.",
                    'schedule_needs_migration',
                );
            }
        }

        $this->gauges = DB::table('gauges')->pluck('gauge_id', 'gauge_code')->map(fn ($v) => (int) $v)->all();
        $this->gaugeGroups = DB::table('gauges as g')
            ->join('gauge_groups as gg', 'gg.group_id', '=', 'g.gauge_group_id')
            ->pluck('gg.group_code', 'g.gauge_code')
            ->all();

        foreach (DB::table('gauge_groups')->get() as $group) {
            $this->groups[$group->group_code] = [
                'id' => (int) $group->group_id,
                'gauge_id' => (int) $group->representative_gauge_id,
                'name' => $group->group_name,
            ];
        }

        foreach (DB::table('po_statuses')->get() as $status) {
            $this->statuses[$status->status_code] = (int) $status->status_id;
            $this->statusOrder[(int) $status->status_id] = (int) $status->sequence_order;
        }

        $this->knitting = (int) DB::table('production_stages')->where('stage_code', 'Knitting')->value('prod_stage_id');
        $this->buyers = DB::table('buyers')->pluck('buyer_id', 'buyer_code')->map(fn ($v) => (int) $v)->all();

        foreach (DB::table('buyer_brands')->get() as $brand) {
            $this->brands[$brand->buyer_id.'|'.strtoupper($brand->brand_code)] = (int) $brand->brand_id;
        }

        foreach (DB::table('styles')->get(['style_id', 'style_no', 'company_id']) as $style) {
            $key = mb_strtoupper($style->style_no);
            $this->styles[$key] = (int) $style->style_id;
            $this->styleCompanies[$key] = $style->company_id === null ? null : (int) $style->company_id;
        }

        foreach (DB::table('purchase_orders')->get(['company_id', 'po_number']) as $po) {
            $this->poNumbers[(int) $po->company_id][mb_strtoupper($po->po_number)] = true;
        }
    }

    // ------------------------------------------------------------ orders and pre-bookings

    /**
     * @param  array<int, array{sheet: string, month: string, rows: array<int, array<string, mixed>>}>  $months
     * @return array{0: array<int, string>, 1: array<int, string>, 2: array<string, array<string, mixed>>}
     */
    private function importRows(array $months): array
    {
        $orders = DB::table('purchase_orders')->whereNotNull('schedule_key')
            ->get(['po_id', 'schedule_key', 'company_id', 'is_cancelled', 'status_id'])
            ->keyBy('schedule_key');
        $bookings = DB::table('pre_bookings')->whereNotNull('schedule_key')
            ->get(['booking_id', 'schedule_key', 'status'])
            ->keyBy('schedule_key');

        $ordersSeen = [];
        $bookingsSeen = [];
        $actual = [];

        foreach ($months as $sheet) {
            $month = $sheet['month'];
            $occurrences = [];
            $actual[$month] = ['qty' => 0.0, 'minutes' => 0.0, 'sheet_minutes' => 0.0, 'groups' => []];

            foreach ($sheet['rows'] as $row) {
                $label = BuyerLabel::parse($row['label']);
                $gaugeCode = $this->gaugeCode($row['gauge']);
                $groupCode = $gaugeCode !== null ? ($this->gaugeGroups[$gaugeCode] ?? null) : null;

                if ($gaugeCode === null && $row['qty'] > 0) {
                    $this->warnings[] = "{$sheet['sheet']} row {$row['row']}: gauge \"{$row['gauge']}\" is not one the system knows, so the order has no gauge.";
                }

                $identity = implode('|', [$month, $this->normal($row['label']), $this->normal($row['style']), $row['gauge']]);
                $occurrences[$identity] = ($occurrences[$identity] ?? 0) + 1;
                $key = sha1($identity.'|'.$occurrences[$identity]);

                $minutes = $row['qty'] * ($row['costing_minutes'] ?? 0);
                $actual[$month]['qty'] += $row['qty'];
                $actual[$month]['minutes'] += $minutes;
                $actual[$month]['sheet_minutes'] += $row['sheet_minutes'] ?? 0;
                $actual[$month]['groups'][$groupCode ?? 'none']['qty'] = ($actual[$month]['groups'][$groupCode ?? 'none']['qty'] ?? 0) + $row['qty'];
                $actual[$month]['groups'][$groupCode ?? 'none']['minutes'] = ($actual[$month]['groups'][$groupCode ?? 'none']['minutes'] ?? 0) + $minutes;

                if ($row['qty'] > 0 && $row['costing_minutes'] === null) {
                    $this->counts['rows_without_costing']++;
                    $this->warnings[] = "{$sheet['sheet']} row {$row['row']}: {$row['qty']} pcs with no costing minutes, so it books no machine time.";
                }

                // The TTL MIN cell is a formula, and on a few rows it points at
                // the wrong row. The system books quantity × costing minutes; the
                // workbook's summary adds up the cell, so its monthly total is off
                // by exactly these differences.
                if ($row['costing_minutes'] !== null && $row['sheet_minutes'] !== null && abs($minutes - $row['sheet_minutes']) > 1) {
                    $this->counts['rows_minutes_disagree']++;
                    $this->warnings[] = sprintf(
                        '%s row %d: TTL MIN says %s, but %s pcs × %s min is %s. The summary sheet counts %s.',
                        $sheet['sheet'], $row['row'], number_format($row['sheet_minutes']), number_format($row['qty']),
                        rtrim(rtrim(number_format($row['costing_minutes'], 2), '0'), '.'), number_format($minutes), number_format($row['sheet_minutes']),
                    );
                }

                // The DSIL column marks Dynamic's orders until July; after that
                // only "RUNNING DS" in the production status says so.
                $company = $row['dsil'] || str_contains(strtoupper($row['status']), 'RUNNING DS') ? 'DISL' : 'BWSL';

                $common = [
                    'company' => $company,
                    'month' => $month,
                    'key' => $key,
                    'ref' => mb_substr("{$sheet['sheet']} row {$row['row']}", 0, 120),
                    'buyer_id' => $this->buyer($label),
                    'gauge_id' => $gaugeCode !== null ? $this->gauges[$gaugeCode] : null,
                ];
                $common['brand_id'] = $this->brand($common['buyer_id'], $label->brand);

                $isBooking = $label->isPreBooking
                    || $row['grey']
                    || preg_match('/^\d+(\s*-\s*\d+)?\s*STYLES?\b|PRE[\s-]*BOOK/i', $row['style']);

                if ($isBooking) {
                    $this->saveBooking($row, $label, $common, $bookings->get($key));
                    $bookingsSeen[] = $key;
                } else {
                    $this->saveOrder($row, $label, $common, $orders->get($key));
                    $ordersSeen[] = $key;
                }
            }
        }

        return [$ordersSeen, $bookingsSeen, $actual];
    }

    /**
     * @param  array<string, mixed>  $row
     * @param  array<string, mixed>  $common
     */
    private function saveOrder(array $row, BuyerLabel $label, array $common, ?object $existing): void
    {
        $companyId = $this->companies[$common['company']];
        $yarn = $this->yarn($row, $common['month']);
        $inspection = $row['inspection_date'];

        $values = [
            'company_id' => $companyId,
            'buyer_id' => $common['buyer_id'],
            'brand_id' => $common['brand_id'],
            'merchandiser_name' => $this->cut($label->merchandiser, 80),
            'style_id' => $this->style($row, $common, $companyId),
            'production_unit_id' => $this->units[$common['company']]['unit_id'],
            'gauge_id' => $common['gauge_id'],
            'order_type' => 'BULK',
            'order_qty' => $row['qty'],
            'confirmed_qty' => $row['qty'],
            'currency_code' => 'USD',
            'costing_minutes' => $row['costing_minutes'],
            // The month sheet an order sits on is the month it was confirmed
            // for — the reports that count orders by month read this column.
            'order_date' => $common['month'],
            // The ship date is not on the schedule; the proposed inspection is
            // the nearest thing to it, when it falls inside the order's month or
            // later. An earlier one stays in inspection_date only.
            'delivery_date' => $inspection !== null && $inspection >= $common['month'] ? $inspection : null,
            'inspection_date' => $inspection,
            'schedule_month' => $common['month'],
            'yarn_eta' => $yarn['eta'],
            'yarn_in_house' => $yarn['in_house'],
            'yarn_local_status' => $yarn['local'],
            'yarn_import_status' => $yarn['import'],
            'linking_yarn_status' => $this->cut($row['linking_yarn'], 150),
            'trims_eta' => $this->cut($row['trims'], 150),
            'attachment_note' => $this->cut($row['attachment'], 150),
            'elastic_note' => $this->cut($row['elastic'], 150),
            'projected_local_start' => $row['projected_local'],
            'projected_import_start' => $row['projected_import'],
            'lead_time_local_days' => $this->days($row['lead_time_local']),
            'lead_time_import_days' => $this->days($row['lead_time_import']),
            'certificate' => $this->cut($row['certificate'], 60),
            'yarn_local_month' => $this->cut($row['yarn_local_month'], 12),
            'yarn_import_month' => $this->cut($row['yarn_import_month'], 12),
            'item_name_code' => $this->cut($row['details'], 100),
            'pp_status' => $this->cut($row['approval'], 60),
            'production_status_note' => $this->cut($row['status'], 60),
            'remarks' => $this->cut($row['remarks'], 1000),
            'source_ref' => $common['ref'],
            'schedule_key' => $common['key'],
            'is_cancelled' => $row['cancelled'] ? 1 : 0,
            'cancel_reason' => $row['cancelled'] ? 'Marked red (cancelled) on the master schedule' : null,
            'deleted_at' => null,
            'updated_at' => now(),
        ];

        $sheetStatus = $this->statuses[$this->statusCode($row['status'])];
        $this->counts['orders_cancelled'] += $row['cancelled'] ? 1 : 0;

        if ($existing === null) {
            $values['po_number'] = $this->poNumber($companyId, $row['style'], $common['month'], $row['row']);
            $values['status_id'] = $sheetStatus;
            $values['created_at'] = now();

            DB::table('purchase_orders')->insert($values);
            $this->counts['orders_created']++;

            return;
        }

        if ((int) $existing->company_id !== $companyId) {
            // Moving to the other company: the number must be free there too.
            $number = DB::table('purchase_orders')->where('po_id', $existing->po_id)->value('po_number');

            if (isset($this->poNumbers[$companyId][mb_strtoupper($number)])) {
                $values['po_number'] = $this->poNumber($companyId, $row['style'], $common['month'], $row['row']);
            }
        }

        // The workflow may have moved an order on since the last import; the
        // schedule only ever moves it further forward. A cancelled order keeps
        // its status until it is restored — the database refuses otherwise.
        $moveForward = ($this->statusOrder[$sheetStatus] ?? 0) > ($this->statusOrder[(int) $existing->status_id] ?? 0);

        if ($existing->is_cancelled && ! $row['cancelled']) {
            DB::table('purchase_orders')->where('po_id', $existing->po_id)->update(['is_cancelled' => 0, 'cancel_reason' => null]);
        }

        if ($moveForward && ! ($existing->is_cancelled && $row['cancelled'])) {
            $values['status_id'] = $sheetStatus;
        }

        DB::table('purchase_orders')->where('po_id', $existing->po_id)->update($values);
        $this->counts['orders_updated']++;
    }

    /**
     * @param  array<string, mixed>  $row
     * @param  array<string, mixed>  $common
     */
    private function saveBooking(array $row, BuyerLabel $label, array $common, ?object $existing): void
    {
        $values = [
            'company_id' => $this->companies[$common['company']],
            'buyer_id' => $common['buyer_id'],
            'brand_id' => $common['brand_id'],
            'merchandiser_name' => $this->cut($label->merchandiser, 80),
            'gauge_id' => $common['gauge_id'],
            'booking_month' => $common['month'],
            'booking_qty' => $row['qty'],
            'costing_minutes' => $row['costing_minutes'],
            'inspection_date' => $row['inspection_date'],
            'remarks' => $this->cut($row['remarks'], 500),
            'merchandiser_note' => $this->cut($row['style'], 255),
            'source_ref' => $common['ref'],
            'schedule_key' => $common['key'],
            'updated_at' => now(),
        ];

        $this->counts['pre_bookings_cancelled'] += $row['cancelled'] ? 1 : 0;

        if ($existing === null) {
            DB::table('pre_bookings')->insert($values + [
                'booking_no' => 'PB-'.date('ym', strtotime($common['month'])).'-'.strtoupper(substr($common['key'], 0, 6)),
                'confirmed_qty' => 0,
                'status' => $row['cancelled'] ? 'Cancelled' : 'Pending',
                'created_at' => now(),
            ]);
            $this->counts['pre_bookings_created']++;

            return;
        }

        // A booking the merchandisers have since confirmed against orders keeps
        // that status; the schedule can still cancel it.
        if ($row['cancelled']) {
            $values['status'] = 'Cancelled';
        } elseif (in_array($existing->status, ['Pending', 'Cancelled'], true)) {
            $values['status'] = 'Pending';
        }

        DB::table('pre_bookings')->where('booking_id', $existing->booking_id)->update($values);
        $this->counts['pre_bookings_updated']++;
    }

    /**
     * @param  array<int, string>  $ordersSeen
     * @param  array<int, string>  $bookingsSeen
     */
    private function setAsideWhatLeftTheSchedule(array $ordersSeen, array $bookingsSeen): void
    {
        $orders = DB::table('purchase_orders')->whereNotNull('schedule_key')->whereNull('deleted_at');

        if ($ordersSeen !== []) {
            $orders->whereNotIn('schedule_key', $ordersSeen);
        }

        $this->counts['orders_set_aside'] = $orders->update(['deleted_at' => now()]);

        $bookings = DB::table('pre_bookings as pb')
            ->whereNotNull('pb.schedule_key')
            ->whereNotExists(fn ($q) => $q->from('capacity_allocations as ca')->whereColumn('ca.booking_id', 'pb.booking_id'));

        if ($bookingsSeen !== []) {
            $bookings->whereNotIn('pb.schedule_key', $bookingsSeen);
        }

        $this->counts['pre_bookings_removed'] = $bookings->delete();
    }

    // ------------------------------------------------------------ machines and capacity

    /**
     * @param  array<string, mixed>|null  $capacity
     * @param  array<int, string>  $months
     * @param  array<string, float>  $stated
     * @return array<string, mixed>
     */
    private function importMachines(?array $capacity, array $months, array $stated): array
    {
        if ($capacity === null) {
            return [];
        }

        $prefix = ['BWSL' => 'BW', 'SRB' => 'SB', 'DISL' => 'DS'];
        $short = ['3GG' => '3G', 'MULTI' => 'MUL', '9GG' => '9G', '12GG' => '12G'];
        $shifts = max(1, $capacity['shifts']);
        $minutesPerShift = intdiv($capacity['minutes_per_day'], $shifts);
        $note = 'Master schedule CAPACITY sheet'.($capacity['updated_at'] ? ", updated {$capacity['updated_at']}" : '');

        $machines = [];
        $capacityRows = [];
        $monthlyMinutes = array_fill_keys(self::GROUPS, 0);

        foreach ($capacity['factories'] as $factory => $groups) {
            $name = strtoupper($factory);
            $unitCode = match (true) {
                str_contains($name, 'SURABARI') => 'SRB',
                str_contains($name, 'DYNAMIC') => 'DISL',
                str_contains($name, 'BEST WOOL') => 'BWSL',
                default => null,
            };

            if ($unitCode === null) {
                $this->warnings[] = "CAPACITY: the factory \"{$factory}\" is not one of Best Wool, Surabari or Dynamic, so its machines were not imported.";

                continue;
            }

            ['unit_id' => $unitId, 'company_id' => $companyId] = $this->units[$unitCode];

            foreach ($groups as $groupCode => $count) {
                $group = $this->groups[$groupCode];
                $total = $count['production'] + $count['sample'];

                // The brand table counts installed machines per brand; the
                // factory table splits them into sample and production. Brands
                // are handed out in the brand table's order.
                $brands = [];

                foreach ($capacity['brands'] as $brand) {
                    if ($brand['group'] === $groupCode) {
                        array_push($brands, ...array_fill(0, max(0, $brand['counts'][$factory] ?? 0), $brand['brand']));
                    }
                }

                if ($brands !== [] && count($brands) !== $total) {
                    $this->warnings[] = "CAPACITY: {$factory} {$group['name']} has {$total} machines in the factory table and ".count($brands).' in the brand table.';
                }

                for ($i = 1; $i <= $total; $i++) {
                    $brand = $brands[$i - 1] ?? null;
                    $machines[] = [
                        'company_id' => $companyId,
                        'unit_id' => $unitId,
                        'machine_code' => sprintf('%s-%s-%04d', $prefix[$unitCode], $short[$groupCode], $i),
                        'machine_name' => trim(($brand ?? '').' '.$group['name']),
                        'gauge_id' => $group['gauge_id'],
                        'prod_stage_id' => $this->knitting,
                        'brand' => $brand,
                        'status' => 'Running',
                        'purpose' => $i <= $count['sample'] ? 'Sample' : 'Production',
                        'daily_minutes' => min(1440, $capacity['minutes_per_day']),
                        'efficiency_pct' => $capacity['efficiency_pct'],
                        'is_active' => 1,
                        'remarks' => $note,
                    ];
                }

                $this->counts['sample_machines'] += $count['sample'];
                $this->counts['machines_retired'] += DB::table('machines')
                    ->where('company_id', $companyId)
                    ->where('machine_code', 'like', "{$prefix[$unitCode]}-{$short[$groupCode]}-%")
                    ->where('machine_code', '>', sprintf('%s-%s-%04d', $prefix[$unitCode], $short[$groupCode], $total))
                    ->where('status', '<>', 'Retired')
                    ->update(['status' => 'Retired', 'is_active' => 0]);

                if ($count['production'] === 0) {
                    continue;
                }

                $total = $count['production'] * $capacity['working_days'] * $shifts * $minutesPerShift;
                $monthlyMinutes[$groupCode] += (int) floor($total * $capacity['efficiency_pct'] / 100);

                foreach ($months as $month) {
                    $capacityRows[] = [
                        'company_id' => $companyId,
                        'unit_id' => $unitId,
                        'gauge_id' => $group['gauge_id'],
                        'prod_stage_id' => $this->knitting,
                        'capacity_month' => $month,
                        'machine_count' => $count['production'],
                        'working_days' => $capacity['working_days'],
                        'shifts_per_day' => $shifts,
                        'minutes_per_shift' => $minutesPerShift,
                        'efficiency_pct' => $capacity['efficiency_pct'],
                        'total_minutes' => $total,
                        'remarks' => $note,
                    ];
                }
            }
        }

        foreach (array_chunk($machines, 500) as $chunk) {
            DB::table('machines')->upsert($chunk, ['company_id', 'machine_code'], [
                'unit_id', 'machine_name', 'gauge_id', 'prod_stage_id', 'brand', 'purpose',
                'daily_minutes', 'efficiency_pct', 'is_active', 'remarks',
                // A machine someone has marked for maintenance stays marked; one
                // this import retired and the sheet now counts again comes back.
                'status' => DB::raw("IF(status = 'Retired', 'Running', status)"),
            ]);
        }

        foreach (array_chunk($capacityRows, 500) as $chunk) {
            DB::table('machine_capacities')->upsert($chunk, ['company_id', 'unit_id', 'gauge_id', 'prod_stage_id', 'capacity_month'], [
                'machine_count', 'working_days', 'shifts_per_day', 'minutes_per_shift', 'efficiency_pct', 'total_minutes', 'remarks',
            ]);
        }

        $this->counts['machines'] = count($machines);
        $this->counts['capacity_rows'] = count($capacityRows);

        $check = [];

        foreach (self::GROUPS as $code) {
            $check[] = [
                'group' => $code,
                'monthly_minutes' => $monthlyMinutes[$code],
                'stated_minutes' => $stated[$code] ?? null,
                'gap' => isset($stated[$code]) ? $monthlyMinutes[$code] - $stated[$code] : null,
            ];
        }

        return $check;
    }

    // ------------------------------------------------------------ export summary

    /** @param  array<int, array<string, mixed>>  $rows */
    private function importExports(array $rows): void
    {
        $records = array_map(fn ($row) => [
            'company_id' => $row['company'] !== null ? $this->companies[$row['company']] : null,
            'summary_month' => $row['month'],
            'order_qty' => $row['order_qty'],
            'shipped_qty' => $row['shipped_qty'],
            'excess_qty' => $row['excess_qty'],
            'shipped_value' => $row['shipped_value'],
            'currency_code' => 'USD',
            'source_ref' => 'Master schedule export summary',
        ], $rows);

        if ($records !== []) {
            DB::table('export_month_summaries')->upsert($records, ['company_key', 'summary_month'], [
                'order_qty', 'shipped_qty', 'excess_qty', 'shipped_value', 'source_ref',
            ]);
        }

        $this->counts['export_months'] = count($records);
    }

    // ------------------------------------------------------------ the rest of the workbook

    /**
     * Everything the month sheets and the capacity sheet are not: the yarn plan,
     * the booking comparison, the planning calculation, last year's output, the
     * shipment tables and the footers each month sheet closes with.
     *
     * The workbook is the record for all of it, so each table is written whole.
     * A row the planners delete leaves the system with it, and nothing is left
     * behind from a workbook two revisions old.
     *
     * @param  array<string, mixed>  $data
     */
    private function importTheRest(array $data, int $importId): void
    {
        $this->importYarnPlans($data['yarn_plans'], $importId);
        $this->replace('schedule_advance_qty', array_map(fn ($row) => [
            'import_id' => $importId,
            'source_sheet' => $this->cut($row['sheet'], 60),
            'source_row' => $row['row'],
            'block_label' => $row['block'],
            'band_label' => $row['band'],
            'column_label' => $row['column'],
            'qty' => $row['qty'],
        ], $data['advance_qty']), 'advance_qty_rows');

        $this->replace('schedule_booking_comparison', array_map(fn ($row) => [
            'import_id' => $importId,
            'buyer_label' => $row['buyer'],
            'buyer_id' => $this->knownBuyer($row['buyer']),
            'gauge_band' => $row['band'],
            'measure' => $row['measure'],
            'summary_month' => $row['month'],
            'qty' => $row['qty'],
            'is_rollup' => $row['rollup'] ? 1 : 0,
            'note' => $row['note'],
        ], $data['comparison']), 'comparison_rows');

        $this->replace('schedule_capacity_plan', array_map(fn ($row) => [
            'import_id' => $importId,
            'band_label' => $row['band'],
            'measure' => $row['measure'],
            'summary_month' => $row['month'],
            'value' => $row['value'],
        ], $data['capacity_plan']), 'capacity_plan_rows');

        $this->replace('schedule_planning_notes', array_map(fn ($row) => [
            'import_id' => $importId,
            'source_sheet' => $this->cut($row['sheet'], 60),
            'source_row' => $row['row'],
            'label' => $row['label'],
            'value' => $row['value'],
        ], $data['planning_notes']), 'planning_notes');

        $this->replace('schedule_production_history', array_map(fn ($row) => [
            'import_id' => $importId,
            'month_label' => $row['label'],
            'knitting_qty' => $row['knitting'],
            'linking_qty' => $row['linking'],
            'packing_qty' => $row['packing'],
            'remarks' => $this->cut($row['remarks'], 255),
        ], $data['production_history']), 'production_history_rows');

        $this->replace('export_factory_months', array_map(fn ($row) => [
            'import_id' => $importId,
            'factory_label' => mb_substr($row['name'], 0, 60),
            'unit_id' => $this->unitOf($row['name']),
            'summary_month' => $row['month'],
            'shipped_qty' => $row['qty'],
        ], $data['factory_shipments']), 'factory_shipment_rows');

        $this->replace('export_buyer_months', array_map(fn ($row) => [
            'import_id' => $importId,
            'buyer_label' => $row['name'],
            'buyer_id' => $this->knownBuyer($row['name']),
            'summary_month' => $row['month'],
            'shipped_qty' => $row['qty'],
        ], $data['buyer_shipments']), 'buyer_shipment_rows');

        $this->replace('schedule_month_slots', array_map(fn ($row) => [
            'import_id' => $importId,
            'schedule_month' => $row['month'],
            'source_sheet' => $this->cut($row['sheet'], 60),
            'slot_no' => $row['slot'],
            'slot_label' => $row['label'],
            'gauge_label' => $row['gauge'],
            'capacity_minutes' => $row['capacity_minutes'],
            'booked_minutes' => $row['booked_minutes'],
            'booked_qty' => $row['booked_qty'],
        ], $data['month_slots']), 'month_slot_rows');

        $this->replace('schedule_month_gauge_stats', array_map(fn ($row) => [
            'import_id' => $importId,
            'schedule_month' => $row['month'],
            'source_sheet' => $this->cut($row['sheet'], 60),
            'gauge_label' => $row['gauge'],
            'measure' => $row['measure'],
            'value' => $row['value'],
        ], $data['month_gauge_stats']), 'month_gauge_stat_rows');

        $this->checkComparison($data);
    }

    /**
     * The yarn sheets, row by row, each tied to the order it is about where one
     * can be found.
     *
     * @param  array<int, array<string, mixed>>  $rows
     */
    private function importYarnPlans(array $rows, int $importId): void
    {
        // An order is recognised by its buyer, its style and how many pieces
        // were ordered: the same style is often ordered twice in a year, and the
        // quantity is what tells those orders apart.
        $orders = [];

        foreach (DB::table('purchase_orders')->whereNull('deleted_at')->whereNotNull('schedule_key')->get(['po_id', 'buyer_id', 'style_id', 'order_qty']) as $order) {
            $orders[$order->buyer_id.'|'.$order->style_id.'|'.(int) $order->order_qty] ??= (int) $order->po_id;
            $orders[$order->buyer_id.'|'.$order->style_id] ??= (int) $order->po_id;
        }

        $records = [];

        foreach ($rows as $row) {
            $label = BuyerLabel::parse($row['label']);
            $buyerId = $this->buyer($label);
            $gaugeCode = $this->gaugeCode($row['gauge']);
            $styleId = $this->styles[mb_strtoupper(trim(preg_replace('/\s+/', ' ', $row['style']) ?? ''))] ?? null;
            $poId = $styleId === null ? null : (
                $orders[$buyerId.'|'.$styleId.'|'.(int) $row['qty']] ?? $orders[$buyerId.'|'.$styleId] ?? null
            );

            $this->counts['yarn_plan_orders_matched'] += $poId === null ? 0 : 1;

            $records[] = [
                'import_id' => $importId,
                'source_sheet' => $this->cut($row['sheet'], 60),
                'source_row' => $row['row'],
                'section_label' => $row['section'],
                'company_id' => $row['company'] !== null ? $this->companies[$row['company']] : null,
                'buyer_label' => $this->cut($row['label'], 120),
                'buyer_id' => $buyerId,
                'brand_id' => $this->brand($buyerId, $label->brand),
                'merchandiser_name' => $this->cut($label->merchandiser, 80),
                'style_no' => $this->cut($row['style'], 120),
                'style_id' => $styleId,
                'gauge_id' => $gaugeCode !== null ? $this->gauges[$gaugeCode] : null,
                'gauge_label' => $this->cut($row['gauge'], 20),
                'order_qty' => $row['qty'],
                'po_id' => $poId,
                'inspection_date' => $row['inspection']['date'],
                'inspection_note' => $this->cut($row['inspection']['text'], 255),
                'local_eta' => $row['local']['date'],
                'local_eta_note' => $this->cut($row['local']['text'], 255),
                'import_eta' => $row['import']['date'],
                'import_eta_note' => $this->cut($row['import']['text'], 255),
                'composition' => $this->cut($row['composition'], 255),
                'style_details' => $this->cut($row['details'], 255),
                'remarks' => $this->cut($row['remarks'], 500),
            ];
        }

        $this->replace('schedule_yarn_plans', $records, 'yarn_plan_rows');
    }

    /**
     * What the comparison sheet adds up to here, against what it says about
     * itself — a check on the reading, reported with the import.
     *
     * @param  array<string, mixed>  $data
     */
    private function checkComparison(array $data): void
    {
        $sums = [];

        foreach ($data['comparison'] as $row) {
            if (! $row['rollup']) {
                $sums[$row['measure']] = ($sums[$row['measure']] ?? 0) + $row['qty'];
            }
        }

        foreach ($data['comparison_totals'] as $measure => $stated) {
            $gap = round(($sums[$measure] ?? 0) - $stated);

            if (abs($gap) > 1) {
                $this->warnings[] = sprintf(
                    'COMPARISON: the %s rows add up to %s, and the sheet\'s own total says %s.',
                    str_replace('_', '-', $measure), number_format($sums[$measure] ?? 0), number_format($stated),
                );
            }
        }
    }

    /**
     * A table the workbook owns outright: emptied and written again.
     *
     * @param  array<int, array<string, mixed>>  $records
     */
    /**
     * The footers of the month sheets being imported, and only theirs.
     *
     * The whole-book import writes these tables whole. Taking in one month must
     * replace that month's slot and gauge blocks without clearing the others.
     *
     * @param  array<string, mixed>  $data
     */
    private function importMonthFooters(array $data, int $importId): void
    {
        $months = array_column($data['months'], 'month');

        DB::table('schedule_month_slots')->whereIn('schedule_month', $months)->delete();
        DB::table('schedule_month_gauge_stats')->whereIn('schedule_month', $months)->delete();

        $slots = array_map(fn ($row) => [
            'import_id' => $importId,
            'schedule_month' => $row['month'],
            'source_sheet' => $this->cut($row['sheet'], 60),
            'slot_no' => $row['slot'],
            'slot_label' => $row['label'],
            'gauge_label' => $row['gauge'],
            'capacity_minutes' => $row['capacity_minutes'],
            'booked_minutes' => $row['booked_minutes'],
            'booked_qty' => $row['booked_qty'],
        ], $data['month_slots']);

        $stats = array_map(fn ($row) => [
            'import_id' => $importId,
            'schedule_month' => $row['month'],
            'source_sheet' => $this->cut($row['sheet'], 60),
            'gauge_label' => $row['gauge'],
            'measure' => $row['measure'],
            'value' => $row['value'],
        ], $data['month_gauge_stats']);

        foreach (array_chunk($slots, 500) as $chunk) {
            DB::table('schedule_month_slots')->insert($chunk);
        }

        foreach (array_chunk($stats, 500) as $chunk) {
            DB::table('schedule_month_gauge_stats')->insert($chunk);
        }

        $this->counts['month_slot_rows'] = count($slots);
        $this->counts['month_gauge_stat_rows'] = count($stats);
    }

    private function replace(string $table, array $records, string $count): void
    {
        DB::table($table)->delete();

        foreach (array_chunk($records, 500) as $chunk) {
            DB::table($table)->insert($chunk);
        }

        $this->counts[$count] = count($records);
    }

    /**
     * A buyer already set up, found from how a summary sheet spells it — never
     * created from one.
     *
     * The summary sheets write the buyer the way the system's own buyer list
     * does, so that spelling is tried first. A name no buyer answers to stays a
     * name: it must not fall into the catch-all buyer, which would file five
     * buyers' shipments under one and put Bestseller's four and a half million
     * pieces against "Buyer not named on the schedule".
     */
    private function knownBuyer(string $label): ?int
    {
        $known = BuyerLabel::knownBuyers();
        $key = mb_strtoupper(trim($label));

        if (isset($known[$key])) {
            return $this->buyers[$known[$key][0]] ?? null;
        }

        $parsed = BuyerLabel::parse($label);

        return $parsed->buyerKey === 'UNNAMED' ? null : ($this->buyers[$parsed->buyerCode] ?? null);
    }

    /** "BEST WOOL-1", "DYNAMIC SWE:" => the production unit, where one answers to the name. */
    private function unitOf(string $factory): ?int
    {
        $name = strtoupper($factory);
        $code = match (true) {
            str_contains($name, 'SURABARI') => 'SRB',
            str_contains($name, 'DYNAMIC') => 'DISL',
            str_contains($name, 'BEST WOOL') => 'BWSL',
            default => null,
        };

        return $code === null ? null : $this->units[$code]['unit_id'];
    }

    // ------------------------------------------------------------ checking

    /**
     * What the import added up to, month by month, against the workbook's own
     * ORDER BOOKING SUMMARY.
     *
     * @param  array<string, array<string, mixed>>  $actual
     * @param  array<string, array<string, mixed>>  $stated
     * @return array<int, array<string, mixed>>
     */
    private function reconcile(array $actual, array $stated): array
    {
        $out = [];

        foreach ($actual as $month => $sum) {
            $expected = $stated[$month] ?? null;
            $groups = [];

            foreach (self::GROUPS as $code) {
                $groups[$code] = [
                    'qty' => round($sum['groups'][$code]['qty'] ?? 0),
                    'minutes' => round($sum['groups'][$code]['minutes'] ?? 0),
                    'stated_qty' => $expected['groups'][$code]['qty'] ?? null,
                    'stated_minutes' => $expected['groups'][$code]['minutes'] ?? null,
                ];
            }

            $out[] = [
                'month' => $month,
                'qty' => round($sum['qty']),
                'stated_qty' => $expected['qty'] ?? null,
                'qty_gap' => isset($expected['qty']) ? round($sum['qty'] - $expected['qty']) : null,
                'minutes' => round($sum['minutes']),
                'stated_minutes' => $expected['minutes'] ?? null,
                'minutes_gap' => isset($expected['minutes']) ? round($sum['minutes'] - $expected['minutes']) : null,
                'row_total_minutes' => round($sum['sheet_minutes']),
                'groups' => $groups,
            ];
        }

        return $out;
    }

    // ------------------------------------------------------------ pieces

    private function buyer(BuyerLabel $label): int
    {
        $code = $label->buyerCode;

        if (! isset($this->buyers[$code])) {
            $this->buyers[$code] = (int) DB::table('buyers')->insertGetId([
                'buyer_code' => $code,
                'buyer_name' => $label->buyerName,
                'default_currency' => 'USD',
                'status' => 'Active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $this->buyersNamed[$code] = true;
            $this->counts['buyers_created']++;
        }

        // A buyer set up before the schedule was imported takes the schedule's
        // name for it: "Bestseller", not "JACK & JONES (Bestseller)", now that
        // Only and Vero Moda orders are filed under it too.
        if (! isset($this->buyersNamed[$code])) {
            DB::table('buyers')->where('buyer_id', $this->buyers[$code])->update(['buyer_name' => $label->buyerName, 'status' => 'Active']);
            $this->buyersNamed[$code] = true;
        }

        return $this->buyers[$code];
    }

    private function brand(int $buyerId, ?string $brand): ?int
    {
        if ($brand === null || trim($brand) === '') {
            return null;
        }

        $code = substr(trim(preg_replace('/[^A-Z0-9]+/', '-', strtoupper($brand)) ?? '', '-'), 0, 40);
        $key = $buyerId.'|'.$code;

        if (! isset($this->brands[$key])) {
            $this->brands[$key] = (int) DB::table('buyer_brands')->insertGetId([
                'buyer_id' => $buyerId,
                'brand_code' => $code,
                'brand_name' => mb_substr($brand, 0, 80),
                'is_active' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $this->counts['brands_created']++;
        }

        return $this->brands[$key];
    }

    /**
     * @param  array<string, mixed>  $row
     * @param  array<string, mixed>  $common
     */
    private function style(array $row, array $common, int $companyId): ?int
    {
        $number = trim(preg_replace('/\s+/', ' ', $row['style']) ?? '');

        if ($number === '') {
            return null;
        }

        $number = mb_substr($number, 0, 60);
        $key = mb_strtoupper($number);

        if (! isset($this->styles[$key])) {
            $this->styles[$key] = (int) DB::table('styles')->insertGetId([
                'company_id' => $companyId,
                'style_no' => $number,
                'style_name' => mb_substr($row['details'] !== '' ? $row['details'] : $number, 0, 150),
                'buyer_id' => $common['buyer_id'],
                'gauge_id' => $common['gauge_id'],
                'quality' => $this->cut($row['composition'], 120),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $this->counts['styles_created']++;
            $this->styleCompanies[$key] = $companyId;

            return $this->styles[$key];
        }

        // The planners run both factories from one workbook, and seventy-odd
        // styles are ordered by each of them. A style assigned to one company is
        // invisible to the other, so the second factory to order it makes it
        // what the schema already has a word for: shared.
        if (($this->styleCompanies[$key] ?? $companyId) !== $companyId && $this->styleCompanies[$key] !== null) {
            DB::table('styles')->where('style_id', $this->styles[$key])->update(['company_id' => null, 'updated_at' => now()]);
            $this->styleCompanies[$key] = null;
            $this->counts['styles_shared']++;
        }

        return $this->styles[$key];
    }

    /**
     * The order number the planners know the order by — the STY/ART/ORD# cell —
     * made unique within the company. The same style is often ordered for more
     * than one month, so the month is added where it repeats.
     */
    private function poNumber(int $companyId, string $style, string $month, int $row): string
    {
        $monthCode = strtoupper(date('My', strtotime($month)));
        $base = trim(preg_replace('/\s+/', ' ', $style) ?? '');
        $base = mb_substr($base !== '' ? $base : "MS-{$monthCode}-R{$row}", 0, 40);

        $candidate = $base;

        for ($i = 1; isset($this->poNumbers[$companyId][mb_strtoupper($candidate)]); $i++) {
            $suffix = $i === 1 ? " {$monthCode}" : " {$monthCode}-{$i}";
            $candidate = rtrim(mb_substr($base, 0, 40 - mb_strlen($suffix))).$suffix;
        }

        $this->poNumbers[$companyId][mb_strtoupper($candidate)] = true;

        return $candidate;
    }

    private function gaugeCode(string $raw): ?string
    {
        $gauge = strtoupper(str_replace(' ', '', $raw));

        return match (true) {
            in_array($gauge, ['3', '3.5', '3GG', '3.5GG'], true) => '3GG',
            in_array($gauge, ['5', '5GG'], true) => '5GG',
            in_array($gauge, ['7', '7GG'], true) => '7GG',
            in_array($gauge, ['9', '9GG'], true) => '9GG',
            in_array($gauge, ['12', '12GG'], true) => '12GG',
            in_array($gauge, ['14', '14GG'], true) => '14GG',
            in_array($gauge, ['MUL', 'MULTI', '5+7', '7+5'], true) => 'MULTI',
            default => null,
        };
    }

    /** PROD STATUS, as the workflow's stages. */
    private function statusCode(string $status): string
    {
        // One reading of the words, shared with the sheet's live edits.
        return ScheduleOrderRules::statusCode($status);
    }

    /**
     * Where the yarn stands, from the local and imported yarn columns.
     *
     * In the building when every column that says anything says IN-HOUSE. An
     * order with an ETA — "ORDERED ETA 15TH SEP", or a date — waits for the
     * later of them.
     *
     * @param  array<string, mixed>  $row
     * @return array{in_house: int, eta: ?string, local: ?string, import: ?string}
     */
    private function yarn(array $row, string $month): array
    {
        $cells = [$row['yarn_local'], $row['yarn_import']];
        $inHouse = fn (array $c) => $c['text'] !== null
            && preg_match('/IN[\s-]*HOUSE/i', $c['text'])
            && ! preg_match('/\b(NOT|PARTIAL|BALANCE|PENDING)\b/i', $c['text']);
        $blank = fn (array $c) => $c['text'] === null || preg_match('/^(N\/?A|NO|NONE|NIL|-+)$/i', trim($c['text']));

        $arrived = ($inHouse($cells[0]) || $inHouse($cells[1]))
            && ($inHouse($cells[0]) || $blank($cells[0]))
            && ($inHouse($cells[1]) || $blank($cells[1]));

        $eta = null;

        foreach ($cells as $cell) {
            if ($inHouse($cell) || $blank($cell)) {
                continue;
            }

            $date = $cell['date'] ?? $this->looseDate((string) $cell['text'], $month);

            if ($date !== null && ($eta === null || $date > $eta)) {
                $eta = $date;
            }
        }

        return [
            'in_house' => $arrived ? 1 : 0,
            'eta' => $eta,
            'local' => $this->cut($cells[0]['text'], 120),
            'import' => $this->cut($cells[1]['text'], 120),
        ];
    }

    /** "ORDERED ETA 15TH SEP" on the August sheet => 2026-09-15. */
    private function looseDate(string $text, string $month): ?string
    {
        if (! preg_match('/(\d{1,2})\s*(?:ST|ND|RD|TH)?[\s.\-]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*(?:[\s\'’\-]*(\d{2,4}))?/i', $text, $m)) {
            return null;
        }

        $day = (int) $m[1];
        $monthNo = array_search(strtoupper($m[2]), ['', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], true);
        $sheetYear = (int) substr($month, 0, 4);
        $sheetMonth = (int) substr($month, 5, 2);

        if (! empty($m[3])) {
            $year = (int) $m[3] < 100 ? 2000 + (int) $m[3] : (int) $m[3];
        } else {
            // No year written: the one that puts the date nearest the sheet's month.
            $year = $sheetYear + ($monthNo - $sheetMonth > 6 ? -1 : ($sheetMonth - $monthNo > 6 ? 1 : 0));
        }

        return checkdate((int) $monthNo, $day, $year) ? sprintf('%04d-%02d-%02d', $year, $monthNo, $day) : null;
    }

    private function normal(string $text): string
    {
        return mb_strtoupper(trim(preg_replace('/\s+/', ' ', $text) ?? ''));
    }

    /** A lead time in days, where the sheet states a sensible one. */
    private function days(?float $value): ?int
    {
        return $value === null || $value <= 0 || $value > 400 ? null : (int) round($value);
    }

    private function cut(?string $text, int $length): ?string
    {
        $text = $text !== null ? trim($text) : null;

        return $text === null || $text === '' ? null : mb_substr($text, 0, $length);
    }
}
