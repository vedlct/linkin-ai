<?php

namespace App\Console\Commands;

use App\Support\ActingContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Take the demonstration records out, once the client's own data is in.
 *
 * Only what the demonstration seeds created, found by the identifiers those
 * seeds used: the four invented buyers, their orders and pre-bookings, the
 * demonstration styles and the sample rounds raised on them, the ten sample
 * machines and the capacity rows that went with them. Accounts, roles and
 * permissions are not touched, nor are uploaded buyer order files, nor anything
 * the master schedule import brought in.
 */
class RemoveDemoData extends Command
{
    protected $signature = 'erp:remove-demo-data {--force : Do not ask before deleting}';

    protected $description = 'Delete the demonstration buyers, orders, pre-bookings, styles, sample rounds, machines and capacity';

    private const BUYERS = ['BYR-001', 'BYR-002', 'BYR-003', 'BYR-004'];

    private const ORDERS = ['PO-2026-00001', 'PO-2026-00002', 'PO-2026-00003', 'PO-2026-00004'];

    private const BOOKINGS = ['PB-2026-0001', 'PB-2026-0002', 'PB-2026-0003', 'PB-2026-0004'];

    private const STYLES = [
        'ST-4410', 'ST-4411', 'ST-4412', 'ST-4413',
        'VMTAMMY-LS-ONECK', 'VMKEIRA-LS-BOAT', 'VMSALLY-24-POLO', 'JJXX-ALVA-CREW',
        'JJXX-MILA-CARDI', 'ONLY-RD-JAN-11', 'ONLY-RD-JAN-16', 'LB-CHALECO-02',
    ];

    private const MACHINES = [
        'KM-B-01', 'KM-B-02', 'KM-B-03', 'KM-B-04', 'KM-B-05', 'LM-B-01',
        'KM-D-01', 'KM-D-02', 'KM-D-03', 'LM-D-01',
    ];

    public function handle(): int
    {
        ActingContext::runAsConsole();

        $buyers = DB::table('buyers')->whereIn('buyer_code', self::BUYERS)->pluck('buyer_id')->all();
        $styles = DB::table('styles')
            ->whereIn('style_no', self::STYLES)
            ->orWhereIn('buyer_id', $buyers ?: [0])
            ->pluck('style_id')
            ->all();

        $plan = [
            'sample rounds' => DB::table('sample_rounds')->whereIn('style_id', $styles ?: [0])->orWhereIn('buyer_id', $buyers ?: [0]),
            'orders' => DB::table('purchase_orders')->whereNull('schedule_key')->where(fn ($q) => $q
                ->whereIn('buyer_id', $buyers ?: [0])
                ->orWhereIn('po_number', self::ORDERS)
                ->orWhereIn('style_id', $styles ?: [0])),
            'pre-bookings' => DB::table('pre_bookings')->whereNull('schedule_key')->where(fn ($q) => $q
                ->whereIn('buyer_id', $buyers ?: [0])
                ->orWhereIn('booking_no', self::BOOKINGS)),
            'machines' => DB::table('machines')->whereIn('machine_code', self::MACHINES),
            'capacity rows' => DB::table('machine_capacities')->where(fn ($q) => $q
                ->whereNull('remarks')
                ->orWhere('remarks', 'not like', 'Master schedule%')),
            'styles' => DB::table('styles')->whereIn('style_id', $styles ?: [0]),
            'buyers' => DB::table('buyers')->whereIn('buyer_id', $buyers ?: [0]),
        ];

        $this->table(['Demonstration records', 'How many'], collect($plan)
            ->map(fn ($query, $what) => [$what, (clone $query)->count()])
            ->values()
            ->all());

        if (collect($plan)->every(fn ($query) => (clone $query)->count() === 0)) {
            $this->info('There is no demonstration data left.');

            return self::SUCCESS;
        }

        if (! $this->option('force') && ! $this->confirm('Delete these for good?')) {
            $this->line('Nothing was deleted.');

            return self::SUCCESS;
        }

        // In this order: each table goes before the ones it points at. The
        // rows hanging off an order — its items, its history, its floor sheets —
        // go with it, by the foreign keys.
        DB::transaction(function () use ($plan) {
            foreach ($plan as $what => $query) {
                $deleted = $query->delete();
                $this->line("Deleted {$deleted} {$what}.");
            }
        });

        $this->info('Demonstration data removed. Accounts, roles and permissions were not touched.');

        return self::SUCCESS;
    }
}
