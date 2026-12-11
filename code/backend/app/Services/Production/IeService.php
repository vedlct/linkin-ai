<?php

namespace App\Services\Production;

use App\Exceptions\DomainRuleException;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * The IE department's knitting sheets ("All Summary"): what each block made
 * against its target in how many minutes, how the machines were used, what
 * each inspector checked, costing SMV against production SMV, and the year's
 * efficiency goals.
 *
 * The floor types the day; every report is added up from the days.
 */
class IeService
{
    public const MACHINE_FIELDS = ['body', 'size_set', 'inline_mc', 'lab_test', 'development', 'sms', 'component', 'alter_mc', 'off_mc', 'servicing'];

    public const SECTIONS = ['jacquard', 'linking', 'finishing'];

    // ------------------------------------------------------------- setup

    public function setup(): array
    {
        $companyId = ActingContext::companyId();

        return [
            'floors' => DB::table('knit_floors')->where('company_id', $companyId)->orderBy('sort_order')->orderBy('floor_id')
                ->get(['floor_id', 'floor_name', 'avg_smv', 'incharge_a', 'incharge_b', 'sort_order', 'is_active'])
                ->map(fn ($f) => [
                    'floor_id' => (int) $f->floor_id,
                    'floor_name' => $f->floor_name,
                    'avg_smv' => $f->avg_smv === null ? null : (float) $f->avg_smv,
                    'incharge_a' => $f->incharge_a,
                    'incharge_b' => $f->incharge_b,
                    'sort_order' => (int) $f->sort_order,
                    'is_active' => (bool) $f->is_active,
                ])->all(),
            'blocks' => DB::table('knit_blocks')->where('company_id', $companyId)->orderBy('sort_order')->orderBy('block_id')
                ->get(['block_id', 'floor_id', 'block_name', 'gauge', 'supervisor_a', 'supervisor_b', 'sort_order', 'is_active'])
                ->map(fn ($b) => [
                    'block_id' => (int) $b->block_id,
                    'floor_id' => (int) $b->floor_id,
                    'block_name' => $b->block_name,
                    'gauge' => $b->gauge,
                    'supervisor_a' => $b->supervisor_a,
                    'supervisor_b' => $b->supervisor_b,
                    'sort_order' => (int) $b->sort_order,
                    'is_active' => (bool) $b->is_active,
                ])->all(),
        ];
    }

