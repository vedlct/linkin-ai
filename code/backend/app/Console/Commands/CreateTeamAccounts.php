<?php

namespace App\Console\Commands;

use App\Support\ActingContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * Accounts for the people who run the factory.
 *
 * Two kinds. One per department that owns a role but has nobody in it — the
 * three floors, the production manager, the sample room and the planners, all
 * added with the roles in migration 059. And one per merchandiser the master
 * schedule names: the workbook writes who handles each order, "J&J(PREMIUM)-
 * SHAZAL", and those names are already on two and a half thousand orders, so
 * the account and the order find each other by name from the first sign-in.
 *
 * Run it again after a new workbook and it adds whoever is new and leaves
 * everyone else alone — including anyone whose password, role or name has been
 * changed since. An account is created once; after that it belongs to the
 * person, not to this command.
 */
class CreateTeamAccounts extends Command
{
    protected $signature = 'erp:create-team-accounts
                            {--password=12345678 : The password every new account is created with}
                            {--no-merchandisers : Only the department accounts}
                            {--dry-run : Show what would be created and create nothing}';

    protected $description = 'Create the department and merchandiser accounts named by the roles and the master schedule';

    /**
     * One account for each department the roles describe.
     *
     * @var array<int, array{0: string, 1: string, 2: string, 3: string, 4: string}>
     */
    private const DEPARTMENTS = [
        ['production_user', 'Production Manager', 'production@linkin.ai', 'Production', 'Production Manager'],
        ['knitting_user', 'Knitting In-charge', 'knitting@linkin.ai', 'Production', 'Knitting In-charge'],
        ['linking_user', 'Linking In-charge', 'linking@linkin.ai', 'Production', 'Linking In-charge'],
        ['finishing_user', 'Finishing In-charge', 'finishing@linkin.ai', 'Production', 'Finishing In-charge'],
        ['sample_user', 'Sample Room', 'sample@linkin.ai', 'Sample', 'Sample Room In-charge'],
        ['planning_user', 'Planning', 'planning@linkin.ai', 'Planning', 'Planning Executive'],
    ];

    /**
     * Words the schedule puts in front of a merchandiser's name that are not
     * part of it — a section marker the planners carried into the cell.
     */
    private const NOT_A_NAME = ['NOS', 'S1', 'MR', 'MD'];

