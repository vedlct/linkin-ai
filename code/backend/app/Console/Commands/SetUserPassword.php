<?php

namespace App\Console\Commands;

use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * Set a user's password.
 *
 * The demonstration data ships a deliberately unusable placeholder hash rather
 * than a working credential, so a fresh install has no way in until someone
 * chooses one. This is that step — for a developer standing an environment up,
 * and for the first item on the go-live checklist.
 */
class SetUserPassword extends Command
{
    protected $signature = 'erp:set-password
                            {email : The user to set a password for}
                            {password? : Omit to be prompted, which keeps it out of shell history}
                            {--all-demo : Set the same password on every demonstration account}';

    protected $description = "Set a user's password (replaces the placeholder that ships with demo data)";

    public function handle(): int
    {
        $password = $this->argument('password') ?: $this->secret('New password');

        if (strlen((string) $password) < 8) {
            $this->error('Use at least 8 characters.');

            return self::FAILURE;
        }

        $hash = Hash::make($password);

        if ($this->option('all-demo')) {
            // Unlocked and the failed count cleared, the same as the single-user
            // path below. Setting a password on an account that stays locked is
            // a trap: the person is told the password was set, tries it, and is
            // refused with a message about an administrator — who is them.
            $count = User::query()
                ->where('email', 'like', '%@linkin.ai')
                ->update([
                    'password_hash' => $hash,
                    'password_changed_at' => now(),
                    'failed_login_count' => 0,
                    'status' => DB::raw("IF(status = 'locked', 'active', status)"),
                ]);

            $this->info("Set the password on {$count} demonstration accounts, and unlocked any that were locked.");
            $this->warn('Demonstration accounts only. Never do this on a live database.');

            return self::SUCCESS;
        }

        $email = $this->argument('email');
        $user = User::query()->where('email', $email)->first();

        if (! $user) {
            $this->error("No user with the address {$email}.");

            return self::FAILURE;
        }

        $user->forceFill([
            'password_hash' => $hash,
            'password_changed_at' => now(),
            'failed_login_count' => 0,
            'status' => $user->status === 'locked' ? 'active' : $user->status,
            // Set from the console, not handed over by an administrator: the
            // demonstration accounts must sign straight in, not land on the
            // change-password screen.
            'must_change_password' => false,
        ])->save();

        $this->info("Password set for {$user->full_name} <{$email}>.");

        return self::SUCCESS;
    }
}