    /**
     * Floors and blocks as the setup screen holds them. A row without an id
     * is new; a row left out is kept but switched off, so its days stay on
     * the old reports.
     */
    public function saveSetup(array $floors, array $blocks): array
    {
        $companyId = ActingContext::companyId();

        DB::transaction(function () use ($companyId, $floors, $blocks) {
            $keepFloors = [];
            $tempIds = [];
            foreach (array_values($floors) as $i => $f) {
                $row = [
                    'floor_name' => trim($f['floor_name']),
                    'avg_smv' => $f['avg_smv'] ?? null,
                    'incharge_a' => ($f['incharge_a'] ?? null) ?: null,
                    'incharge_b' => ($f['incharge_b'] ?? null) ?: null,
                    'sort_order' => $i,
                    'is_active' => (bool) ($f['is_active'] ?? true),
                    'updated_at' => now(),
                ];
                if (! empty($f['floor_id'])) {
                    $this->mineOrFail('knit_floors', 'floor_id', (int) $f['floor_id']);
                    $this->assertNameFree('knit_floors', ['company_id' => $companyId, 'floor_name' => $row['floor_name']], 'A floor called "'.$row['floor_name'].'" is already there.', ['floor_id', (int) $f['floor_id']]);
                    DB::table('knit_floors')->where('floor_id', $f['floor_id'])->update($row);
                    $id = (int) $f['floor_id'];
                } else {
                    $this->assertNameFree('knit_floors', ['company_id' => $companyId, 'floor_name' => $row['floor_name']], 'A floor called "'.$row['floor_name'].'" is already there.');
                    $id = (int) DB::table('knit_floors')->insertGetId($row + ['company_id' => $companyId, 'created_at' => now()]);
                }
                $keepFloors[] = $id;
                if (isset($f['key'])) {
                    $tempIds[(string) $f['key']] = $id;
                }
            }
            DB::table('knit_floors')->where('company_id', $companyId)->whereNotIn('floor_id', $keepFloors ?: [0])->update(['is_active' => 0]);

            $keepBlocks = [];
            foreach (array_values($blocks) as $i => $b) {
                $floorId = isset($b['floor_key']) && isset($tempIds[(string) $b['floor_key']]) ? $tempIds[(string) $b['floor_key']] : (int) ($b['floor_id'] ?? 0);
                $this->mineOrFail('knit_floors', 'floor_id', $floorId);
                $row = [
                    'floor_id' => $floorId,
                    'block_name' => trim($b['block_name']),
                    'gauge' => trim($b['gauge']),
                    'supervisor_a' => $b['supervisor_a'] ?? null,
                    'supervisor_b' => $b['supervisor_b'] ?? null,
                    'sort_order' => $i,
                    'is_active' => (bool) ($b['is_active'] ?? true),
                    'updated_at' => now(),
                ];
                if (! empty($b['block_id'])) {
                    $this->mineOrFail('knit_blocks', 'block_id', (int) $b['block_id']);
                    $this->assertNameFree('knit_blocks', ['floor_id' => $floorId, 'block_name' => $row['block_name']], 'That floor already has a block called "'.$row['block_name'].'".', ['block_id', (int) $b['block_id']]);
                    DB::table('knit_blocks')->where('block_id', $b['block_id'])->update($row);
                    $keepBlocks[] = (int) $b['block_id'];
                } else {
                    $this->assertNameFree('knit_blocks', ['floor_id' => $floorId, 'block_name' => $row['block_name']], 'That floor already has a block called "'.$row['block_name'].'".');
                    $keepBlocks[] = (int) DB::table('knit_blocks')->insertGetId($row + ['company_id' => ActingContext::companyId(), 'created_at' => now()]);
                }
            }
            DB::table('knit_blocks')->where('company_id', $companyId)->whereNotIn('block_id', $keepBlocks ?: [0])->update(['is_active' => 0]);
        });

        return $this->setup();
    }

    // ------------------------------------------------------------- the day

    /** One floor's day as the entry screen shows it. */
    public function day(string $date, int $floorId): array
    {
        $this->mineOrFail('knit_floors', 'floor_id', $floorId);
        $day = Carbon::parse($date)->toDateString();

        $blocks = DB::table('knit_blocks')->where('floor_id', $floorId)->where('is_active', 1)->orderBy('sort_order')->get();
        $entries = DB::table('knit_block_days')->whereIn('block_id', $blocks->pluck('block_id')->all() ?: [0])->where('report_date', $day)->get()
            ->groupBy('block_id');
        $machine = DB::table('knit_machine_days')->where('floor_id', $floorId)->where('report_date', $day)->first();

        return [
            'date' => $day,
            'floor_id' => $floorId,
            'blocks' => $blocks->map(function ($b) use ($entries) {
                $shifts = [];
                foreach (['A', 'B'] as $shift) {
                    $e = collect($entries[$b->block_id] ?? [])->firstWhere('shift', $shift);
                    $shifts[$shift] = [
                        'supervisor' => $e->supervisor ?? ($shift === 'A' ? $b->supervisor_a : $b->supervisor_b),
                        'target' => $e ? (float) $e->target : null,
                        'achieve' => $e ? (int) $e->achieve : null,
                        'avl_min' => $e ? (int) $e->avl_min : null,
                        'earn_min' => $e ? (int) $e->earn_min : null,
                    ];
                }

                return ['block_id' => (int) $b->block_id, 'block_name' => $b->block_name, 'gauge' => $b->gauge, 'shifts' => $shifts];
            })->values()->all(),
            'machines' => $machine ? array_map('intval', array_intersect_key((array) $machine, array_flip(self::MACHINE_FIELDS))) + ['idle_by_gauge' => json_decode($machine->idle_by_gauge ?? 'null', true) ?: (object) []] : null,
            'inspection' => DB::table('knit_inspection_days')->where('floor_id', $floorId)->where('report_date', $day)->orderBy('auditor_name')
                ->get(['auditor_no', 'auditor_name', 'target', 'achieve'])
                ->map(fn ($i) => ['auditor_no' => $i->auditor_no, 'auditor_name' => $i->auditor_name, 'target' => (int) $i->target, 'achieve' => (int) $i->achieve])->all(),
            // Yesterday's inspectors, so a new day starts with the usual names.
            'last_inspectors' => DB::table('knit_inspection_days')->where('floor_id', $floorId)
                ->where('report_date', DB::table('knit_inspection_days')->where('floor_id', $floorId)->where('report_date', '<', $day)->max('report_date'))
                ->orderBy('auditor_name')->get(['auditor_no', 'auditor_name'])
                ->map(fn ($i) => ['auditor_no' => $i->auditor_no, 'auditor_name' => $i->auditor_name])->all(),
        ];
    }