    public function handle(): int
    {
        ActingContext::runAsConsole();

        $password = (string) $this->option('password');
        $dryRun = (bool) $this->option('dry-run');

        if (mb_strlen($password) < 8) {
            $this->error('The password must be at least 8 characters.');

            return self::FAILURE;
        }

        $roles = DB::table('roles')->pluck('role_id', 'role_code')->all();
        $missing = array_diff(array_column(self::DEPARTMENTS, 0), array_keys($roles));

        if ($missing !== []) {
            $this->error('These roles are not set up: '.implode(', ', $missing).'. Apply database migration 059 first.');

            return self::FAILURE;
        }

        $wanted = [];

        foreach (self::DEPARTMENTS as [$role, $name, $email, $department, $designation]) {
            $wanted[] = [
                'role_id' => $roles[$role],
                'role_code' => $role,
                'full_name' => $name,
                'email' => $email,
                'employee_code' => null,
                'department' => $department,
                'designation' => $designation,
            ];
        }

        if (! $this->option('no-merchandisers')) {
            foreach ($this->merchandisers() as $name => $orders) {
                $wanted[] = [
                    'role_id' => $roles['merchandising_user'],
                    'role_code' => 'merchandising_user',
                    'full_name' => $name,
                    'email' => $this->email($name),
                    'employee_code' => mb_substr('MER-'.mb_strtoupper(preg_replace('/[^A-Za-z]/', '', $name) ?? ''), 0, 30),
                    'department' => 'Merchandising',
                    'designation' => 'Merchandiser',
                    'orders' => $orders,
                ];
            }
        }

        $taken = DB::table('users')->pluck('email')->map(fn ($e) => mb_strtolower($e))->all();
        $codes = DB::table('users')->whereNotNull('employee_code')->pluck('employee_code')->all();
        $rows = [];
        $skipped = [];

        foreach ($wanted as $person) {
            if (in_array(mb_strtolower($person['email']), $taken, true)) {
                $skipped[] = $person['email'];

                continue;
            }

            $taken[] = mb_strtolower($person['email']);
            $rows[] = $person;
        }

        $this->table(
            ['Name', 'Email', 'Role', 'Department', 'Orders on the schedule'],
            array_map(fn (array $p) => [
                $p['full_name'], $p['email'], $p['role_code'], $p['department'],
                isset($p['orders']) ? number_format($p['orders']) : '—',
            ], $rows),
        );

        if ($skipped !== []) {
            $this->line('Already here, left alone: '.implode(', ', $skipped));
        }

        if ($rows === []) {
            $this->info('Every account already exists. Nothing to do.');

            return self::SUCCESS;
        }

        if ($dryRun) {
            $this->warn('Dry run: '.count($rows).' accounts would be created, and none were.');

            return self::SUCCESS;
        }

        $hash = Hash::make($password);
        $now = now();
        $admin = DB::table('users')->where('email', 'admin@linkin.ai')->value('user_id');

        // Both companies, Best Wool to sign in to: the floors, the sample room
        // and every merchandiser work across the group, and a user with no
        // company can sign in and then see nothing at all.
        $companies = DB::table('companies')->orderBy('company_id')->pluck('company_id')->all();

        DB::transaction(function () use ($rows, $hash, $now, $admin, $codes, $companies) {
            foreach ($rows as $person) {
                $code = $person['employee_code'];

                $userId = DB::table('users')->insertGetId([
                    'employee_code' => $code !== null && ! in_array($code, $codes, true) ? $code : null,
                    'full_name' => $person['full_name'],
                    'email' => $person['email'],
                    'password_hash' => $hash,
                    'role_id' => $person['role_id'],
                    'department' => $person['department'],
                    'designation' => $person['designation'],
                    'status' => 'active',
                    'created_by' => $admin,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);

                foreach ($companies as $i => $companyId) {
                    DB::table('user_companies')->insert([
                        'user_id' => $userId,
                        'company_id' => $companyId,
                        'is_default' => $i === 0 ? 1 : 0,
                        'granted_by' => $admin,
                        'granted_at' => $now,
                    ]);
                }
            }
        });

        $this->info(count($rows).' accounts created, all with the password you gave, in both companies.');
        $this->line('Everyone should change it at first sign-in: Administration → People, or the account menu.');

        return self::SUCCESS;
    }

    /**
     * The merchandisers the master schedule names, and how many orders each
     * one is handling.
     *
     * A cell holds one person — "Uzzal" — or two who share the buyer between
     * them — "Shafiq/Mizan" — and both of them get an account. "Nos Faisal" and
     * "S1 Faisal" are Faisal, twice, under a marker the planners keep in front
     * of the name.
     *
     * @return array<string, int>
     */
    private function merchandisers(): array
    {
        $people = [];

        $rows = DB::table('purchase_orders')
            ->whereNull('deleted_at')
            ->whereNotNull('merchandiser_name')
            ->groupBy('merchandiser_name')
            ->selectRaw('merchandiser_name, COUNT(*) AS orders')
            ->get();

        foreach ($rows as $row) {
            foreach (explode('/', $row->merchandiser_name) as $part) {
                $name = $this->personName($part);

                if ($name === null) {
                    continue;
                }

                $people[$name] = ($people[$name] ?? 0) + (int) $row->orders;
            }
        }

        // A name that appears on a handful of orders is as real as one on three
        // hundred; the order is for reading, not for choosing.
        arsort($people);

        return $people;
    }

    private function personName(string $written): ?string
    {
        $words = preg_split('/\s+/', trim($written)) ?: [];
        $words = array_values(array_filter(
            $words,
            fn (string $word) => $word !== '' && ! in_array(mb_strtoupper(rtrim($word, '.')), self::NOT_A_NAME, true),
        ));

        if ($words === []) {
            return null;
        }

        $name = implode(' ', $words);

        return preg_match('/^[A-Za-z][A-Za-z .-]*$/', $name) ? $name : null;
    }

    /** "Nag Liton" => nagliton@linkin.ai. */
    private function email(string $name): string
    {
        $local = mb_strtolower(preg_replace('/[^A-Za-z]/', '', $name) ?? '');

        return $local.'@linkin.ai';
    }
}
