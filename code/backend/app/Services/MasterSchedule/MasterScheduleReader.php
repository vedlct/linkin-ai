<?php

namespace App\Services\MasterSchedule;

use App\Exceptions\DomainRuleException;
use App\Support\Xlsx\Sheet;
use App\Support\Xlsx\Workbook;

/**
 * The client's master schedule, read into plain arrays.
 *
 * Reading and writing are kept apart so a workbook can be checked — what it
 * holds, how its totals add up — without a database, and so a change to one
 * sheet's layout is fixed in one place.
 *
 * Every table is found by its headings, never by a fixed row or column. The
 * planners insert rows and columns as the year goes on: January 2027 has a
 * LINKING YRN STATUS column the other months do not, and moves every column
 * after it one to the right.
 */
final class MasterScheduleReader
{
    private const MONTHS = [
        'JAN' => 1, 'FEB' => 2, 'MAR' => 3, 'APR' => 4, 'MAY' => 5, 'JUN' => 6,
        'JUL' => 7, 'AUG' => 8, 'SEP' => 9, 'OCT' => 10, 'NOV' => 11, 'DEC' => 12,
    ];

    /** Headings on a month sheet, and the words each may be written as. */
    private const MONTH_COLUMNS = [
        'label' => ['BYR NAME', 'BUYER NAME'],
        'style' => ['STY/ART/ORD', 'STYLE/ART'],
        'gauge' => ['GG'],
        'qty' => ['ORDER QTY'],
        'inspection' => ['PRPSED INSP', 'PROPOSED INSP'],
        'yarn_local' => ['TEN.YRN IN-HOUSE DT LOC', 'YRN IN-HOUSE DT LOC'],
        'yarn_import' => ['TEN YRN IN-HOUSE DT IMP', 'YRN IN-HOUSE DT IMP'],
        'linking_yarn' => ['LINKING YRN STATUS'],
        'trims' => ['TEN. TRMS', 'TRMS(SWING'],
        'attachment' => ['ATTACHMENT'],
        'elastic' => ['NYL-SPAN'],
        'projected_local' => ['PROJECTED LOC YRN'],
        'projected_import' => ['PROJECTED IMP YRN'],
        'lead_time_local' => ['LT FOR LOC YRN'],
        'lead_time_import' => ['LT FOR IMP YRN'],
        'certificate' => ['CRTFCTE', 'CERTIFICATE'],
        'yarn_local_month' => ['LOC'],
        'yarn_import_month' => ['IMP'],
        'approval' => ['PROD APPROVAL'],
        'status' => ['PROD STATUS'],
        'composition' => ['YARN COMPOSITION'],
        'details' => ['STYLE DETAILS'],
        'remarks' => ['REMARKS'],
        'costing' => ['SMPL/COSTING MIN', 'COSTING MIN'],
        'sheet_minutes' => ['TTL MIN', 'TOTAL MIN'],
        'dsil' => ['DSIL ORD'],
    ];

    private const REQUIRED = ['label', 'style', 'gauge', 'qty'];

    /** @var array<int, string> */
    private array $warnings = [];

    /**
     * @return array{
     *   updated_at: ?string,
     *   months: array<int, array{sheet: string, month: string, rows: array<int, array<string, mixed>>}>,
     *   capacity: ?array<string, mixed>,
     *   exports: array<int, array<string, mixed>>,
     *   booking_summary: array<string, array<string, mixed>>,
     *   capacity_summary: array<string, float>,
     *   yarn_plans: array<int, array<string, mixed>>,
     *   advance_qty: array<int, array<string, mixed>>,
     *   comparison: array<int, array<string, mixed>>,
     *   comparison_totals: array<string, float>,
     *   capacity_plan: array<int, array<string, mixed>>,
     *   planning_notes: array<int, array<string, mixed>>,
     *   production_history: array<int, array<string, mixed>>,
     *   factory_shipments: array<int, array<string, mixed>>,
     *   buyer_shipments: array<int, array<string, mixed>>,
     *   month_slots: array<int, array<string, mixed>>,
     *   month_gauge_stats: array<int, array<string, mixed>>,
     *   warnings: array<int, string>,
     * }
     */
    public function read(string $path): array
    {
        $this->warnings = [];
        $book = Workbook::open($path);

        try {
            $months = [];
            $updatedAt = null;

            foreach ($book->sheetNames() as $name) {
                $month = $this->monthOfSheet($name);

                if ($month === null) {
                    continue;
                }

                $sheet = $book->sheet($name);
                $updatedAt ??= $sheet->date(3, 1);
                $rows = $this->monthRows($sheet, $month);

                if ($rows !== null) {
                    $months[] = ['sheet' => $name, 'month' => $month, 'rows' => $rows];
                }
            }

            if ($months === []) {
                throw new DomainRuleException(
                    'No month sheets were found. The master schedule names each month\'s sheet like "AUGUST 2026".',
                    'schedule_has_no_months',
                );
            }

            usort($months, fn ($a, $b) => strcmp($a['month'], $b['month']));

            $summaryName = $this->findSheet($book, '/^ORDER BOOKING SUMMARY/');
            $exportName = $this->findSheet($book, '/PROD SUMM[AE]RY OF 20\d\d/');
            $capacityName = $this->findSheet($book, '/^CAPACITY$/');
            $comparisonName = $this->findSheet($book, '/^COMPARISON/');
            $planName = $this->findSheet($book, '/EXCESS QTY BASED CAPACITY/');
            $historyName = $this->findSheet($book, '/PROD OF 20\d\d/');

            // The year the workbook is about: the one its summary sheet is
            // named for, or the first month it carries.
            preg_match('/(20\d\d)/', (string) ($summaryName ?? $exportName ?? ''), $m);
            $year = (int) ($m[1] ?? substr($months[0]['month'], 0, 4));

            $plan = $planName ? $this->capacityPlan($book->sheet($planName), $year) : ['rows' => [], 'notes' => []];
            $shipments = $exportName ? $this->shipmentBlocks($book->sheet($exportName), $year) : ['factories' => [], 'buyers' => []];
            $yarn = $this->yarnSheets($book);
            $comparison = $comparisonName
                ? $this->comparison($book->sheet($comparisonName), $year)
                : $this->missing('COMPARISON', ['rows' => [], 'totals' => []]);
            $footers = $this->monthFooters($book, $months);

            return [
                'yarn_plans' => $yarn['plans'],
                'advance_qty' => $yarn['advance'],
                'comparison' => $comparison['rows'],
                'comparison_totals' => $comparison['totals'],
                'capacity_plan' => $plan['rows'],
                'planning_notes' => $plan['notes'],
                'production_history' => $historyName ? $this->productionHistory($book->sheet($historyName)) : $this->missing("last year's production", []),
                'factory_shipments' => $shipments['factories'],
                'buyer_shipments' => $shipments['buyers'],
                'month_slots' => $footers['slots'],
                'month_gauge_stats' => $footers['stats'],
                'updated_at' => $updatedAt,
                'months' => $months,
                'capacity' => $capacityName ? $this->capacity($book->sheet($capacityName)) : $this->missing('CAPACITY'),
                'exports' => $exportName ? $this->exports($book->sheet($exportName)) : $this->missing('PROD SUMMERY', []),
                'booking_summary' => $summaryName ? $this->bookingSummary($book->sheet($summaryName)) : $this->missing('ORDER BOOKING SUMMARY', []),
                'capacity_summary' => $summaryName ? $this->capacitySummary($book->sheet($summaryName)) : [],
                'warnings' => $this->warnings,
            ];
        } finally {
            $book->close();
        }
    }