    /** One floor's day saved: block rows, machine use, inspectors. */
    public function saveDay(string $date, int $floorId, array $blocks, ?array $machines, array $inspection): array
    {
        $this->mineOrFail('knit_floors', 'floor_id', $floorId);
        $day = Carbon::parse($date)->toDateString();
        if ($day > ProductionFlowService::factoryToday()) {
            throw new DomainRuleException('A day that has not come yet cannot be filled in.', 'future_date');
        }
        $companyId = ActingContext::companyId();

        $own = DB::table('knit_blocks')->where('floor_id', $floorId)->pluck('block_id')->map(fn ($id) => (int) $id)->all();

        DB::transaction(function () use ($companyId, $floorId, $day, $blocks, $machines, $inspection, $own) {
            foreach ($blocks as $row) {
                $blockId = (int) $row['block_id'];
                if (! in_array($blockId, $own, true)) {
                    throw new DomainRuleException('That block is not on this floor.', 'not_found', 404);
                }
                $key = ['block_id' => $blockId, 'report_date' => $day, 'shift' => $row['shift']];
                $empty = ($row['target'] ?? null) === null && ($row['achieve'] ?? null) === null && ($row['avl_min'] ?? null) === null && ($row['earn_min'] ?? null) === null;
                if ($empty) {
                    DB::table('knit_block_days')->where($key)->delete();

                    continue;
                }
                DB::table('knit_block_days')->updateOrInsert($key, [
                    'company_id' => $companyId,
                    'supervisor' => $row['supervisor'] ?? null,
                    'target' => (float) ($row['target'] ?? 0),
                    'achieve' => (int) ($row['achieve'] ?? 0),
                    'avl_min' => (int) ($row['avl_min'] ?? 0),
                    'earn_min' => (int) ($row['earn_min'] ?? 0),
                    'updated_by' => ActingContext::userId(),
                    'updated_at' => now(),
                ]);
            }

            if ($machines !== null) {
                $idle = array_filter(array_map('intval', $machines['idle_by_gauge'] ?? []), fn ($n) => $n > 0);
                $values = array_map(fn ($f) => (int) ($machines[$f] ?? 0), array_combine(self::MACHINE_FIELDS, self::MACHINE_FIELDS));
                if (array_sum($values) === 0 && $idle === []) {
                    DB::table('knit_machine_days')->where(['floor_id' => $floorId, 'report_date' => $day])->delete();
                } else {
                    DB::table('knit_machine_days')->updateOrInsert(['floor_id' => $floorId, 'report_date' => $day], $values + [
                        'company_id' => $companyId,
                        'idle_by_gauge' => $idle ? json_encode($idle) : null,
                        'updated_by' => ActingContext::userId(),
                        'updated_at' => now(),
                    ]);
                }
            }

            DB::table('knit_inspection_days')->where(['floor_id' => $floorId, 'report_date' => $day])->delete();
            $seen = [];
            foreach ($inspection as $i) {
                $no = trim((string) $i['auditor_no']);
                if ($no === '' || isset($seen[$no])) {
                    throw new DomainRuleException($no === '' ? 'Every inspector needs an ID no.' : "ID no. {$no} is entered twice.", 'bad_inspector');
                }
                $seen[$no] = true;
                DB::table('knit_inspection_days')->insert([
                    'company_id' => $companyId,
                    'floor_id' => $floorId,
                    'report_date' => $day,
                    'auditor_no' => $no,
                    'auditor_name' => trim($i['auditor_name']),
                    'target' => (int) ($i['target'] ?? 0),
                    'achieve' => (int) ($i['achieve'] ?? 0),
                    'updated_by' => ActingContext::userId(),
                    'updated_at' => now(),
                ]);
            }
        });

        return $this->day($day, $floorId);
    }

