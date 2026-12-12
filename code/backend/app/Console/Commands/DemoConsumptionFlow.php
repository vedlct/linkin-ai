<?php

namespace App\Console\Commands;

use App\Models\Style;
use App\Models\User;
use App\Services\ConsumptionHandover;
use App\Services\DesignRequestService;
use App\Services\YarnConsumptionSheet;
use App\Support\ActingContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class DemoConsumptionFlow extends Command
{
    protected $signature = 'erp:demo-consumption-flow {--password= : Optional local demo password for the four named accounts}';

    protected $description = 'Create the local test consumption workflow and replay examples without changing existing business records';

    private const MARKER = 'Local consumption flow demo 2026-12-12';

    public function handle(DesignRequestService $design, ConsumptionHandover $flow): int
    {
        if (! app()->environment('local')) {
            $this->error('This demonstration command runs only with APP_ENV=local.');

            return self::FAILURE;
        }
        $accounts = [];
        foreach (['merchandising', 'design', 'yarn', 'quality'] as $name) {
            $accounts[$name] = User::where('email', $name.'@gmail.com')->firstOrFail();
        }
        $password = $this->option('password');
        if ($password !== null && strlen($password) < 8) {
            $this->error('Use at least eight characters.');

            return self::FAILURE;
        }
        if ($password !== null) {
            foreach ($accounts as $user) {
                $user->forceFill(['password_hash' => Hash::make($password), 'failed_login_count' => 0,
                    'status' => 'active', 'must_change_password' => false])->save();
            }
        }
        $materials = DB::table('materials')->where('material_category', 'Yarn')->orderBy('material_id')->limit(2)->pluck('material_id');
        if ($materials->count() < 2) {
            $this->error('Two yarn materials are needed for the polyester and nylon rows.');

            return self::FAILURE;
        }
        $unit = DB::table('units_of_measure')->where('uom_code', 'LBS')->value('uom_id');
        $buyer = DB::table('buyers')->whereNull('deleted_at')->value('buyer_id');
        $act = function (string $who) use ($accounts) {
            ActingContext::set($accounts[$who], 1, (string) Str::uuid(), '127.0.0.1');
            ActingContext::bindToDatabase();
        };
        $groups = [
            ['Black Coffee Argyle', 1071, ['Better Chocolate', 'Skyway', 'Black Coffee', 'Birch', 'Black Coffee'], [2.48, 2.44, 3.79, 1.68, .11]],
            ['Pageant Blue Argyle', 302, ['Silver Mink', 'Birch', 'Pageant Blue', 'Bluefin', 'Pageant Blue'], [2.48, 2.44, 3.79, 1.68, .11]],
            ['Pesto Argyle', 994, ['Pesto', 'Silver Mink', 'Black Coffee', 'Birch', 'Pesto'], [4.06, 2.44, 2.21, 1.68, .11]],
            ['Silver Mink Argyle', 5538, ['Silver Mink', 'Birch', 'Black Coffee', 'Skyway', 'Silver Mink'], [4.06, 2.44, 2.21, 1.68, .11]],
            ['Black Coffee Checks', 0, ['Black Coffee', 'Queens', 'Birch', 'Better Choco', 'Black Coffee'], [3.89, 2.27, 2.22, 2.01, .11]],
        ];
        try {
            foreach (['test' => 'Shared final', 'test-replay' => 'Draft', 'test-quantity' => 'Submitted',
                'test-yarn' => 'Sent to Yarn', 'test-qc' => 'With QC', 'test-share' => 'QC Complete'] as $name => $target) {
                $act('merchandising');
                $style = Style::query()->where('style_no', $name)->first();
                if ($style && $style->description !== self::MARKER) {
                    $this->warn("Skipped existing business style {$name}.");

                    continue;
                }
                if ($style) {
                    $this->line("{$name}: already created; preserved its current progress.");

                    continue;
                }
                DB::transaction(function () use ($act, $design, $flow, $name, $target, $groups, $materials, $unit, $buyer) {
                    $style = Style::create(['company_id' => 1, 'style_no' => $name,
                        'style_name' => 'TEST - VM DARLA ARTWORK LS O-NECK CARDIGAN', 'buyer_id' => $buyer, 'description' => self::MARKER]);
                    $sheet = $design->raiseForStyle((int) $style->getKey(), "{$name}: photo-format consumption workflow demonstration.");
                    $lines = [];
                    $quantities = [];
                    foreach ($groups as [$combo, $qty, $colours, $weights]) {
                        $quantities[YarnConsumptionSheet::quantityKey($combo, null, null)] = $qty;
                        foreach ($weights as $index => $weight) {
                            $lines[] = ['material_id' => $materials[$index === 4 ? 1 : 0], 'uom_id' => $unit,
                                'combo_name' => $combo, 'yarn_colour_name' => $colours[$index],
                                'yarn_colour_code' => chr(65 + $index),
                                'yarn_composition' => $index === 4 ? '100% Nylon' : '65% Recycled Polyester, 14% Acrylic, 10% Nylon, 8% Wool RWS, 3% Elastane',
                                'yarn_count' => $index === 4 ? '2/70D' : '1/12 Nm',
                                'consumption_per_unit' => $weight / 12, 'wastage_pct' => $index === 4 ? 20 : 10];
                        }
                    }
                    $act('design');
                    $sheet = $design->replaceLines($sheet, $lines, ['gauge_ply' => '7GG - 1+1+1 = 3PLY',
                        'yarn_type' => '65% Recycled Polyester / 14% Acrylic / 10% Nylon / 8% Wool / 3% Elastane',
                        'size_ratio' => 'XS / XXL', 'sheet_date' => now()->toDateString()]);
                    if ($target === 'Draft') {
                        return;
                    }
                    $sheet = $design->submit($sheet);
                    if ($target === 'Submitted') {
                        return;
                    }
                    $act('merchandising');
                    $po = strtoupper($name).'-CONSUMPTION';
                    $suppliers = $sheet->items()->get()->mapWithKeys(fn ($item) => [$item->getKey() => $item->material_id === $materials[1] ? 'HARNEST' : 'ELINE TEX'])->all();
                    $design->saveBreakdown($sheet, $po, now()->toDateString(), $quantities, $suppliers);
                    $design->approve($sheet);
                    $handover = $flow->send((int) $sheet->getKey(), $po);
                    if ($target === 'Sent to Yarn') {
                        return;
                    }
                    $act('yarn');
                    $receipts = collect($handover['snapshot']['lines'])->filter(fn ($line) => $line['pieces'] > 0)->map(fn ($line) => [
                        'source_item_id' => $line['source_item_id'], 'category' => 'Yarn', 'name' => $line['colour'],
                        'unit' => $line['unit'], 'received' => round($line['required_qty'], 5), 'lot_no' => 'TEST-LOT-01',
                    ])->values()->all();
                    $receipts[] = ['category' => 'Accessory', 'name' => 'Test cardigan buttons', 'unit' => 'PCS', 'received' => 500, 'lot_no' => 'TEST-BTN-01'];
                    $receipts[] = ['category' => 'Accessory', 'name' => 'Test main labels', 'unit' => 'PCS', 'received' => 7905, 'lot_no' => 'TEST-LABEL-01'];
                    $flow->receive($handover['id'], ['rows' => $receipts, 'remarks' => 'TEST challan; yarn and accessories received together.']);
                    if ($target === 'With QC') {
                        return;
                    }
                    $act('quality');
                    $qc = collect($receipts)->map(fn ($r, $index) => ['index' => $index,
                        'accepted' => $r['received'] - ($index === 0 ? 5 : 0), 'rejected' => $index === 0 ? 5 : 0])->all();
                    $flow->inspect($handover['id'], ['status' => 'Conditional', 'remarks' => 'TEST QC: colour, yarn count and accessory appearance checked. 5 lbs rejected on first lot.', 'rows' => $qc]);
                    if ($target === 'QC Complete') {
                        return;
                    }
                    $act('yarn');
                    $flow->share($handover['id']);
                });
                $this->info("{$name}: {$target}");
            }
        } finally {
            ActingContext::clearDatabaseBinding();
            ActingContext::reset();
        }

        return self::SUCCESS;
    }
}