    // ------------------------------------------------------------ month sheets

    /** "AUGUST 2026" => "2026-08-01"; anything else => null. */
    private function monthOfSheet(string $name): ?string
    {
        if (! preg_match('/^(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+(20\d\d)$/', strtoupper(trim($name)), $m)) {
            return null;
        }

        return sprintf('%04d-%02d-01', (int) $m[2], self::MONTHS[substr($m[1], 0, 3)]);
    }

    /** @return array<int, array<string, mixed>>|null */
    private function monthRows(Sheet $sheet, string $month): ?array
    {
        $columns = [];

        foreach (self::MONTH_COLUMNS as $key => $names) {
            // Headings sit on row 2. January 2027 carries one of them on row 3,
            // under a date someone typed over the heading cell.
            $columns[$key] = $sheet->findColumn(2, $names) ?? $sheet->findColumn(3, $names);
        }

        foreach (self::REQUIRED as $key) {
            if ($columns[$key] === null) {
                $this->warnings[] = "{$sheet->name()}: no \"".self::MONTH_COLUMNS[$key][0].'" heading, so the sheet was skipped.';

                return null;
            }
        }

        $text = fn (int $row, ?int $column) => $column === null ? '' : $sheet->text($row, $column);
        $rows = [];

        for ($row = 4; $row <= $sheet->maxRow(); $row++) {
            $label = $text($row, $columns['label']);

            // Below the orders, each sheet has its own capacity tables; they
            // start at the "1ST SLOT" heading.
            if (preg_match('/^(1ST SLOT|CAPACITY QTY)/i', $label)) {
                break;
            }

            // Blank rows, and the running totals typed into the name column.
            if ($label === '' || is_numeric(str_replace([',', ' '], '', $label))) {
                continue;
            }

            $rows[] = [
                'row' => $row,
                'label' => $label,
                'style' => $text($row, $columns['style']),
                'gauge' => strtoupper($text($row, $columns['gauge'])),
                'qty' => (float) ($sheet->number($row, $columns['qty']) ?? 0),
                'inspection_date' => $columns['inspection'] ? $sheet->date($row, $columns['inspection']) : null,
                'yarn_local' => $this->yarnCell($sheet, $row, $columns['yarn_local']),
                'yarn_import' => $this->yarnCell($sheet, $row, $columns['yarn_import']),
                'approval' => $text($row, $columns['approval']),
                'status' => $sheet->date($row, (int) $columns['status']) === null ? $text($row, $columns['status']) : '',
                'composition' => $text($row, $columns['composition']),
                'details' => $text($row, $columns['details']),
                'remarks' => $text($row, $columns['remarks']),
                'costing_minutes' => $columns['costing'] ? $sheet->number($row, $columns['costing']) : null,
                'sheet_minutes' => $columns['sheet_minutes'] ? $sheet->number($row, $columns['sheet_minutes']) : null,
                'linking_yarn' => $text($row, $columns['linking_yarn']),
                'trims' => $text($row, $columns['trims']),
                'attachment' => $text($row, $columns['attachment']),
                'elastic' => $text($row, $columns['elastic']),
                'projected_local' => $this->dateCell($sheet, $row, $columns['projected_local']),
                'projected_import' => $this->dateCell($sheet, $row, $columns['projected_import']),
                'lead_time_local' => $columns['lead_time_local'] ? $sheet->number($row, $columns['lead_time_local']) : null,
                'lead_time_import' => $columns['lead_time_import'] ? $sheet->number($row, $columns['lead_time_import']) : null,
                'certificate' => $text($row, $columns['certificate']),
                'yarn_local_month' => $text($row, $columns['yarn_local_month']),
                'yarn_import_month' => $text($row, $columns['yarn_import_month']),
                'dsil' => str_contains(strtoupper($text($row, $columns['dsil'])), 'DSIL'),
                'cancelled' => $this->isRed($sheet->fill($row, $columns['label'])) || $this->isRed($sheet->fill($row, $columns['style'])),
                'grey' => $this->isGrey($sheet->fill($row, $columns['label'])) || $this->isGrey($sheet->fill($row, $columns['style'])),
                'new_insert' => $this->isYellow($sheet->fill($row, $columns['label'])),
            ];
        }

        return $rows;
    }

    /** @return array{text: ?string, date: ?string} */
    private function yarnCell(Sheet $sheet, int $row, ?int $column): array
    {
        if ($column === null) {
            return ['text' => null, 'date' => null];
        }

        $date = $sheet->date($row, $column);
        $text = $sheet->text($row, $column);

        return ['text' => $text === '' ? null : $text, 'date' => $date];
    }

    // ------------------------------------------------------------ capacity

