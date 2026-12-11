<?php

namespace App\Services\Production;

use App\Exceptions\DomainRuleException;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Pieces moving through the production flowchart.
 *
 * Everything shown — what is waiting at a box, what is in repair, what a
 * section has let through — is worked out from the entries each time. Nothing
 * is kept as a running total, so correcting a slip is deleting the entry and
 * every figure after it follows.
 *
 * THE ONE RULE
 *
 * A box can only take what the box before it let through. A quality decision
 * lets through only what it passed; what it rejected leaves the flow, and what
 * it sent for repair comes back to the same decision to be inspected again.
 * Recording more than is waiting is refused, and so is deleting an entry that
 * a later box has already used.
 */
class ProductionFlowService
{
    public const MARKER = 'From the production flow';

    /**
     * The floor's own calendar. The app clock runs in UTC, so from midnight
     * to 6 a.m. in Bangladesh UTC is still on yesterday — a day's work typed
     * just after midnight would be refused as a day that has not come.
     */
    public const FACTORY_TZ = 'Asia/Dhaka';

    public static function factoryToday(): string
    {
        return now(self::FACTORY_TZ)->toDateString();
    }

    // ------------------------------------------------------------- reading

    /** The order, its route and every box with its figures. */
    public function order(int $poId): array
    {
        $po = $this->po($poId);
        $route = $this->routes([$poId])[$poId];
        $setups = $this->setups([$poId])[$poId] ?? [];
        $ledger = self::compute($route, $setups, $this->sums([$poId])[$poId] ?? []);

        $entries = DB::table('prod_flow_entries as e')
            ->leftJoin('users as u', 'u.user_id', '=', 'e.recorded_by')
            ->where('e.po_id', $poId)
            ->orderByDesc('e.entry_date')
            ->orderByDesc('e.entry_id')
            ->limit(300)
            ->get(['e.entry_id', 'e.step_code', 'e.section_code', 'e.outcome', 'e.qty', 'e.entry_date', 'e.shift', 'e.remarks', 'u.full_name as recorded_by']);

        return [
            'order' => $this->meta([$poId])[$poId],
            'route' => $route,
            'route_flags' => ProductionFlow::ROUTE_FLAGS,
            'sections' => $this->shape($ledger, $this->externals($po)),
            'entries' => $entries->map(fn ($e) => [
                'id' => (int) $e->entry_id,
                'step' => $e->step_code,
                'step_label' => ProductionFlow::step($e->step_code)[1]['label'] ?? $e->step_code,
                'section' => $e->section_code,
                'outcome' => $e->outcome,
                'qty' => (int) $e->qty,
                'date' => $e->entry_date,
                'shift' => $e->shift,
                'remarks' => $e->remarks,
                'recorded_by' => $e->recorded_by,
            ])->values()->all(),
        ];
    }

    /**
     * Every order in the flow, section by section.
     *
     * @return array<string, mixed>
     */
    public function overview(): array
    {
        $ids = $this->ordersInFlow();
        [$routes, $setups, $sums, $meta] = [$this->routes($ids), $this->setups($ids), $this->sums($ids), $this->meta($ids)];

        $rows = [];
        foreach ($ids as $id) {
            if (! isset($meta[$id])) {
                continue;
            }
            $ledger = self::compute($routes[$id], $setups[$id] ?? [], $sums[$id] ?? []);
            $rows[] = $meta[$id] + [
                'route' => $routes[$id],
                'sections' => $ledger['sections'],
                'bulk_approved' => ($setups[$id]['plan.pp_meeting'] ?? null) !== null,
            ];
        }

        return [
            'sections' => array_map(fn ($s) => ['code' => $s['code'], 'phase' => $s['phase'], 'name' => $s['name'], 'short' => $s['short']], ProductionFlow::sections()),
            'orders' => $rows,
        ];
    }

    /**
     * One section's board: the orders that have work there and every box's
     * figures for each of them.
     */
    public function board(string $sectionCode): array
    {
        $section = ProductionFlow::section($sectionCode)
            ?? throw new DomainRuleException("There is no section called \"{$sectionCode}\".", 'unknown_section', 404);

        $ids = $this->ordersInFlow();
        [$routes, $setups, $sums, $meta] = [$this->routes($ids), $this->setups($ids), $this->sums($ids), $this->meta($ids)];

        $rows = [];
        foreach ($ids as $id) {
            if (! isset($meta[$id]) || ! ProductionFlow::onRoute($section, $routes[$id])) {
                continue;
            }
            $ledger = self::compute($routes[$id], $setups[$id] ?? [], $sums[$id] ?? []);
            $summary = $ledger['sections'][$sectionCode];

            $touched = $summary['started'] > 0 || ($summary['waiting'] ?? 0) > 0
                || collect($section['steps'])->contains(fn ($s) => $s['kind'] === 'setup' && isset($setups[$id][$s['code']]));

            // Knitting's door opens at the PP meeting: an approved order
            // belongs on the knitting board before its first piece is made.
            if ($sectionCode === 'knitting' && isset($setups[$id]['plan.pp_meeting'])) {
                $touched = true;
            }

            if ($sectionCode === 'planning') {
                $touched = $touched || collect($setups[$id] ?? [])->keys()->contains(fn ($k) => str_starts_with($k, 'plan.'));
            }

            if (! $touched) {
                continue;
            }

            $rows[] = $meta[$id] + [
                'route' => $routes[$id],
                'summary' => $summary,
                'bulk_approved' => isset($setups[$id]['plan.pp_meeting']),
                'active' => $summary['wip'] > 0 || ($summary['waiting'] ?? 0) > 0 || $summary['started'] === 0,
                'steps' => collect($section['steps'])
                    ->mapWithKeys(fn ($s) => [$s['code'] => $ledger['steps'][$s['code']]])
                    ->all(),
            ];
        }

        return [
            'section' => [
                'code' => $section['code'],
                'phase' => $section['phase'],
                'name' => $section['name'],
                'short' => $section['short'],
                'steps' => $section['steps'],
            ],
            'orders' => $rows,
        ];
    }