    // ------------------------------------------------------------- the month

    /**
     * Everything typed in a month, for the reports to add up — and the
     * efficiency of each month of the year for the goal sheets.
     */
    public function month(string $month): array
    {
        $start = Carbon::parse($month.'-01')->startOfMonth();
        $from = $start->toDateString();
        $to = $start->copy()->endOfMonth()->toDateString();
        $companyId = ActingContext::companyId();

        return [
            'month' => $start->format('Y-m'),
            'days' => $start->daysInMonth,
            'company' => $this->company(),
            'setup' => $this->setup(),
            'block_days' => DB::table('knit_block_days')->where('company_id', $companyId)->whereBetween('report_date', [$from, $to])
                ->orderBy('report_date')->get()
                ->map(fn ($d) => [
                    'block_id' => (int) $d->block_id,
                    'date' => $d->report_date,
                    'shift' => $d->shift,
                    'supervisor' => $d->supervisor,
                    'target' => (float) $d->target,
                    'achieve' => (int) $d->achieve,
                    'avl_min' => (int) $d->avl_min,
                    'earn_min' => (int) $d->earn_min,
                ])->all(),
            'machine_days' => DB::table('knit_machine_days')->where('company_id', $companyId)->whereBetween('report_date', [$from, $to])
                ->orderBy('report_date')->get()
                ->map(fn ($m) => ['floor_id' => (int) $m->floor_id, 'date' => $m->report_date]
                    + array_map('intval', array_intersect_key((array) $m, array_flip(self::MACHINE_FIELDS)))
                    + ['idle_by_gauge' => json_decode($m->idle_by_gauge ?? 'null', true) ?: []])->all(),
            'inspection' => DB::table('knit_inspection_days')->where('company_id', $companyId)->whereBetween('report_date', [$from, $to])
                ->groupBy('floor_id', 'auditor_no')
                ->selectRaw('floor_id, auditor_no, MAX(auditor_name) AS auditor_name, SUM(target) AS target, SUM(achieve) AS achieve')
                ->orderBy('auditor_name')->get()
                ->map(fn ($i) => ['floor_id' => (int) $i->floor_id, 'auditor_no' => $i->auditor_no, 'auditor_name' => $i->auditor_name, 'target' => (int) $i->target, 'achieve' => (int) $i->achieve])->all(),
            'smv' => $this->smvRows($from, $to),
            'efficiency' => $this->yearEfficiency((int) $start->year),
            'goals' => $this->goals((int) $start->year)['goals'],
        ];
    }

    /** Knitting efficiency (earned ÷ available minutes) per floor per month of a year. */
    private function yearEfficiency(int $year): array
    {
        $rows = DB::table('knit_block_days as d')
            ->join('knit_blocks as b', 'b.block_id', '=', 'd.block_id')
            ->where('d.company_id', ActingContext::companyId())
            ->whereYear('d.report_date', $year)
            ->groupBy('b.floor_id', DB::raw('MONTH(d.report_date)'))
            ->selectRaw('b.floor_id, MONTH(d.report_date) AS m, SUM(d.earn_min) AS earn, SUM(d.avl_min) AS avl')
            ->get();

        $out = [];
        foreach ($rows as $r) {
            $out[] = ['floor_id' => (int) $r->floor_id, 'month' => (int) $r->m, 'earn' => (int) $r->earn, 'avl' => (int) $r->avl];
        }

        return $out;
    }