    /** @return array<string, mixed>|null */
    private function capacity(Sheet $sheet): ?array
    {
        $params = ['working_days' => null, 'shifts' => null, 'minutes_per_day' => null, 'efficiency' => null];
        $updated = null;
        $machineHeader = null;
        $brandHeader = null;

        for ($row = 1; $row <= min($sheet->maxRow(), 80); $row++) {
            $first = strtoupper($sheet->text($row, 1));

            if (str_starts_with($first, 'WORKING DAYS')) {
                $label = '';

                for ($c = 1; $c <= $sheet->maxColumn(); $c++) {
                    $number = $sheet->number($row, $c);

                    if ($number === null) {
                        $label = strtoupper($sheet->text($row, $c)) ?: $label;

                        continue;
                    }

                    match (true) {
                        str_contains($label, 'WORKING DAYS') => $params['working_days'] = $number,
                        str_contains($label, 'SHIFTS') => $params['shifts'] = $number,
                        str_contains($label, 'MINUTES') => $params['minutes_per_day'] = $number,
                        str_contains($label, 'EFFICIENCY') => $params['efficiency'] = $number <= 2 ? $number * 100 : $number,
                        default => null,
                    };
                }
            }

            for ($c = 1; $c <= $sheet->maxColumn(); $c++) {
                if (strtoupper($sheet->text($row, $c)) === 'UPDATED ON') {
                    for ($d = $c + 1; $d <= $sheet->maxColumn() && $updated === null; $d++) {
                        $updated = $sheet->date($row, $d);
                    }
                }
            }

            if ($first === 'FACTORY' && $machineHeader === null && strtoupper($sheet->text($row + 1, 2)) === 'PRODUCTION') {
                $machineHeader = $row;
            }

            if ($first === 'GAUGE TYPE' && $brandHeader === null) {
                $brandHeader = $row;
            }
        }

        if ($machineHeader === null || in_array(null, $params, true)) {
            $this->warnings[] = 'CAPACITY: the factory-wise machine table or the working days, shifts and minutes above it were not found; machines and capacity were not imported.';

            return null;
        }

        // Group headings on one row; Production and Sample under each.
        $groups = [];

        for ($c = 2; $c <= $sheet->maxColumn(); $c++) {
            $heading = $sheet->text($machineHeader, $c);
            $code = $this->groupCode($heading);

            if ($heading === '' || $code === null) {
                continue;
            }

            $production = $sample = null;

            for ($d = $c; $d <= min($c + 3, $sheet->maxColumn()); $d++) {
                $sub = strtoupper($sheet->text($machineHeader + 1, $d));
                $production ??= $sub === 'PRODUCTION' ? $d : null;
                $sample ??= $sub === 'SAMPLE' ? $d : null;
            }

            if ($production !== null && $sample !== null) {
                $groups[$code] = ['production' => $production, 'sample' => $sample];
            }
        }

        $factories = [];

        for ($row = $machineHeader + 2; $row <= $sheet->maxRow(); $row++) {
            $factory = $sheet->text($row, 1);

            if ($factory === '' || str_starts_with(strtoupper($factory), 'TOTAL')) {
                break;
            }

            foreach ($groups as $code => $cols) {
                $factories[$factory][$code] = [
                    'production' => (int) ($sheet->number($row, $cols['production']) ?? 0),
                    'sample' => (int) ($sheet->number($row, $cols['sample']) ?? 0),
                ];
            }
        }

        return [
            'updated_at' => $updated,
            'working_days' => (int) $params['working_days'],
            'shifts' => (int) $params['shifts'],
            'minutes_per_day' => (int) $params['minutes_per_day'],
            'efficiency_pct' => (float) $params['efficiency'],
            'factories' => $factories,
            'brands' => $brandHeader !== null ? $this->brands($sheet, $brandHeader, array_keys($factories)) : [],
        ];
    }

    /**
     * Installed machines by gauge, brand and factory.
     *
     * @param  array<int, string>  $factories
     * @return array<int, array{group: string, brand: string, counts: array<string, int>}>
     */
    private function brands(Sheet $sheet, int $header, array $factories): array
    {
        // The factory names sit on the row under "Gauge Type", above the counts.
        $factoryColumns = [];

        for ($c = 3; $c <= $sheet->maxColumn(); $c++) {
            $name = $sheet->text($header + 1, $c);

            if (in_array($name, $factories, true) && ! isset($factoryColumns[$name])) {
                $factoryColumns[$name] = $c;
            }
        }

        $brands = [];
        $group = null;

        for ($row = $header + 2; $row <= $sheet->maxRow(); $row++) {
            $first = $sheet->text($row, 1);

            if (str_starts_with(strtoupper($first), 'KNITTING OVERALL') || ($first === '' && $sheet->text($row, 2) === '')) {
                break;
            }

            $group = $this->groupCode($first) ?? $group;
            $brand = $sheet->text($row, 2);

            if ($group === null || $brand === '') {
                continue;
            }

            $counts = [];

            foreach ($factoryColumns as $factory => $column) {
                $counts[$factory] = (int) ($sheet->number($row, $column) ?? 0);
            }

            $brands[] = ['group' => $group, 'brand' => $brand, 'counts' => $counts];
        }

        return $brands;
    }

    /** "14/12G" => 12GG, "7/5G" => MULTI, "3.5 GG" => 3GG, "9G" => 9GG. */
    private function groupCode(string $heading): ?string
    {
        $h = strtoupper($heading);

        return match (true) {
            (bool) preg_match('/\b3(\.5)?\s*G/', $h) => '3GG',
            (bool) preg_match('/\b(12|14)\b|\b(12|14)\s*\/|\/\s*(12|14)/', $h) => '12GG',
            (bool) preg_match('/\b9\s*G/', $h) => '9GG',
            (bool) preg_match('/\b[57]\s*\/|\/\s*[57]\s*G|MULTI/', $h) => 'MULTI',
            default => null,
        };
    }

    // ------------------------------------------------------------ export summary

