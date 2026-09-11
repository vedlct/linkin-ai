<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Rebuild the test database from the installer.
 *
 * Thirteen of the seventeen stored procedures issue their own START
 * TRANSACTION and COMMIT. MySQL does not nest transactions, so the moment a
 * test calls one of them the test's own wrapping transaction is committed and
 * the usual rollback-after-each-test isolation silently stops working —
 * leaving one test's data behind to confuse the next.
 *
 * Rather than pretend otherwise, the suite starts from a freshly installed
 * database and every test creates the data it needs. This command is what makes
 * that cheap.
 */
class ResetTestDatabase extends Command
{
    protected $signature = 'erp:reset-test-database
                            {--database= : The test database to rebuild; defaults to the configured one}
                            {--force : Skip the confirmation}';

    protected $description = 'Drop and reinstall the test database from the schema installer';

    public function handle(): int
    {
        $database = $this->option('database') ?: config('database.connections.mysql.database');

        // Everything below runs against the named database, never the one
        // .env points at unless they happen to be the same.
        config(['database.connections.mysql.database' => $database]);

        if (! str_ends_with($database, '_test')) {
            $this->error("Refusing to touch '{$database}': only databases whose name ends in _test may be reset.");

            return self::FAILURE;
        }

        $installer = base_path('../../database/dist/linkin_ai_erp_test.sql');

        if (! is_file($installer)) {
            $this->error("Installer not found at {$installer}. Run database/build.py first.");

            return self::FAILURE;
        }

        if (! $this->option('force') && ! $this->confirm("Drop and rebuild '{$database}'?", true)) {
            return self::SUCCESS;
        }

        // The installer creates its own database but does not drop it first, so
        // a rebuild over an existing one fails on the first CREATE TABLE.
        DB::connection('mysql')->statement("DROP DATABASE IF EXISTS `{$database}`");
        DB::purge('mysql');

        $config = config('database.connections.mysql');
        $mysql = $this->mysqlBinary();

        $command = sprintf(
            '%s --host=%s --port=%s --user=%s %s < %s',
            escapeshellarg($mysql),
            escapeshellarg((string) $config['host']),
            escapeshellarg((string) $config['port']),
            escapeshellarg((string) $config['username']),
            $config['password'] !== '' && $config['password'] !== null
                ? '--password='.escapeshellarg((string) $config['password'])
                : '',
            escapeshellarg($installer)
        );

        exec($command.' 2>&1', $output, $status);

        if ($status !== 0) {
            $this->error('The installer failed:');
            $this->line(implode("\n", array_slice($output, 0, 15)));

            return self::FAILURE;
        }

        $tables = DB::connection('mysql')->selectOne(
            'SELECT COUNT(*) AS n FROM information_schema.tables
              WHERE table_schema = ? AND table_type = ?',
            [$database, 'BASE TABLE']
        )->n;

        $this->info("Rebuilt '{$database}': {$tables} tables.");

        return self::SUCCESS;
    }

    private function mysqlBinary(): string
    {
        foreach ((array) config('erp.mysql_paths', []) as $candidate) {
            if (is_file($candidate)) {
                return $candidate;
            }
        }

        return 'mysql';
    }
}