    // ------------------------------------------------------------- SMV

    /**
     * The orders the SMV sheet lists for a month: the recent and running
     * styles — knitted in the month, or with SMV written in the month.
     */
    private function smvRows(string $from, string $to): array
    {
        $companyId = ActingContext::companyId();
        $knitted = DB::table('prod_flow_entries')->where('company_id', $companyId)->where('section_code', 'knitting')
            ->whereBetween('entry_date', [$from, $to])->distinct()->pluck('po_id');
        $written = DB::table('style_smv')->where('company_id', $companyId)
            ->whereBetween('updated_at', [$from.' 00:00:00', $to.' 23:59:59'])->pluck('po_id');

        return $this->smvFor($knitted->merge($written)->unique()->values()->all());
    }

    /** The SMV screen: running orders and any order found by number. */
    public function smvList(?string $search): array
    {
        $companyId = ActingContext::companyId();
        $q = PurchaseOrder::query();
        if ($search !== null && trim($search) !== '') {
            $q->where('po_number', 'like', '%'.trim($search).'%');
        } else {
            $inFlow = DB::table('prod_flow_entries')->where('company_id', $companyId)->where('entry_date', '>=', now()->subMonths(2)->toDateString())->distinct()->pluck('po_id');
            $withSmv = DB::table('style_smv')->where('company_id', $companyId)->pluck('po_id');
            $q->whereIn('po_id', $inFlow->merge($withSmv)->unique()->all() ?: [0]);
        }

        return $this->smvFor($q->orderByDesc('po_id')->limit(200)->pluck('po_id')->all());
    }

    private function smvFor(array $poIds): array
    {
        if ($poIds === []) {
            return [];
        }
        $smv = DB::table('style_smv')->whereIn('po_id', $poIds)->get()->keyBy('po_id');

        return PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_name', 'style:style_id,style_no,style_name,gauge_id', 'gauge:gauge_id,gauge_code', 'style.gauge:gauge_id,gauge_code'])
            ->whereIn('po_id', $poIds)
            ->get(['po_id', 'po_number', 'buyer_id', 'style_id', 'gauge_id', 'order_qty', 'confirmed_qty'])
            ->map(function (PurchaseOrder $po) use ($smv) {
                $s = $smv[$po->po_id] ?? null;

                return [
                    'po_id' => $po->po_id,
                    'floor_id' => isset($s->floor_id) ? (int) $s->floor_id : null,
                    'po_number' => $po->po_number,
                    'buyer' => $po->buyer?->buyer_name,
                    'style' => $po->style?->style_no ?: $po->style?->style_name,
                    'style_name' => $po->style?->style_name,
                    'gauge' => ($po->gauge ?? $po->style?->gauge)?->gauge_code,
                    'order_qty' => (int) ((float) $po->order_qty ?: (float) $po->confirmed_qty),
                    'mc_brand' => $s->mc_brand ?? null,
                    'sample_smv' => isset($s->sample_smv) ? (float) $s->sample_smv : null,
                    'production_smv' => isset($s->production_smv) ? (float) $s->production_smv : null,
                    'remarks' => $s->remarks ?? null,
                ];
            })
            ->sortBy([['buyer', 'asc'], ['po_number', 'asc']])->values()->all();
    }

    public function saveSmv(array $rows): void
    {
        $companyId = ActingContext::companyId();
        DB::transaction(function () use ($rows, $companyId) {
            foreach ($rows as $r) {
                $poId = (int) $r['po_id'];
                if (! PurchaseOrder::query()->whereKey($poId)->exists()) {
                    throw new DomainRuleException('One of those orders could not be found.', 'not_found', 404);
                }
                $floorId = ($r['floor_id'] ?? null) ? (int) $r['floor_id'] : null;
                if ($floorId !== null) {
                    $this->mineOrFail('knit_floors', 'floor_id', $floorId);
                }
                $values = [
                    'floor_id' => $floorId,
                    'mc_brand' => ($r['mc_brand'] ?? null) ?: null,
                    'sample_smv' => $r['sample_smv'] ?? null,
                    'production_smv' => $r['production_smv'] ?? null,
                    'remarks' => ($r['remarks'] ?? null) ?: null,
                ];
                if (array_filter($values, fn ($v) => $v !== null) === []) {
                    DB::table('style_smv')->where('po_id', $poId)->delete();

                    continue;
                }
                DB::table('style_smv')->updateOrInsert(['po_id' => $poId], $values + ['company_id' => $companyId, 'updated_by' => ActingContext::userId(), 'updated_at' => now()]);
            }
        });
    }