    /** @return array<int, array<string, mixed>> */
    private function exports(Sheet $sheet): array
    {
        preg_match('/(20\d\d)/', $sheet->name(), $m);
        $year = (int) ($m[1] ?? date('Y'));
        $rows = [];

        for ($row = 1; $row <= $sheet->maxRow(); $row++) {
            $first = strtoupper($sheet->text($row, 1));

            // Both companies together.
            if (str_starts_with($first, 'EXPORT SUMMARY')) {
                $rows = array_merge($rows, $this->exportBlock($sheet, $row + 1, 1, null, $year, [
                    'order_qty' => ['ORDER QTY'],
                    'shipped_qty' => ['SHIPPED QTY'],
                    'excess_qty' => ['EXCESS QTY'],
                    'shipped_value' => ['SHIPPED VALUE'],
                ]));
            }

            // Each company, side by side.
            if (str_starts_with($first, 'YEAR OF TOTAL EXPORT')) {
                $starts = [];

                for ($c = 1; $c <= $sheet->maxColumn(); $c++) {
                    if (str_starts_with(strtoupper($sheet->text($row, $c)), 'YEAR OF TOTAL EXPORT')) {
                        $starts[] = $c;
                    }
                }

                foreach ($starts as $i => $start) {
                    $title = strtoupper($sheet->text($row, $start));
                    $company = match (true) {
                        str_contains($title, 'BEST WOOL') => 'BWSL',
                        str_contains($title, 'DYNAMIC') => 'DISL',
                        default => null,
                    };

                    if ($company === null) {
                        continue;
                    }

                    $rows = array_merge($rows, $this->exportBlock($sheet, $row + 1, $start, $company, $year, [
                        'order_qty' => ['ORDER QTY', 'TOTAL ORDER QTY'],
                        'excess_qty' => ['EXCESS QTY', 'TOTAL EXCESS QTY'],
                        'shipped_qty' => ['TOTAL QTY', 'TOTAL EXPORT QTY'],
                        'shipped_value' => ['TOTAL VALUE', 'TOTAL EXPORT VALUE'],
                    ], ($starts[$i + 1] ?? $sheet->maxColumn() + 1) - 1));
                }
            }
        }

        return $rows;
    }

    /**
     * @param  array<string, array<int, string>>  $headings
     * @return array<int, array<string, mixed>>
     */
    private function exportBlock(Sheet $sheet, int $header, int $from, ?string $company, int $year, array $headings, ?int $to = null): array
    {
        $columns = [];

        foreach ($headings as $key => $names) {
            $columns[$key] = $sheet->findColumn($header, $names, $from, $to);
        }

        if (in_array(null, $columns, true)) {
            $this->warnings[] = "{$sheet->name()}: an export summary on row {$header} is missing a heading, so it was skipped.";

            return [];
        }

        $monthColumn = $from;
        $rows = [];

        for ($row = $header + 1; $row <= $header + 14; $row++) {
            $label = strtoupper($sheet->text($row, $monthColumn));

            if (str_starts_with($label, 'TOTAL')) {
                break;
            }

            $month = self::MONTHS[substr($label, 0, 3)] ?? null;

            if ($month === null) {
                continue;
            }

            $values = array_map(fn ($column) => (float) ($sheet->number($row, $column) ?? 0), $columns);

            // Months not shipped yet are written as zeros or left blank.
            if (array_sum($values) == 0) {
                continue;
            }

            $rows[] = ['company' => $company, 'month' => sprintf('%04d-%02d-01', $year, $month)] + $values;
        }

        return $rows;
    }

    // ------------------------------------------------------------ booking summary

    /**
     * The workbook's own monthly totals, which an import is checked against.
     *
     * @return array<string, array{qty: ?float, minutes: ?float, groups: array<string, array{qty: ?float, minutes: ?float}>}>
     */
    private function bookingSummary(Sheet $sheet): array
    {
        preg_match('/(20\d\d)/', $sheet->name(), $m);
        $year = (int) ($m[1] ?? date('Y'));

        $header = null;

        for ($row = 1; $row <= $sheet->maxRow() && $header === null; $row++) {
            if (str_starts_with(preg_replace('/[^A-Z]/', '', strtoupper($sheet->text($row, 1))) ?? '', 'GGMINUTEQTY')) {
                $header = $row;
            }
        }

        if ($header === null) {
            $this->warnings[] = "{$sheet->name()}: the month and gauge table was not found, so the import could not be checked against it.";

            return [];
        }

        $monthColumns = [];

        for ($c = 2; $c <= $sheet->maxColumn(); $c++) {
            $month = self::MONTHS[substr(strtoupper($sheet->text($header, $c)), 0, 3)] ?? null;

            if ($month !== null) {
                $monthColumns[sprintf('%04d-%02d-01', $year, $month)] = $c;
            }
        }

        $summary = [];
        $group = null;

        for ($row = $header + 1; $row <= $header + 20; $row++) {
            $label = strtoupper($sheet->text($row, 1));
            $group = match (true) {
                str_starts_with($label, '3 GG') => '3GG',
                str_starts_with($label, 'MULTI') => 'MULTI',
                str_starts_with($label, '9 GG') => '9GG',
                str_starts_with($label, '12 GG') => '12GG',
                str_starts_with($label, 'TTL') => null,
                default => $group,
            };

            foreach ($monthColumns as $month => $column) {
                $value = $sheet->number($row, $column);
                $summary[$month] ??= ['qty' => null, 'minutes' => null, 'groups' => []];

                if (str_starts_with($label, 'TTL QTY')) {
                    $summary[$month]['qty'] = $value;
                } elseif (str_starts_with($label, 'TTL MIN')) {
                    $summary[$month]['minutes'] = $value;
                } elseif ($group !== null && str_contains($label, 'QTY/MONTH')) {
                    $summary[$month]['groups'][$group]['qty'] = $value;
                } elseif ($group !== null && str_starts_with($label, 'MIN PER MONTH')) {
                    $summary[$month]['groups'][$group]['minutes'] = $value;
                }
            }
        }

        return $summary;
    }

    /**
     * Capacity minutes per month by gauge group, as the booking summary states
     * them — checked against what the capacity sheet works out to.
     *
     * @return array<string, float>
     */
    private function capacitySummary(Sheet $sheet): array
    {
        for ($row = 1; $row <= min($sheet->maxRow(), 40); $row++) {
            if (! str_starts_with(strtoupper($sheet->text($row, 2)), 'GG/MIN WISE CAPACITY')) {
                continue;
            }

            $capacity = [];

            for ($r = $row + 1; $r <= $row + 8; $r++) {
                $gauge = strtoupper($sheet->text($r, 1));
                $minutes = $sheet->number($r, 2);

                if ($gauge === 'G.T' || $gauge === 'GG') {
                    break;
                }

                $code = match ($gauge) {
                    '3' => '3GG', 'MUL' => 'MULTI', '9' => '9GG', '12' => '12GG', default => null,
                };

                if ($code !== null && $minutes !== null) {
                    $capacity[$code] = $minutes;
                }
            }

            return $capacity;
        }

        return [];
    }

    // ------------------------------------------------------------ yarn ETA sheets

