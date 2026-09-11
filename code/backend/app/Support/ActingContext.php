<?php

namespace App\Support;

use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Who is acting, in which company, under which request.
 *
 * The database cannot see who is signed in, but its triggers write the acting
 * user, the request identifier and the origin address onto every audit row. It
 * reads them from MySQL session variables, so the API has to put them there at
 * the start of each request — see BindActingContext middleware.
 *
 * Holding this in one object rather than in the request means console commands
 * and queued jobs can establish the same context, and the company scope has a
 * single place to ask.
 */
final class ActingContext
{
    private static ?User $user = null;

    private static ?int $companyId = null;

    private static ?string $requestId = null;

    private static ?string $ip = null;

    private static bool $console = false;

    public static function set(?User $user, ?int $companyId, ?string $requestId = null, ?string $ip = null): void
    {
        self::$user = $user;
        self::$companyId = $companyId;
        self::$requestId = $requestId;
        self::$ip = $ip;
    }

    /**
     * Push the context down to MySQL so the audit triggers can attribute what
     * they write.
     *
     * Session variables live for the life of the connection, so this must run
     * on every request — a pooled connection may carry the previous request's
     * user otherwise.
     */
    public static function bindToDatabase(): void
    {
        DB::statement(
            'SET @app_user_id = ?, @app_request_id = ?, @app_ip = ?',
            [self::$user?->getKey(), self::$requestId, self::$ip]
        );
    }

    /**
     * Clear the variables so a connection handed to the next request cannot
     * attribute its writes to whoever used it last.
     */
    public static function clearDatabaseBinding(): void
    {
        DB::statement('SET @app_user_id = NULL, @app_request_id = NULL, @app_ip = NULL');
    }

    public static function user(): ?User
    {
        return self::$user;
    }

    public static function userId(): ?int
    {
        return self::$user?->getKey();
    }

    public static function companyId(): ?int
    {
        return self::$companyId;
    }

    public static function requestId(): ?string
    {
        return self::$requestId;
    }

    public static function ip(): ?string
    {
        return self::$ip;
    }

    public static function isConsole(): bool
    {
        return self::$console;
    }

    /**
     * Mark this as a console context, where the company scope stands aside.
     */
    public static function runAsConsole(): void
    {
        self::$console = true;
    }

    public static function reset(): void
    {
        self::$user = null;
        self::$companyId = null;
        self::$requestId = null;
        self::$ip = null;
        self::$console = false;
    }
}