    // ------------------------------------------------------------- goals

    public function goals(int $year): array
    {
        $goals = DB::table('ie_goals')->where('company_id', ActingContext::companyId())->where('goal_year', $year)->get()
            ->map(fn ($g) => [
                'section' => $g->section,
                'floor_id' => $g->floor_id === null ? null : (int) $g->floor_id,
                'goal_pct' => $g->goal_pct === null ? null : (float) $g->goal_pct,
                'monthly' => json_decode($g->monthly ?? 'null', true) ?: (object) [],
                'causes' => json_decode($g->causes ?? 'null', true) ?: (object) [],
                'steps' => json_decode($g->steps ?? 'null', true) ?: [],
            ])->all();

        return ['year' => $year, 'company' => $this->company(), 'goals' => $goals, 'efficiency' => $this->yearEfficiency($year), 'floors' => $this->setup()['floors']];
    }

    public function saveGoal(int $year, array $goal): array
    {
        $companyId = ActingContext::companyId();
        $floorId = $goal['floor_id'] ?? null;
        if ($floorId !== null) {
            $this->mineOrFail('knit_floors', 'floor_id', (int) $floorId);
        }
        $clean = fn ($map) => collect($map ?? [])->filter(fn ($v, $k) => (int) $k >= 1 && (int) $k <= 12 && $v !== null && $v !== '')->all();
        $values = [
            'goal_pct' => $goal['goal_pct'] ?? null,
            'monthly' => json_encode((object) $clean($goal['monthly'] ?? [])),
            'causes' => json_encode((object) $clean($goal['causes'] ?? [])),
            'steps' => json_encode(array_values(array_filter($goal['steps'] ?? [], fn ($s) => trim((string) ($s['step'] ?? '')) !== ''))),
            'updated_by' => ActingContext::userId(),
            'updated_at' => now(),
        ];

        $q = DB::table('ie_goals')->where('company_id', $companyId)->where('goal_year', $year)->where('section', $goal['section']);
        $floorId === null ? $q->whereNull('floor_id') : $q->where('floor_id', $floorId);
        $existing = $q->value('goal_id');
        if ($existing) {
            DB::table('ie_goals')->where('goal_id', $existing)->update($values);
        } else {
            DB::table('ie_goals')->insert($values + ['company_id' => $companyId, 'goal_year' => $year, 'section' => $goal['section'], 'floor_id' => $floorId]);
        }

        return $this->goals($year);
    }

    // ------------------------------------------------------------- helpers

    /** The name and address the sheets are headed with. */
    private function company(): array
    {
        $c = DB::table('companies')->where('company_id', ActingContext::companyId())->first(['company_code', 'company_name', 'legal_name', 'address']);

        return ['code' => $c?->company_code, 'name' => $c?->legal_name ?: $c?->company_name, 'address' => $c?->address];
    }

    private function mineOrFail(string $table, string $key, int $id): void
    {
        $exists = DB::table($table)->where($key, $id)->where('company_id', ActingContext::companyId())->exists();
        if (! $exists) {
            throw new DomainRuleException('That could not be found.', 'not_found', 404);
        }
    }

    /** @param  array{0: string, 1: int}|null  $except  the row being renamed */
    private function assertNameFree(string $table, array $where, string $message, ?array $except = null): void
    {
        $q = DB::table($table)->where($where);
        if ($except) {
            $q->where($except[0], '!=', $except[1]);
        }
        if ($q->exists()) {
            throw new DomainRuleException($message, 'duplicate');
        }
    }
}