    /**
     * The four yarn sheets: two date windows for the group, and April's
     * deliveries for each factory.
     *
     * They share eleven columns, and a sheet may repeat them — the March-June
     * sheet carries Dynamic's orders under a second heading row of its own — so
     * the headings are looked for on every row, not once.
     *
     * @return array{plans: array<int, array<string, mixed>>, advance: array<int, array<string, mixed>>}
     */
    private function yarnSheets(Workbook $book): array
    {
        $plans = [];
        $advance = [];

        foreach ($book->sheetNames() as $name) {
            if (! preg_match('/YARN (ETA|STATUS)/i', $name)) {
                continue;
            }

            $sheet = $book->sheet($name);
            $plans = array_merge($plans, $this->yarnPlanRows($sheet));
            $advance = array_merge($advance, $this->advanceBlocks($sheet));
        }

        if ($plans === []) {
            $this->warnings[] = 'The workbook has no yarn ETA sheets.';
        }

        return ['plans' => $plans, 'advance' => $advance];
    }

    /** @return array<int, array<string, mixed>> */
    private function yarnPlanRows(Sheet $sheet): array
    {
        $name = strtoupper($sheet->name());
        $company = match (true) {
            str_contains($name, 'BWSL') => 'BWSL',
            (bool) preg_match('/DS[IL]L|DYNAMIC/', $name) => 'DISL',
            default => null,
        };

        $columns = null;
        $section = null;
        $rows = [];

        for ($row = 1; $row <= $sheet->maxRow(); $row++) {
            $header = $this->yarnPlanHeader($sheet, $row);

            if ($header !== null) {
                $columns = $header;
                $section = null;

                continue;
            }

            if ($columns === null) {
                continue;
            }

            $label = $sheet->text($row, $columns['label']);

            if ($label === '') {
                // "YARN INHOUSE FEB-10TH MAR", and "DYNAMIC" where the sheet
                // turns to the other factory: the heading its rows belong to.
                $heading = $columns['sl'] !== null ? $sheet->text($row, $columns['sl']) : '';

                if ($heading !== '' && ! is_numeric(str_replace(',', '', $heading)) && $sheet->date($row, (int) $columns['sl']) === null) {
                    $section = mb_substr($heading, 0, 80);
                }

                continue;
            }

            $rows[] = [
                'sheet' => $sheet->name(),
                'row' => $row,
                'section' => $section,
                'company' => $company,
                'label' => $label,
                'style' => $columns['style'] !== null ? $sheet->text($row, $columns['style']) : '',
                'gauge' => strtoupper($columns['gauge'] !== null ? $sheet->text($row, $columns['gauge']) : ''),
                'qty' => (float) ($columns['qty'] !== null ? ($sheet->number($row, $columns['qty']) ?? 0) : 0),
                'inspection' => $this->dateOrWords($sheet, $row, $columns['inspection']),
                'local' => $this->dateOrWords($sheet, $row, $columns['local']),
                'import' => $this->dateOrWords($sheet, $row, $columns['import']),
                'composition' => $columns['composition'] !== null ? $sheet->text($row, $columns['composition']) : '',
                'details' => $columns['details'] !== null ? $sheet->text($row, $columns['details']) : '',
                'remarks' => $columns['remarks'] !== null ? $sheet->text($row, $columns['remarks']) : '',
            ];
        }

        return $rows;
    }

    /**
     * The yarn sheets' heading row, wherever it appears.
     *
     * @return array<string, ?int>|null
     */
    private function yarnPlanHeader(Sheet $sheet, int $row): ?array
    {
        $label = $sheet->findColumn($row, ['BUYER NAME', 'BYR NAME']);
        $qty = $sheet->findColumn($row, ['ORDER QNTY', 'ORDER QTY']);

        if ($label === null || $qty === null) {
            return null;
        }

        return [
            'sl' => $sheet->findColumn($row, ['SL']) ?? max(1, $label - 1),
            'label' => $label,
            'style' => $sheet->findColumn($row, ['STYLE NAME', 'STY']),
            'gauge' => $sheet->findColumn($row, ['GG']),
            'qty' => $qty,
            'inspection' => $sheet->findColumn($row, ['INSPECTION DATE', 'INSP']),
            'local' => $sheet->findColumn($row, ['LOCAL YARN ETA', 'LOC YARN ETA']),
            'import' => $sheet->findColumn($row, ['IMPORTED YARN ETA', 'IMP YARN ETA']),
            'composition' => $sheet->findColumn($row, ['YARN COMPOSITION']),
            'details' => $sheet->findColumn($row, ['STYLE DETAILS']),
            'remarks' => $sheet->findColumn($row, ['REMARKS']),
        ];
    }

    /**
     * The grids under the yarn sheets: how much garment quantity the yarn
     * arriving each month can carry, and the same split by merchandiser.
     *
     * Each grid opens with a "GG" heading row. The titles sit on the row above,
     * one per half of the row, so each column takes the nearest title to its left.
     *
     * @return array<int, array<string, mixed>>
     */
    private function advanceBlocks(Sheet $sheet): array
    {
        $rows = [];

        for ($header = 2; $header <= $sheet->maxRow(); $header++) {
            if (strtoupper(trim($sheet->text($header, 1))) !== 'GG') {
                continue;
            }

            $titles = [];
            $columns = [];
            $title = trim($sheet->text($header - 1, 1));

            for ($c = 2; $c <= $sheet->maxColumn(); $c++) {
                $above = trim($sheet->text($header - 1, $c));
                $title = $above !== '' ? $above : $title;
                $heading = trim($sheet->text($header, $c));

                if ($heading !== '') {
                    $columns[$c] = $heading;
                    $titles[$c] = $title !== '' ? $title : 'ADVANCE QTY';
                }
            }

            if ($columns === []) {
                continue;
            }

            for ($row = $header + 1; $row <= min($header + 14, $sheet->maxRow()); $row++) {
                if (strtoupper(trim($sheet->text($row, 1))) === 'GG' || $this->yarnPlanHeader($sheet, $row) !== null) {
                    break;
                }

                $band = trim($sheet->text($row, 1));

                foreach ($columns as $c => $heading) {
                    $value = $sheet->number($row, $c);

                    if ($value === null) {
                        continue;
                    }

                    $rows[] = [
                        'sheet' => $sheet->name(),
                        'row' => $row,
                        'block' => mb_substr($titles[$c], 0, 120),
                        // A row with no band of its own is the grid's total line.
                        'band' => mb_substr($band !== '' ? $band : 'TOTAL', 0, 60),
                        'column' => mb_substr($heading, 0, 120),
                        'qty' => $value,
                    ];
                }
            }
        }

        return $rows;
    }

