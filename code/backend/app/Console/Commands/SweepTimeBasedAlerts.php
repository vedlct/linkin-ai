<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * The two alerts no trigger can raise.
 *
 * Migration 029 gave every other event a trigger, which is right: an alert
 * written at the moment the thing happened cannot disagree with the fact behind
 * it. Two of the twelve rules are not about something happening, though — they
 * are about time passing:
 *
 *   lc.expiring           a letter of credit expires in N days
 *   requirement.uncovered material has been sitting unsourced
 *
 * Nothing changes in the database on the day a credit comes within fifteen days
 * of expiry, so there is nothing for a trigger to hang off. This sweep asks the
 * question instead, and is meant to run daily.
 *
 * It raises each alert once. A credit that is still expiring tomorrow does not
 * produce a second alert, because an inbox that repeats itself every morning is
 * an inbox people stop reading — which is the failure this whole mechanism
 * exists to prevent.
 */
class SweepTimeBasedAlerts extends Command
{
    protected $signature = 'notifications:sweep {--dry-run : Say what would be raised without raising it}';

    protected $description = 'Raise the alerts that depend on time passing rather than on an event';

    public function handle(): int
    {
        $dryRun = (bool) $this->option('dry-run');

        $raised = $this->sweepExpiringCredits($dryRun) + $this->sweepUncoveredRequirements($dryRun);

        $this->info($dryRun
            ? "{$raised} alert(s) would be raised."
            : "{$raised} alert(s) raised.");

        return self::SUCCESS;
    }

    /**
     * Letters of credit coming up to their expiry date.
     *
     * The number of days is the rule's threshold, not a constant here — that is
     * the whole reason thresholds are a table.
     */
    private function sweepExpiringCredits(bool $dryRun): int
    {
        $rule = $this->rule('lc.expiring');

        if (! $rule) {
            return 0;
        }

        $days = (int) ($rule->threshold_value ?? 15);
        $raised = 0;

        $credits = DB::table('letters_of_credit')
            ->whereNotNull('expiry_date')
            ->whereDate('expiry_date', '>=', now()->toDateString())
            ->whereDate('expiry_date', '<=', now()->addDays($days)->toDateString())
            ->whereNotIn('status', ['Closed', 'Cancelled', 'Expired'])
            ->get(['lc_id', 'company_id', 'lc_number', 'expiry_date', 'available_amount', 'currency_code']);

        foreach ($credits as $credit) {
            if ($this->alreadyRaised('letters_of_credit', $credit->lc_id, 'commercial')) {
                continue;
            }

            $daysLeft = (int) now()->startOfDay()->diffInDays($credit->expiry_date, false);

            $this->raise($dryRun, [
                'company_id' => $credit->company_id,
                'role_id' => $rule->notify_role_id,
                'title' => "Letter of credit {$credit->lc_number} expires in {$daysLeft} day(s)",
                'message' => trim("{$credit->currency_code} "
                    .number_format((float) $credit->available_amount, 2)
                    .' is still undrawn. A credit that expires with money on it has to be amended '
                    .'or the shipment brought forward.'),
                'notification_type' => $rule->notification_type,
                'category' => 'commercial',
                'entity_type' => 'letters_of_credit',
                'entity_id' => $credit->lc_id,
                'link_url' => '/commercial/letters-of-credit',
                // Worth nothing once the credit has expired; worth having in
                // the record until then.
                'expires_at' => $credit->expiry_date,
            ]);

            $raised++;
        }

        return $raised;
    }

    /**
     * Material nobody has ordered, with the date it is needed approaching.
     *
     * A requirement is uncovered the moment it is calculated, which is normal —
     * somebody has to go and buy it. What is worth an alert is one still
     * uncovered as its date comes up.
     */
    private function sweepUncoveredRequirements(bool $dryRun): int
    {
        $rule = $this->rule('requirement.uncovered');

        if (! $rule) {
            return 0;
        }

        // The threshold is days of warning here, as it is for a credit.
        $days = (int) ($rule->threshold_value ?? 21);
        $raised = 0;

        $requirements = DB::table('raw_material_requirements')
            ->where('uncovered_qty', '>', 0)
            ->whereNotNull('required_by_date')
            ->whereDate('required_by_date', '<=', now()->addDays($days)->toDateString())
            ->whereNotIn('status', ['Fulfilled', 'Cancelled'])
            ->get(['requirement_id', 'company_id', 'requirement_no', 'uncovered_qty', 'required_by_date']);

        foreach ($requirements as $requirement) {
            if ($this->alreadyRaised('raw_material_requirements', $requirement->requirement_id, 'sourcing')) {
                continue;
            }

            $this->raise($dryRun, [
                'company_id' => $requirement->company_id,
                'role_id' => $rule->notify_role_id,
                'title' => "Material still unsourced on {$requirement->requirement_no}",
                'message' => number_format((float) $requirement->uncovered_qty, 3)
                    .' is needed by '.$requirement->required_by_date
                    .' and nobody has ordered it.',
                'notification_type' => $rule->notification_type,
                'category' => 'sourcing',
                'entity_type' => 'raw_material_requirements',
                'entity_id' => $requirement->requirement_id,
                'link_url' => '/sourcing/requirements',
                'expires_at' => null,
            ]);

            $raised++;
        }

        return $raised;
    }

    /**
     * Has this already been said?
     *
     * Only unread alerts count. Once somebody has read and dismissed the
     * warning, a later sweep saying it again is a reminder rather than a
     * repetition — which is the right behaviour for something that is still
     * true and still unfixed.
     */
    private function alreadyRaised(string $entityType, int $entityId, string $category): bool
    {
        return DB::table('notifications')
            ->where('entity_type', $entityType)
            ->where('entity_id', $entityId)
            ->where('category', $category)
            ->where('is_read', 0)
            ->exists();
    }

    private function raise(bool $dryRun, array $notification): void
    {
        if ($dryRun) {
            $this->line('  would raise: '.$notification['title']);

            return;
        }

        DB::table('notifications')->insert($notification + ['created_at' => now()]);
    }

    private function rule(string $eventKey): ?object
    {
        return DB::table('notification_rules')
            ->where('event_key', $eventKey)
            ->where('is_active', 1)
            ->first();
    }
}