    /** Orders to start in the flow, by number. */
    public function searchOrders(string $text): array
    {
        $inFlow = array_flip($this->ordersInFlow());

        return PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_name', 'style:style_id,style_no,style_name'])
            ->where('po_number', 'like', '%'.$text.'%')
            ->orderByDesc('po_id')
            ->limit(20)
            ->get(['po_id', 'po_number', 'buyer_id', 'style_id', 'order_qty', 'confirmed_qty'])
            ->map(fn (PurchaseOrder $po) => [
                'po_id' => $po->po_id,
                'po_number' => $po->po_number,
                'buyer' => $po->buyer?->buyer_name,
                'style' => $po->style?->style_no ?: $po->style?->style_name,
                'order_qty' => (int) ((float) $po->order_qty ?: (float) $po->confirmed_qty),
                'in_flow' => isset($inFlow[$po->po_id]),
            ])->all();
    }

    /**
     * The Daily Production Report, as the factory writes it: per style, each
     * section's today, total and balance, grouped by gauge, with the month's
     * totals by section and gauge.
     */
    public function dailyReport(string $date): array
    {
        $day = Carbon::parse($date)->toDateString();
        $monthStart = Carbon::parse($day)->startOfMonth()->toDateString();
        $companyId = ActingContext::companyId();

        $steps = collect(ProductionFlow::REPORT_MEASURES)->pluck('step')->unique()->values()->all();

        $raw = DB::table('prod_flow_entries')
            ->where('company_id', $companyId)
            ->whereIn('step_code', $steps)
            ->where('entry_date', '<=', $day)
            ->groupBy('po_id', 'step_code', 'outcome')
            ->selectRaw('po_id, step_code, outcome,
                SUM(qty) AS total,
                SUM(CASE WHEN entry_date = ? THEN qty ELSE 0 END) AS today,
                SUM(CASE WHEN entry_date >= ? THEN qty ELSE 0 END) AS month,
                MAX(entry_date) AS last_date', [$day, $monthStart])
            ->get();

        $by = [];
        foreach ($raw as $r) {
            $by[(int) $r->po_id][$r->step_code][$r->outcome] = $r;
        }

        $meta = $this->meta(array_keys($by));
        $remarks = DB::table('prod_report_remarks')->where('company_id', $companyId)->whereIn('po_id', array_keys($by))->pluck('remark', 'po_id')->all();
        $rows = [];
        foreach ($by as $poId => $stepsOf) {
            if (! isset($meta[$poId])) {
                continue;
            }
            $m = [];
            $last = null;
            foreach (ProductionFlow::REPORT_MEASURES as $key => $measure) {
                $r = $stepsOf[$measure['step']][$measure['outcome']] ?? null;
                $m[$key] = [
                    'today' => (int) ($r->today ?? 0),
                    'total' => (int) ($r->total ?? 0),
                    'month' => (int) ($r->month ?? 0),
                ];
                if ($r && ($last === null || $r->last_date > $last)) {
                    $last = $r->last_date;
                }
            }

            // A style stays on the sheet while it is being worked this month,
            // or while washing has not yet delivered what knitting sent.
            $running = $last >= $monthStart || $m['wash']['total'] < $m['knit_rcvd']['total'];
            if (! $running) {
                continue;
            }

            $rows[] = $meta[$poId] + [
                'group' => ProductionFlow::reportGroup($meta[$poId]['gauge']),
                'remark' => $remarks[$poId] ?? null,
                'measures' => $m,
            ];
        }

        usort($rows, fn ($a, $b) => [$a['group'] === '8GG' ? 0 : 1, $a['buyer'] ?? '', $a['gauge_sort'], $a['po_number']] <=> [$b['group'] === '8GG' ? 0 : 1, $b['buyer'] ?? '', $b['gauge_sort'], $b['po_number']]);

        $extras = array_fill_keys(ProductionFlow::REPORT_EXTRAS, ['today' => 0, 'month' => 0]);
        DB::table('prod_daily_extras')
            ->where('company_id', $companyId)
            ->whereBetween('report_date', [$monthStart, $day])
            ->groupBy('item_code')
            ->selectRaw('item_code, SUM(CASE WHEN report_date = ? THEN qty ELSE 0 END) AS today, SUM(qty) AS month', [$day])
            ->get()
            ->each(function ($e) use (&$extras) {
                if (isset($extras[$e->item_code])) {
                    $extras[$e->item_code] = ['today' => (int) $e->today, 'month' => (int) $e->month];
                }
            });

        $company = DB::table('companies')->where('company_id', $companyId)->first(['company_code', 'company_name', 'legal_name', 'address']);

        return [
            'date' => $day,
            'company' => [
                'code' => $company?->company_code,
                'name' => $company?->legal_name ?: $company?->company_name,
                'address' => $company?->address,
            ],
            'extras' => $extras,
            'measures' => collect(ProductionFlow::REPORT_MEASURES)->map(fn ($m, $k) => ['key' => $k, 'label' => $m['label']])->values()->all(),
            'rows' => $rows,
        ];
    }

    // ------------------------------------------------------------- writing

    /**
     * Pieces recorded at a box.
     *
     * At a work box: qty. At a quality decision: pass (YES), repair (NO →
     * re-inspect), reject (not repairable) and repaired (back from repair).
     */
    public function record(int $poId, string $stepCode, array $input): array
    {
        $po = $this->po($poId);
        [$section, $step] = ProductionFlow::step($stepCode)
            ?? throw new DomainRuleException("There is no box called \"{$stepCode}\".", 'unknown_step', 404);

        if (! ProductionFlow::isQty($step) && $step['kind'] !== 'check') {
            throw new DomainRuleException('Nothing is counted at this box.', 'not_a_counting_box');
        }

        $date = Carbon::parse($input['date'] ?? self::factoryToday())->toDateString();
        if ($date > self::factoryToday()) {
            throw new DomainRuleException('Pieces cannot be recorded for a day that has not come yet.', 'future_date');
        }

        return DB::transaction(function () use ($po, $section, $step, $input, $date) {
            // One writer at a time per order, so two floors recording at once
            // cannot both take the same waiting pieces.
            DB::table('purchase_orders')->where('po_id', $po->po_id)->lockForUpdate()->value('po_id');

            $route = $this->routes([$po->po_id])[$po->po_id];
            $setups = $this->setups([$po->po_id])[$po->po_id] ?? [];
            $ledger = self::compute($route, $setups, $this->sums([$po->po_id])[$po->po_id] ?? []);
            $here = $ledger['steps'][$step['code']];

            if (! $here['on']) {
                throw new DomainRuleException("\"{$step['label']}\" is not on this order's route.", 'not_on_route');
            }

            $this->assertSetupsBefore($section, $step, $route, $setups);

            $rows = [];
            if ($step['kind'] === 'check') {
                $pass = (int) ($input['pass'] ?? 0);
                $repair = (int) ($input['repair'] ?? 0);
                $reject = (int) ($input['reject'] ?? 0);
                $repaired = (int) ($input['repaired'] ?? 0);

                if ($pass + $repair + $reject + $repaired <= 0) {
                    throw new DomainRuleException('Enter how many pieces were inspected.', 'nothing_entered');
                }
                if (($repair > 0 || $repaired > 0) && empty($step['repair'])) {
                    throw new DomainRuleException('This decision has no repair branch.', 'no_repair_branch');
                }
                if ($reject > 0 && empty($step['reject'])) {
                    throw new DomainRuleException('Nothing is rejected at this decision — pieces that fail go for repair and come back.', 'no_reject_branch');
                }
                if ($repaired > $here['in_repair']) {
                    throw new DomainRuleException("Only {$here['in_repair']} pieces are out for repair from this inspection.", 'more_than_in_repair');
                }
                if ($here['queue'] !== null && $pass + $repair + $reject > $here['queue'] + $repaired) {
                    $can = $here['queue'] + $repaired;
                    throw new DomainRuleException("Only {$can} pieces are waiting for this inspection.", 'more_than_waiting');
                }

                foreach (['repaired' => $repaired, 'pass' => $pass, 'repair' => $repair, 'reject' => $reject] as $outcome => $qty) {
                    if ($qty > 0) {
                        $rows[] = [$outcome, $qty];
                    }
                }
            } else {
                $qty = (int) ($input['qty'] ?? 0);
                if ($qty <= 0) {
                    throw new DomainRuleException('Enter how many pieces.', 'nothing_entered');
                }
                if ($here['waiting'] !== null && $qty > $here['waiting']) {
                    throw new DomainRuleException(
                        $here['waiting'] === 0
                            ? 'Nothing is waiting at this box yet — the box before it has not let any pieces through.'
                            : "Only {$here['waiting']} pieces are waiting at this box.",
                        'more_than_waiting'
                    );
                }
                $rows[] = ['done', $qty];
            }

            $ids = [];
            foreach ($rows as [$outcome, $qty]) {
                $ids[] = DB::table('prod_flow_entries')->insertGetId([
                    'company_id' => $po->company_id,
                    'po_id' => $po->po_id,
                    'section_code' => $section['code'],
                    'step_code' => $step['code'],
                    'outcome' => $outcome,
                    'qty' => $qty,
                    'entry_date' => $date,
                    'shift' => $input['shift'] ?? 'General',
                    'remarks' => $input['remarks'] ?? null,
                    'recorded_by' => ActingContext::userId(),
                    'created_at' => now(),
                ]);
            }

            $this->syncProgress($po, $date);

            return ['entry_ids' => $ids];
        });
    }

    /**
     * A day's work for one order, several boxes at once — the floor form.
     *
     * The lines are taken in chart order, each checked against what the
     * lines before it let through, and all of them are saved or none: a
     * refused line names its box and nothing from the form is kept.
     *
     * @param  array<int, array<string, mixed>>  $lines
     */
    public function recordMany(int $poId, array $lines, array $common): array
    {
        $order = [];
        foreach (ProductionFlow::sections() as $section) {
            foreach ($section['steps'] as $step) {
                $order[$step['code']] = count($order);
            }
        }

        $lines = array_values(array_filter($lines, function ($line) {
            return (int) ($line['qty'] ?? 0) + (int) ($line['pass'] ?? 0) + (int) ($line['repair'] ?? 0)
                + (int) ($line['reject'] ?? 0) + (int) ($line['repaired'] ?? 0) > 0;
        }));
        if ($lines === []) {
            throw new DomainRuleException('Type at least one number before saving.', 'nothing_entered');
        }
        usort($lines, fn ($a, $b) => ($order[$a['step']] ?? PHP_INT_MAX) <=> ($order[$b['step']] ?? PHP_INT_MAX));

        return DB::transaction(function () use ($poId, $lines, $common) {
            $ids = [];
            foreach ($lines as $line) {
                try {
                    $ids = [...$ids, ...$this->record($poId, $line['step'], $line + $common)['entry_ids']];
                } catch (DomainRuleException $e) {
                    $label = ProductionFlow::step($line['step'])[1]['label'] ?? $line['step'];
                    throw new DomainRuleException("{$label}: {$e->getMessage()} Nothing was saved.", $e->code_, $e->status, $e);
                }
            }

            return ['entry_ids' => $ids];
        });
    }

    /**
     * The boxes typed on the daily report for one day, and the REMARK'S
     * column. A box left at nothing is cleared.
     *
     * @param  array<string, int|null>  $items
     * @param  array<int|string, string|null>  $remarks  po_id => note
     */
    public function saveReportExtras(string $date, array $items, array $remarks): void
    {
        $day = Carbon::parse($date)->toDateString();
        if ($day > self::factoryToday()) {
            throw new DomainRuleException('The report cannot be filled for a day that has not come yet.', 'future_date');
        }
        $companyId = ActingContext::companyId();

        $unknown = array_diff(array_keys($items), ProductionFlow::REPORT_EXTRAS);
        if ($unknown !== []) {
            throw new DomainRuleException('There is no box called "'.reset($unknown).'" on the report.', 'unknown_item');
        }

        $poIds = array_map('intval', array_keys($remarks));
        if ($poIds !== []) {
            $mine = PurchaseOrder::query()->whereIn('po_id', $poIds)->pluck('po_id')->all();
            if (count($mine) !== count(array_unique($poIds))) {
                throw new DomainRuleException('One of those orders could not be found.', 'not_found', 404);
            }
        }

        DB::transaction(function () use ($companyId, $day, $items, $remarks) {
            foreach ($items as $code => $qty) {
                $qty = (int) ($qty ?? 0);
                $key = ['company_id' => $companyId, 'report_date' => $day, 'item_code' => $code];
                if ($qty <= 0) {
                    DB::table('prod_daily_extras')->where($key)->delete();
                } else {
                    DB::table('prod_daily_extras')->updateOrInsert($key, ['qty' => $qty, 'updated_by' => ActingContext::userId(), 'updated_at' => now()]);
                }
            }
            foreach ($remarks as $poId => $text) {
                $text = trim((string) $text);
                if ($text === '') {
                    DB::table('prod_report_remarks')->where('po_id', (int) $poId)->delete();
                } else {
                    DB::table('prod_report_remarks')->updateOrInsert(
                        ['po_id' => (int) $poId],
                        ['company_id' => $companyId, 'remark' => mb_substr($text, 0, 120), 'updated_by' => ActingContext::userId(), 'updated_at' => now()]
                    );
                }
            }
        });
    }

    /** Take back an entry — refused if a later box has already used it. */
    public function deleteEntry(int $entryId): void
    {
        $entry = DB::table('prod_flow_entries')
            ->where('company_id', ActingContext::companyId())
            ->where('entry_id', $entryId)
            ->first() ?? throw new DomainRuleException('That entry is not on the record.', 'not_found', 404);

        $po = $this->po((int) $entry->po_id);

        DB::transaction(function () use ($entry, $po) {
            DB::table('purchase_orders')->where('po_id', $po->po_id)->lockForUpdate()->value('po_id');
            DB::table('prod_flow_entries')->where('entry_id', $entry->entry_id)->delete();
            $this->assertConsistent($po->po_id, 'Later boxes have already taken these pieces. Remove those entries first.');
            $this->syncProgress($po, (string) $entry->entry_date);
        });
    }

    /** A once-per-order box ticked off. */
    public function setSetup(int $poId, string $stepCode, array $input): void
    {
        $po = $this->po($poId);
        [$section, $step] = ProductionFlow::step($stepCode)
            ?? throw new DomainRuleException("There is no box called \"{$stepCode}\".", 'unknown_step', 404);

        if ($step['kind'] !== 'setup') {
            throw new DomainRuleException('This box is counted in pieces, not ticked off.', 'not_a_setup');
        }

        $route = $this->routes([$poId])[$poId];
        $setups = $this->setups([$poId])[$poId] ?? [];

        if (! ProductionFlow::onRoute($step, $route) || ! ProductionFlow::onRoute($section, $route)) {
            throw new DomainRuleException("\"{$step['label']}\" is not on this order's route.", 'not_on_route');
        }
        if (isset($setups[$stepCode])) {
            throw new DomainRuleException("\"{$step['label']}\" is already done.", 'already_done', 409);
        }

        $this->assertSetupsBefore($section, $step, $route, $setups);

        if (($step['needs'] ?? null) !== null) {
            $sums = $this->sums([$poId])[$poId] ?? [];
            if ((int) ($sums[$step['needs']]['pass'] ?? 0) <= 0) {
                [, $need] = ProductionFlow::step($step['needs']);
                throw new DomainRuleException("\"{$need['label']}\" has not approved the size set yet.", 'size_set_not_approved');
            }
        }

        $date = Carbon::parse($input['date'] ?? self::factoryToday())->toDateString();
        if ($date > self::factoryToday()) {
            throw new DomainRuleException('A box cannot be ticked off for a day that has not come yet.', 'future_date');
        }

        DB::table('prod_flow_setups')->insert([
            'company_id' => $po->company_id,
            'po_id' => $poId,
            'step_code' => $stepCode,
            'status' => 'Done',
            'done_on' => $date,
            'note' => $input['note'] ?? null,
            'done_by' => ActingContext::userId(),
            'created_at' => now(),
        ]);
    }

    /** Untick a box — refused once later work in its section depends on it. */
    public function undoSetup(int $poId, string $stepCode): void
    {
        $this->po($poId);
        [$section, $step] = ProductionFlow::step($stepCode)
            ?? throw new DomainRuleException("There is no box called \"{$stepCode}\".", 'unknown_step', 404);

        $setups = $this->setups([$poId])[$poId] ?? [];
        if (! isset($setups[$stepCode])) {
            return;
        }

        $after = collect($section['steps'])->skipUntil(fn ($s) => $s['code'] === $stepCode)->skip(1);
        $laterSetup = $after->first(fn ($s) => $s['kind'] === 'setup' && isset($setups[$s['code']]));
        if ($laterSetup) {
            throw new DomainRuleException("\"{$laterSetup['label']}\" is ticked off after it. Untick that first.", 'later_setup_done');
        }

        $laterCodes = $after->pluck('code')->all();
        if ($stepCode === 'plan.pp_meeting') {
            $laterCodes = array_merge($laterCodes, collect(ProductionFlow::section('knitting')['steps'])->pluck('code')->all());
            if (collect(ProductionFlow::section('knitting')['steps'])->contains(fn ($s) => isset($setups[$s['code']]))) {
                throw new DomainRuleException('Knitting has already started on its setup. Untick knitting first.', 'later_setup_done');
            }
        }

        if (DB::table('prod_flow_entries')->where('po_id', $poId)->whereIn('step_code', $laterCodes)->exists()) {
            throw new DomainRuleException('Pieces have already been recorded after this box. Remove those entries first.', 'later_entries');
        }

        DB::table('prod_flow_setups')->where('po_id', $poId)->where('step_code', $stepCode)->delete();
    }

    /** The order's route: attachment and the "if applicable" boxes. */
    public function updateRoute(int $poId, array $flags): array
    {
        $po = $this->po($poId);

        return DB::transaction(function () use ($po, $flags) {
            DB::table('purchase_orders')->where('po_id', $po->po_id)->lockForUpdate()->value('po_id');
            $current = $this->routes([$po->po_id])[$po->po_id];
            $next = $current;

            foreach (ProductionFlow::ROUTE_FLAGS as $flag => $label) {
                if (! array_key_exists($flag, $flags)) {
                    continue;
                }
                $next[$flag] = (bool) $flags[$flag];

                if ($current[$flag] && ! $next[$flag]) {
                    $gated = $this->codesGatedBy($flag);
                    $used = DB::table('prod_flow_entries')->where('po_id', $po->po_id)->whereIn('step_code', $gated)->exists()
                        || DB::table('prod_flow_setups')->where('po_id', $po->po_id)->whereIn('step_code', $gated)->exists();
                    if ($used) {
                        throw new DomainRuleException("{$label} already has work recorded on this order. Remove it before taking it off the route.", 'route_in_use');
                    }
                }
            }

            $row = ['company_id' => $po->company_id, 'updated_by' => ActingContext::userId()];
            foreach (array_keys(ProductionFlow::ROUTE_FLAGS) as $flag) {
                $row[$flag] = $next[$flag] ? 1 : 0;
            }
            DB::table('prod_flow_routes')->updateOrInsert(['po_id' => $po->po_id], $row);

            $this->assertConsistent($po->po_id, 'Sewing has already received goods by the other road. Change the route before sewing receives, or remove those entries first.');

            return $next;
        });
    }

    // ------------------------------------------------------------ the arithmetic

    /**
     * Every box's figures for one order.
     *
     * @param  array<string, bool>  $route
     * @param  array<string, array<string, mixed>>  $setups
     * @param  array<string, array<string, int>>  $sums
     * @return array{steps: array<string, array<string, mixed>>, sections: array<string, array<string, mixed>>}
     */
    public static function compute(array $route, array $setups, array $sums): array
    {
        $steps = [];
        $sections = [];
        $prev = null;

        foreach (ProductionFlow::sections() as $section) {
            // Bulk knitting starts its own count; the size set before it is
            // a few pieces that never go down the line.
            if ($section['code'] === 'planning' || $section['code'] === 'knitting') {
                $prev = null;
            }

            $sectionOn = ProductionFlow::onRoute($section, $route);
            $input = $prev;
            $started = null;
            $rejected = 0;
            $inRepair = 0;

            foreach ($section['steps'] as $step) {
                $on = $sectionOn && ProductionFlow::onRoute($step, $route);
                $row = ['code' => $step['code'], 'kind' => $step['kind'], 'on' => $on];

                if (! $on) {
                    $steps[$step['code']] = $row;

                    continue;
                }

                $s = $sums[$step['code']] ?? [];

                if ($step['kind'] === 'setup') {
                    $row['setup'] = $setups[$step['code']] ?? null;
                } elseif ($step['kind'] === 'check') {
                    $pass = (int) ($s['pass'] ?? 0);
                    $repair = (int) ($s['repair'] ?? 0);
                    $reject = (int) ($s['reject'] ?? 0);
                    $repaired = (int) ($s['repaired'] ?? 0);
                    $row += [
                        'input' => $prev,
                        'pass' => $pass,
                        'repair' => $repair,
                        'reject' => $reject,
                        'repaired' => $repaired,
                        'in_repair' => $repair - $repaired,
                        'queue' => $prev === null ? null : $prev + $repaired - $pass - $repair - $reject,
                    ];
                    $started ??= $pass + $repair + $reject - $repaired;
                    $rejected += $reject;
                    $inRepair += $repair - $repaired;
                    $prev = $pass;
                } elseif (ProductionFlow::isQty($step)) {
                    $done = (int) ($s['done'] ?? 0);
                    $row += [
                        'input' => $prev,
                        'done' => $done,
                        'waiting' => $prev === null ? null : $prev - $done,
                    ];
                    $started ??= $done;
                    $prev = $done;
                } elseif ($step['kind'] === 'route') {
                    $row['decision'] = (bool) ($route[$step['flag']] ?? false);
                }

                $steps[$step['code']] = $row;
            }

            $started ??= 0;
            $output = $sectionOn ? (int) ($prev ?? 0) : 0;
            $sections[$section['code']] = [
                'on' => $sectionOn,
                'waiting' => $sectionOn && $input !== null ? $input - $started : null,
                'started' => $sectionOn ? $started : 0,
                'output' => $output,
                'rejected' => $rejected,
                'in_repair' => $inRepair,
                'wip' => $sectionOn ? max($started - $output - $rejected, 0) : 0,
            ];

            if (! $sectionOn) {
                // A section off the route passes the count straight on.
                $prev = $input;
            }
        }

        return ['steps' => $steps, 'sections' => $sections];
    }

    // ------------------------------------------------------------- pieces

    private function po(int $poId): PurchaseOrder
    {
        return PurchaseOrder::query()->find($poId)
            ?? throw new DomainRuleException('That order is not in this company.', 'not_found', 404);
    }

    /** @return array<int, int> */
    private function ordersInFlow(): array
    {
        $companyId = ActingContext::companyId();

        return DB::table('prod_flow_entries')->where('company_id', $companyId)->distinct()->pluck('po_id')
            ->merge(DB::table('prod_flow_setups')->where('company_id', $companyId)->distinct()->pluck('po_id'))
            ->merge(DB::table('prod_flow_routes')->where('company_id', $companyId)->pluck('po_id'))
            ->map(fn ($id) => (int) $id)->unique()->values()->all();
    }

    /** @return array<int, array<string, bool>> */
    private function routes(array $poIds): array
    {
        $stored = DB::table('prod_flow_routes')->whereIn('po_id', $poIds)->get()->keyBy('po_id');
        $out = [];
        foreach ($poIds as $id) {
            $row = $stored[$id] ?? null;
            foreach (array_keys(ProductionFlow::ROUTE_FLAGS) as $flag) {
                $out[$id][$flag] = (bool) ($row->{$flag} ?? false);
            }
        }

        return $out;
    }

    /** @return array<int, array<string, array<string, mixed>>> */
    private function setups(array $poIds): array
    {
        $out = [];
        DB::table('prod_flow_setups as s')
            ->leftJoin('users as u', 'u.user_id', '=', 's.done_by')
            ->whereIn('s.po_id', $poIds)
            ->get(['s.po_id', 's.step_code', 's.status', 's.done_on', 's.note', 'u.full_name'])
            ->each(function ($s) use (&$out) {
                $out[(int) $s->po_id][$s->step_code] = [
                    'status' => $s->status,
                    'date' => $s->done_on,
                    'note' => $s->note,
                    'by' => $s->full_name,
                ];
            });

        return $out;
    }

    /** @return array<int, array<string, array<string, int>>> */
    private function sums(array $poIds): array
    {
        $out = [];
        DB::table('prod_flow_entries')
            ->whereIn('po_id', $poIds)
            ->groupBy('po_id', 'step_code', 'outcome')
            ->selectRaw('po_id, step_code, outcome, SUM(qty) AS qty')
            ->get()
            ->each(function ($r) use (&$out) {
                $out[(int) $r->po_id][$r->step_code][$r->outcome] = (int) $r->qty;
            });

        return $out;
    }

    /** @return array<int, array<string, mixed>> */
    private function meta(array $poIds): array
    {
        return PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_name', 'style:style_id,style_no,style_name,gauge_id', 'gauge:gauge_id,gauge_code,sort_order', 'style.gauge:gauge_id,gauge_code,sort_order'])
            ->whereIn('po_id', $poIds)
            ->get(['po_id', 'po_number', 'buyer_id', 'style_id', 'gauge_id', 'order_qty', 'confirmed_qty', 'delivery_date'])
            ->mapWithKeys(function (PurchaseOrder $po) {
                $gauge = $po->gauge ?? $po->style?->gauge;

                return [$po->po_id => [
                    'po_id' => $po->po_id,
                    'po_number' => $po->po_number,
                    'buyer' => $po->buyer?->buyer_name,
                    'style' => $po->style?->style_no ?: $po->style?->style_name,
                    'style_name' => $po->style?->style_name,
                    'gauge' => $gauge?->gauge_code,
                    'gauge_sort' => (int) ($gauge->sort_order ?? 999),
                    'order_qty' => (int) ((float) $po->order_qty ?: (float) $po->confirmed_qty),
                    'delivery_date' => optional($po->delivery_date)->toDateString(),
                ]];
            })->all();
    }

    /**
     * The flowchart as the screens draw it: sections, boxes, words and figures.
     *
     * @return array<int, array<string, mixed>>
     */
    private function shape(array $ledger, array $externals): array
    {
        return array_map(fn ($section) => [
            'code' => $section['code'],
            'phase' => $section['phase'],
            'name' => $section['name'],
            'short' => $section['short'],
            'summary' => $ledger['sections'][$section['code']],
            'steps' => array_map(fn ($step) => $step + ['figures' => $ledger['steps'][$step['code']]] + (
                $step['kind'] === 'external' ? ['external' => $externals[$step['source']] ?? null] : []
            ), $section['steps']),
        ], ProductionFlow::sections());
    }

    /**
     * What the other modules know about Phase 01's boxes they own.
     *
     * @return array<string, array{state: string, text: string}>
     */
    private function externals(PurchaseOrder $po): array
    {
        $id = $po->po_id;
        $kg = fn ($v) => rtrim(rtrim(number_format((float) $v, 3), '0'), '.').' KG';
        $state = fn (bool $done, string $text) => ['state' => $done ? 'done' : 'pending', 'text' => $text];

        $dyed = (float) DB::table('yarn_dyeing_order_lines')->where('po_id', $id)->sum('order_qty');
        $received = (float) DB::table('yarn_delivery_rows as r')->join('yarn_pi_lines as l', 'l.line_id', '=', 'r.line_id')->where('l.po_id', $id)->sum('r.received_qty');
        $qc = DB::table('yarn_qc_report_rows as q')
            ->join('yarn_qc_reports as rep', 'rep.qc_id', '=', 'q.qc_id')
            ->join('yarn_delivery_rows as r', 'r.row_id', '=', 'q.row_id')
            ->join('yarn_pi_lines as l', 'l.line_id', '=', 'r.line_id')
            ->where('l.po_id', $id)->whereNotNull('rep.confirmed_at')
            ->selectRaw('COALESCE(SUM(q.accepted_qty),0) AS accepted, COALESCE(SUM(q.rejected_qty),0) AS rejected')->first();
        $issued = (float) DB::table('yarn_issue_lines as l')->join('yarn_issues as i', 'i.issue_id', '=', 'l.issue_id')->where('i.po_id', $id)->sum('l.issued_qty');
        $acc = DB::table('store_accessory_receipt_lines as l')->join('store_accessory_receipts as r', 'r.receipt_id', '=', 'l.receipt_id')
            ->where('r.po_id', $id)
            ->selectRaw('COALESCE(SUM(l.received_qty),0) AS received, COALESCE(SUM(l.accepted_qty),0) AS accepted, COALESCE(SUM(l.rejected_qty),0) AS rejected')->first();
        $accIssues = DB::table('store_issues')->where('po_id', $id)->count();
        $planned = DB::table('production_plans')->where('po_id', $id)->exists();

        return [
            'po' => $state(true, 'Order '.$po->po_number.($po->order_date ? ' · '.$po->order_date->format('d M Y') : '')),
            'review' => $state((float) $po->confirmed_qty > 0, (float) $po->confirmed_qty > 0 ? 'Confirmed qty '.number_format((float) $po->confirmed_qty) : 'Merchandising has not confirmed the quantity'),
            'tna' => $state($planned || $dyed > 0, $planned ? 'Floor plan made' : ($dyed > 0 ? 'Yarn booked' : 'Not planned yet')),
            'yarn_dyeing' => $state($dyed > 0, $dyed > 0 ? 'Dyeing order '.$kg($dyed) : 'No dyeing order'),
            'yarn_inhouse' => $state($received > 0, $received > 0 ? $kg($received).' received' : 'Nothing received'),
            'yarn_qc' => $state((float) $qc->accepted > 0, (float) $qc->accepted > 0 || (float) $qc->rejected > 0 ? $kg($qc->accepted).' passed · '.$kg($qc->rejected).' rejected' : 'Not inspected'),
            'yarn_store' => $state((float) $qc->accepted > 0, (float) $qc->accepted > 0 ? $kg($qc->accepted).' in the yarn store' : 'Nothing released'),
            'yarn_issue' => $state($issued > 0, $issued > 0 ? $kg($issued).' issued to the floor' : 'Nothing issued'),
            'acc_inhouse' => $state((float) $acc->received > 0, (float) $acc->received > 0 ? number_format((float) $acc->received).' received' : 'Nothing received'),
            'acc_qc' => $state((float) $acc->accepted > 0, (float) $acc->received > 0 ? number_format((float) $acc->accepted).' passed · '.number_format((float) $acc->rejected).' rejected' : 'Not inspected'),
            'acc_store' => $state((float) $acc->accepted > 0, (float) $acc->accepted > 0 ? number_format((float) $acc->accepted).' in the store' : 'Nothing released'),
            'acc_issue' => $state($accIssues > 0, $accIssues > 0 ? $accIssues.' store issue'.($accIssues > 1 ? 's' : '') : 'Not issued yet'),
        ];
    }

    /** Every once-per-order box before this one in its section must be done. */
    private function assertSetupsBefore(array $section, array $step, array $route, array $setups): void
    {
        // Bulk knitting starts only after the PP meeting approves bulk.
        if ($section['code'] === 'knitting' && ! isset($setups['plan.pp_meeting'])) {
            throw new DomainRuleException('Bulk knitting starts after the PP meeting approves bulk production (Phase 01).', 'bulk_not_approved');
        }

        foreach ($section['steps'] as $s) {
            if ($s['code'] === $step['code']) {
                break;
            }
            if ($s['kind'] === 'setup' && ProductionFlow::onRoute($s, $route) && ! isset($setups[$s['code']])) {
                throw new DomainRuleException("\"{$s['label']}\" has to be done first.", 'setup_first');
            }
        }
    }

    private function assertConsistent(int $poId, string $message): void
    {
        $ledger = self::compute(
            $this->routes([$poId])[$poId],
            $this->setups([$poId])[$poId] ?? [],
            $this->sums([$poId])[$poId] ?? [],
        );

        foreach ($ledger['steps'] as $s) {
            if (($s['waiting'] ?? 0) < 0 || ($s['queue'] ?? 0) < 0 || ($s['in_repair'] ?? 0) < 0) {
                throw new DomainRuleException($message, 'flow_would_break', 409);
            }
        }
    }

    /** @return array<int, string> */
    private function codesGatedBy(string $flag): array
    {
        $codes = [];
        foreach (ProductionFlow::sections() as $section) {
            foreach ($section['steps'] as $step) {
                if ((($section['flag'] ?? null) === $flag) || (($step['flag'] ?? null) === $flag && $step['kind'] !== 'route')) {
                    $codes[] = $step['code'];
                }
            }
        }

        return $codes;
    }

    /**
     * Keep the old floor records in step for the reports that read them.
     *
     * One row per order, floor and day (shift General): produced is what the
     * floor's closing inspection judged, rejected what it rejected. A day with
     * nothing left on it loses its row, if the flow wrote it.
     */
    private function syncProgress(PurchaseOrder $po, string $date): void
    {
        foreach (ProductionFlow::PROGRESS_SYNC as $stageCode => $stepCode) {
            $stageId = DB::table('production_stages')->where('stage_code', $stageCode)->value('prod_stage_id');
            if ($stageId === null) {
                continue;
            }

            $sums = DB::table('prod_flow_entries')
                ->where('po_id', $po->po_id)->where('step_code', $stepCode)->where('entry_date', $date)
                ->groupBy('outcome')->selectRaw('outcome, SUM(qty) AS qty')->pluck('qty', 'outcome');

            $rejected = (int) ($sums['reject'] ?? 0);
            $produced = (int) ($sums['done'] ?? 0) + (int) ($sums['pass'] ?? 0) + $rejected;
            $key = ['po_id' => $po->po_id, 'prod_stage_id' => $stageId, 'production_date' => $date, 'shift' => 'General'];
            $existing = DB::table('production_progress')->where($key)->first();

            if ($produced === 0) {
                if ($existing && $existing->remarks === self::MARKER) {
                    DB::table('production_progress')->where('progress_id', $existing->progress_id)->delete();
                }

                continue;
            }

            $values = ['produced_qty' => $produced, 'rejected_qty' => $rejected, 'rework_qty' => (int) ($sums['repair'] ?? 0)];

            if ($existing) {
                DB::table('production_progress')->where('progress_id', $existing->progress_id)->update($values + ['remarks' => self::MARKER]);
            } else {
                DB::table('production_progress')->insert($key + $values + [
                    'plan_id' => DB::table('production_plans')->where('po_id', $po->po_id)->where('prod_stage_id', $stageId)->value('plan_id'),
                    'unit_id' => $po->production_unit_id,
                    'remarks' => self::MARKER,
                    'recorded_by' => ActingContext::userId(),
                ]);
            }
        }
    }
}