    // ------------------------------------------------------------ comparison

    /**
     * Confirmed against initially pre-booked quantity, by buyer and gauge band.
     *
     * The buyer's name is written once, inside the first of its rows — "J&J CFMD
     * QTY" — and the rows under it carry the gauge band only, so both the buyer
     * and what is being measured are held from row to row.
     *
     * @return array<int, array<string, mixed>>
     */
    private function comparison(Sheet $sheet, int $year): array
    {
        $totals = [];
        $header = null;

        for ($row = 1; $row <= min($sheet->maxRow(), 20) && $header === null; $row++) {
            if ($sheet->findColumn($row, ['BYR/BRND NAME', 'BUYER/BRAND NAME', 'BUYER NAME']) !== null) {
                $header = $row;
            }
        }

        if ($header === null) {
            $this->warnings[] = "{$sheet->name()}: the buyer and gauge table was not found, so the booking comparison was not imported.";

            return ['rows' => [], 'totals' => []];
        }

        $nameColumn = (int) $sheet->findColumn($header, ['BYR/BRND NAME', 'BUYER/BRAND NAME', 'BUYER NAME']);
        $gaugeColumn = $sheet->findColumn($header, ['GG']);
        $totalColumn = $sheet->findColumn($header, ['TOTAL QTY', 'TOTAL']);
        $monthColumns = $this->monthColumns($sheet, $header, $year);

        if ($gaugeColumn === null || $monthColumns === []) {
            $this->warnings[] = "{$sheet->name()}: the gauge or month headings were not found, so the booking comparison was not imported.";

            return ['rows' => [], 'totals' => []];
        }

        $buyer = null;
        $measure = null;
        $rows = [];

        for ($row = $header + 1; $row <= $sheet->maxRow(); $row++) {
            // Under the buyers the sheet totals itself up; those totals are what
            // the import is checked against rather than stored.
            $summary = strtoupper(trim($sheet->text($row, 1)));
            $stated = $totalColumn !== null ? $sheet->number($row, $totalColumn) : null;

            if ($stated !== null && $summary !== '') {
                if (str_contains($summary, 'GRAND TOTAL CFMD')) {
                    $totals['confirmed'] = $stated;
                } elseif (preg_match('/^INITIAL .*PRE-?BOOKED/', $summary)) {
                    $totals['pre_booked'] = ($totals['pre_booked'] ?? 0) + $stated;
                } elseif (preg_match('/GR[AN]*D TTL QTY BAL/', $summary)) {
                    $totals['balance'] = $stated;
                }
            }

            $written = trim($sheet->text($row, $nameColumn));

            if ($written !== '') {
                if (preg_match('/^(.*?)\s*(CFMD QTY|INITIAL PRE-?BOOKED QTY|QTY BALANCE TO UTILI[SZ]E)\.?$/i', $written, $m)) {
                    $measure = match (true) {
                        (bool) preg_match('/CFMD/i', $m[2]) => 'confirmed',
                        (bool) preg_match('/PRE-?BOOKED/i', $m[2]) => 'pre_booked',
                        default => 'balance',
                    };

                    if (trim($m[1]) !== '') {
                        $buyer = trim($m[1]);
                    }
                } else {
                    $buyer = $written;
                    $measure = 'confirmed';
                }
            }

            $band = strtoupper(trim($sheet->text($row, $gaugeColumn)));

            if ($band === '' || $buyer === null || $measure === null) {
                continue;
            }

            $note = $totalColumn !== null ? trim($sheet->text($row, $totalColumn + 1)) : '';

            foreach ($monthColumns as $month => $column) {
                $value = $sheet->number($row, $column);

                if ($value === null) {
                    continue;
                }

                $rows[] = [
                    'buyer' => mb_substr($buyer, 0, 120),
                    'band' => mb_substr($band, 0, 20),
                    'measure' => $measure,
                    'month' => $month,
                    'qty' => $value,
                    'note' => $note === '' ? null : mb_substr($note, 0, 255),
                    // "MGF ALL BRAND", "BONOBO/CELIO/GMS": rows that add up the
                    // confirmed quantity of the buyers above them. Kept as the
                    // sheet has them and marked, so a total over the buyers does
                    // not count them twice. The same buyers are pre-booked as one
                    // group and stated once, so only a confirmed row rolls up.
                    'rollup' => $measure === 'confirmed' && preg_match('/ALL BRANDS?\b|\w+\/\w+\/\w+/i', $buyer) === 1,
                ];
            }
        }

        return ['rows' => $rows, 'totals' => $totals];
    }

    // ------------------------------------------------------------ planning calculation

    /**
     * The planning team's capacity working-out, and the sentences under it.
     *
     * @return array{rows: array<int, array<string, mixed>>, notes: array<int, array<string, mixed>>}
     */
    private function capacityPlan(Sheet $sheet, int $year): array
    {
        $header = null;

        for ($row = 1; $row <= min($sheet->maxRow(), 12) && $header === null; $row++) {
            if (count($this->monthColumns($sheet, $row, $year)) >= 6) {
                $header = $row;
            }
        }

        if ($header === null) {
            $this->warnings[] = "{$sheet->name()}: no row of month headings was found, so the planning calculation was not imported.";

            return ['rows' => [], 'notes' => []];
        }

        $monthColumns = $this->monthColumns($sheet, $header, $year);
        $totalColumn = $sheet->findColumn($header, ['TOTAL QTY', 'TOTAL']);
        $band = null;
        $rows = [];
        $notes = [];

        for ($row = $header + 1; $row <= $sheet->maxRow(); $row++) {
            $label = trim($sheet->text($row, 1));

            if ($label === '') {
                continue;
            }

            $measure = null;

            if (preg_match('/^(.*?)\s*CAPACITY(\s+IN\s+MINUTES)?$/i', $label, $m) && trim($m[1]) !== '') {
                $band = trim($m[1]);
                $measure = 'capacity minutes';
            } elseif (preg_match('/ADVANCE PRODUCTION MIN/i', $label)) {
                $measure = 'advance production minutes';
            } elseif (preg_match('/NEW QTY CAN TAKE/i', $label)) {
                $measure = 'new qty can take';
            }

            if ($measure === null || $band === null) {
                // Under the grid the sheet explains itself in sentences. They
                // are the reasoning behind the figures, so they are kept.
                $value = null;

                for ($c = 2; $c <= $sheet->maxColumn() && $value === null; $c++) {
                    $value = $sheet->number($row, $c);
                }

                $notes[] = [
                    'sheet' => $sheet->name(),
                    'row' => $row,
                    'label' => mb_substr($label, 0, 255),
                    'value' => $value === null ? null : $this->plain($value),
                ];

                continue;
            }

            $cells = $monthColumns;

            if ($totalColumn !== null) {
                $cells[''] = $totalColumn;
            }

            foreach ($cells as $month => $column) {
                $value = $sheet->number($row, $column);

                if ($value === null) {
                    continue;
                }

                $rows[] = [
                    'band' => mb_substr($band, 0, 60),
                    'measure' => $measure,
                    'month' => $month === '' ? null : $month,
                    'value' => $value,
                ];
            }
        }

        return ['rows' => $rows, 'notes' => $notes];
    }

