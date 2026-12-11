<?php

namespace App\Console\Commands;

use App\Exceptions\DomainRuleException;
use App\Models\User;
use App\Services\MasterSchedule\MasterScheduleImporter;
use App\Support\ActingContext;
use Illuminate\Console\Command;

/**
 * Bring the client's master schedule into the system.
 *
 * Safe to run again with each new version of the workbook: rows already
 * imported are updated, not added twice. Run it with --dry-run first to read
 * what it would do and how its totals compare with the workbook's own summary.
 */
class ImportMasterSchedule extends Command
{
    protected $signature = 'erp:import-master-schedule
                            {path : The MASTER SCHEDULE .xlsx workbook}
                            {--dry-run : Do everything, report it, then undo it}
                            {--months= : Only these month sheets, as 2026-01 or 2026-01,2026-02. Nothing else is touched}
                            {--as= : Email of the person the import is recorded against}';

    protected $description = 'Import the MASTER SCHEDULE workbook: orders, pre-bookings, buyers, machines, capacity and export summary';

    public function handle(MasterScheduleImporter $importer): int
    {
        ActingContext::runAsConsole();

        $user = null;

        if ($email = $this->option('as')) {
            $user = User::query()->where('email', $email)->first();

            if ($user === null) {
                $this->error("No user has the email {$email}.");

                return self::FAILURE;
            }
        }

        ActingContext::set($user, null, 'master-schedule-import');
        ActingContext::bindToDatabase();

        $path = (string) $this->argument('path');
        $dryRun = (bool) $this->option('dry-run');

        $months = null;

        if ($only = $this->option('months')) {
            $months = array_values(array_filter(array_map('trim', explode(',', (string) $only))));

            foreach ($months as $month) {
                if (! preg_match('/^\d{4}-\d{2}$/', $month)) {
                    $this->error("\"{$month}\" is not a month. Write it as 2026-01.");

                    return self::FAILURE;
                }
            }
        }

        try {
            $report = $importer->import($path, $dryRun, $user?->getKey(), basename($path), $months);
        } catch (DomainRuleException $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        } finally {
            ActingContext::clearDatabaseBinding();
        }

        $this->info("{$report['file']} — schedule dated ".($report['schedule_updated_at'] ?? 'unknown').', '.count($report['months']).' month sheets');

        $this->table(['What', 'How many'], collect($report['counts'])
            ->map(fn ($count, $what) => [str_replace('_', ' ', $what), number_format($count)])
            ->values()
            ->all());

        $this->line('Booked quantity and minutes against the ORDER BOOKING SUMMARY sheet:');
        $this->table(
            ['Month', 'Qty', 'Sheet says', 'Gap', 'Minutes', 'Sheet says', 'Gap'],
            array_map(fn ($m) => [
                substr($m['month'], 0, 7),
                number_format($m['qty']),
                $m['stated_qty'] === null ? '—' : number_format($m['stated_qty']),
                $m['qty_gap'] === null ? '—' : number_format($m['qty_gap']),
                number_format($m['minutes']),
                $m['stated_minutes'] === null ? '—' : number_format($m['stated_minutes']),
                $m['minutes_gap'] === null ? '—' : number_format($m['minutes_gap']),
            ], $report['reconciliation'])
        );

        if (! empty($report['capacity'])) {
            $this->line('Monthly capacity minutes worked out from the CAPACITY sheet:');
            $this->table(['Gauge group', 'Minutes', 'Summary sheet says', 'Gap'], array_map(fn ($c) => [
                $c['group'],
                number_format($c['monthly_minutes']),
                $c['stated_minutes'] === null ? '—' : number_format($c['stated_minutes']),
                $c['gap'] === null ? '—' : number_format($c['gap']),
            ], $report['capacity']));
        }

        if ($report['warning_count'] > 0) {
            $this->warn("{$report['warning_count']} rows need a look:");

            foreach (array_slice($report['warnings'], 0, 30) as $warning) {
                $this->line("  · {$warning}");
            }

            if ($report['warning_count'] > 30) {
                $this->line('  … and '.($report['warning_count'] - 30).' more, kept with import #'.$report['import_id'].'.');
            }
        }

        $dryRun
            ? $this->warn('Dry run: nothing was saved.')
            : $this->info("Imported. Recorded as import #{$report['import_id']}.");

        return self::SUCCESS;
    }
}