    // ------------------------------------------------------------ last year's production

    /** @return array<int, array<string, mixed>> */
    private function productionHistory(Sheet $sheet): array
    {
        $header = null;

        for ($row = 1; $row <= min($sheet->maxRow(), 10) && $header === null; $row++) {
            if ($sheet->findColumn($row, ['MONTH']) !== null && $sheet->findColumn($row, ['KNITTING']) !== null) {
                $header = $row;
            }
        }

        if ($header === null) {
            return [];
        }

        $columns = [
            'month' => (int) $sheet->findColumn($header, ['MONTH']),
            'knitting' => $sheet->findColumn($header, ['KNITTING']),
            'linking' => $sheet->findColumn($header, ['LINKING']),
            'packing' => $sheet->findColumn($header, ['PACKING']),
            'remarks' => $sheet->findColumn($header, ['REMARKS']),
        ];

        $rows = [];

        for ($row = $header + 1; $row <= $sheet->maxRow(); $row++) {
            $label = trim($sheet->text($row, $columns['month']));

            if ($label === '') {
                continue;
            }

            $rows[] = [
                'label' => mb_substr($label, 0, 40),
                'knitting' => (float) ($columns['knitting'] ? ($sheet->number($row, $columns['knitting']) ?? 0) : 0),
                'linking' => (float) ($columns['linking'] ? ($sheet->number($row, $columns['linking']) ?? 0) : 0),
                'packing' => (float) ($columns['packing'] ? ($sheet->number($row, $columns['packing']) ?? 0) : 0),
                'remarks' => $columns['remarks'] ? ($sheet->text($row, $columns['remarks']) ?: null) : null,
            ];
        }

        return $rows;
    }

    // ------------------------------------------------------------ shipment blocks

    /**
     * Shipped pieces by factory and by buyer, from the two tables under the
     * export summary.
     *
     * @return array{factories: array<int, array<string, mixed>>, buyers: array<int, array<string, mixed>>}
     */
    private function shipmentBlocks(Sheet $sheet, int $year): array
    {
        $out = ['factories' => [], 'buyers' => []];

        for ($row = 1; $row <= $sheet->maxRow(); $row++) {
            if (! str_starts_with(strtoupper(trim($sheet->text($row, 1))), 'SL')) {
                continue;
            }

            $heading = strtoupper($sheet->text($row, 2));
            $kind = match (true) {
                str_contains($heading, 'FACTORY NAME') => 'factories',
                str_contains($heading, 'BUYER NAME') => 'buyers',
                default => null,
            };

            if ($kind === null) {
                continue;
            }

            $monthColumns = $this->monthColumns($sheet, $row, $year);

            for ($r = $row + 1; $r <= $sheet->maxRow(); $r++) {
                $name = trim($sheet->text($r, 2));

                if (str_contains(strtoupper(trim($sheet->text($r, 1))), 'TOTAL')) {
                    break;
                }

                if ($name === '') {
                    continue;
                }

                foreach ($monthColumns as $month => $column) {
                    $value = $sheet->number($r, $column);

                    if ($value === null) {
                        continue;
                    }

                    $out[$kind][] = ['name' => mb_substr($name, 0, 120), 'month' => $month, 'qty' => $value];
                }
            }
        }

        return $out;
    }

    // ------------------------------------------------------------ month sheet footers

    /**
     * What each month sheet closes with, under its orders: three delivery slots
     * with the minutes each holds, and the month's capacity and booking by gauge.
     *
     * @param  array<int, array{sheet: string, month: string, rows: array<int, array<string, mixed>>}>  $months
     * @return array{slots: array<int, array<string, mixed>>, stats: array<int, array<string, mixed>>}
     */
    private function monthFooters(Workbook $book, array $months): array
    {
        $slots = [];
        $stats = [];

        foreach ($months as $month) {
            $sheet = $book->sheet($month['sheet']);

            for ($row = 1; $row <= $sheet->maxRow(); $row++) {
                if (strtoupper(trim($sheet->text($row, 1))) !== 'GG') {
                    continue;
                }

                if ($sheet->findColumn($row, ['1ST SLOT']) !== null) {
                    $slots = array_merge($slots, $this->slotTable($sheet, $row, $month['month']));
                } elseif ($sheet->findColumn($row, ['CAPACITY QTY']) !== null) {
                    $stats = array_merge($stats, $this->gaugeStats($sheet, $row, $month['month']));
                }
            }
        }

        return ['slots' => $slots, 'stats' => $stats];
    }

    /** @return array<int, array<string, mixed>> */
    private function slotTable(Sheet $sheet, int $header, string $month): array
    {
        // Each slot writes three headings, in order: the minutes it holds, the
        // minutes booked into it, and the pieces behind them.
        $slots = [];
        $current = null;

        for ($c = 2; $c <= $sheet->maxColumn(); $c++) {
            $heading = strtoupper(trim($sheet->text($header, $c)));

            if ($heading === '') {
                continue;
            }

            if (preg_match('/^(\d)(ST|ND|RD|TH)\s+SLOT\s*-/', $heading, $m)) {
                $current = (int) $m[1];
                $slots[$current] = [
                    'label' => mb_substr(trim($sheet->text($header, $c)), 0, 80),
                    'capacity' => $c,
                    'minutes' => null,
                    'qty' => null,
                ];
            } elseif ($current !== null && str_contains($heading, 'GG WISE MIN')) {
                $slots[$current]['minutes'] = $c;
            } elseif ($current !== null && str_contains($heading, 'GG WISE QTY')) {
                $slots[$current]['qty'] = $c;
            }
        }

        $rows = [];

        for ($row = $header + 1; $row <= $sheet->maxRow(); $row++) {
            $gauge = strtoupper(trim($sheet->text($row, 1)));

            if ($gauge === '') {
                break;
            }

            foreach ($slots as $no => $slot) {
                $values = [
                    'capacity_minutes' => $sheet->number($row, $slot['capacity']),
                    'booked_minutes' => $slot['minutes'] ? $sheet->number($row, $slot['minutes']) : null,
                    'booked_qty' => $slot['qty'] ? $sheet->number($row, $slot['qty']) : null,
                ];

                if ($values === array_fill_keys(array_keys($values), null)) {
                    continue;
                }

                $rows[] = [
                    'month' => $month,
                    'sheet' => $sheet->name(),
                    'slot' => $no,
                    'label' => $slot['label'],
                    'gauge' => mb_substr($gauge, 0, 20),
                ] + $values;
            }

            if ($gauge === 'G.T') {
                break;
            }
        }

        return $rows;
    }

    /** @return array<int, array<string, mixed>> */
    private function gaugeStats(Sheet $sheet, int $header, string $month): array
    {
        $capacityQty = (int) $sheet->findColumn($header, ['CAPACITY QTY']);
        $right = $sheet->findColumn($header, ['GG'], $capacityQty + 1);

        // The left half counts what a gauge can make; the right half what this
        // month has booked against it, under a second GG column of its own.
        $measures = [['gauge' => 1, 'column' => $capacityQty, 'measure' => 'capacity qty']];

        foreach ([
            'qty' => ['QTY/GG'],
            'minutes' => ['MIN/GG'],
            'capacity minutes' => ['CAPACITY MIN', 'CAPACITY IN MIN'],
            'balance minutes' => ['BALANCE MIN'],
        ] as $measure => $names) {
            $column = $right !== null ? $sheet->findColumn($header, $names, $right + 1) : null;

            if ($column !== null) {
                $measures[] = ['gauge' => $right, 'column' => $column, 'measure' => $measure];
            }
        }

        $rows = [];

        for ($row = $header + 1; $row <= $sheet->maxRow(); $row++) {
            $seen = false;

            foreach ($measures as $measure) {
                $gauge = strtoupper(trim($sheet->text($row, $measure['gauge'])));
                $value = $sheet->number($row, $measure['column']);

                if ($gauge === '' || $value === null) {
                    continue;
                }

                $seen = true;
                $rows[] = [
                    'month' => $month,
                    'sheet' => $sheet->name(),
                    'gauge' => mb_substr($gauge, 0, 20),
                    'measure' => $measure['measure'],
                    'value' => $value,
                ];
            }

            if (! $seen && trim($sheet->text($row, 1)) === '' && ($right === null || trim($sheet->text($row, $right)) === '')) {
                break;
            }
        }

        return $rows;
    }

    // ------------------------------------------------------------ shared pieces

    /**
     * The columns of a heading row that name months, as "Y-m-01" => column.
     *
     * @return array<string, int>
     */
    private function monthColumns(Sheet $sheet, int $header, int $year): array
    {
        $columns = [];

        for ($c = 1; $c <= $sheet->maxColumn(); $c++) {
            $heading = strtoupper(trim($sheet->text($header, $c)));
            $month = self::MONTHS[substr($heading, 0, 3)] ?? null;

            // "JUL" and "July" name a month; "JAN-APRIL BOOKING QTY" does not.
            if ($month === null || mb_strlen($heading) > 12) {
                continue;
            }

            $columns[sprintf('%04d-%02d-01', $year, $month)] ??= $c;
        }

        return $columns;
    }

    /** A cell that holds a date, or null where it holds anything else. */
    private function dateCell(Sheet $sheet, int $row, ?int $column): ?string
    {
        return $column === null ? null : $sheet->date($row, $column);
    }

    /**
     * A cell the planners fill with a date when they know it and a sentence when
     * they do not — "ORDERED ETA 25TH APR", "IN-HOUSE; BALANCE YARN 758 KG".
     *
     * @return array{date: ?string, text: ?string}
     */
    private function dateOrWords(Sheet $sheet, int $row, ?int $column): array
    {
        if ($column === null) {
            return ['date' => null, 'text' => null];
        }

        $date = $sheet->date($row, $column);
        $text = trim($sheet->text($row, $column));

        return ['date' => $date, 'text' => $date !== null || $text === '' ? null : $text];
    }

    /** 4070 rather than 4070.0, for a figure that is going into a sentence. */
    private function plain(float $value): string
    {
        return rtrim(rtrim(number_format($value, 2, '.', ''), '0'), '.');
    }

    // ------------------------------------------------------------ pieces

    private function findSheet(Workbook $book, string $pattern): ?string
    {
        foreach ($book->sheetNames() as $name) {
            if (preg_match($pattern, strtoupper(trim($name)))) {
                return $name;
            }
        }

        return null;
    }

    private function missing(string $sheet, mixed $empty = null): mixed
    {
        $this->warnings[] = "The workbook has no {$sheet} sheet.";

        return $empty;
    }

    /** Red, the planners' mark for a cancelled order. */
    private function isRed(?string $fill): bool
    {
        [$r, $g, $b] = $this->rgb($fill) ?? [0, 0, 0];

        return $r >= 0xC0 && $g <= 0x60 && $b <= 0x60;
    }

    /** Grey, the mark for a pre-booking: white darkened, or a neutral grey. */
    private function isGrey(?string $fill): bool
    {
        if ($fill !== null && preg_match('/^theme:0:(-[\d.]+)$/', $fill, $m)) {
            return (float) $m[1] <= -0.05;
        }

        $rgb = $this->rgb($fill);

        return $rgb !== null && max($rgb) - min($rgb) <= 8 && max($rgb) <= 0xE8 && max($rgb) >= 0x60;
    }

    private function isYellow(?string $fill): bool
    {
        [$r, $g, $b] = $this->rgb($fill) ?? [0, 0, 0xFF];

        return $r >= 0xE0 && $g >= 0xE0 && $b <= 0x40;
    }

    /** @return array{0: int, 1: int, 2: int}|null */
    private function rgb(?string $fill): ?array
    {
        if ($fill === null || ! preg_match('/^rgb:(?:[0-9A-F]{2})?([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/', $fill, $m)) {
            return null;
        }

        return [hexdec($m[1]), hexdec($m[2]), hexdec($m[3])];
    }
}
