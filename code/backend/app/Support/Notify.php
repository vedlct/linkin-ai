<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * An alert to the people a piece of work has just reached.
 *
 * Addressed to a role when a department takes something on — whoever holds the
 * job reads it — and to a person when work comes back to the one who sent it.
 * Never both on one row: the table's own rule.
 */
final class Notify
{
    public static function role(string $roleCode, string $title, string $message, string $link, ?int $poId = null, string $type = 'info'): void
    {
        $roleId = DB::table('roles')->where('role_code', $roleCode)->value('role_id');

        if ($roleId === null) {
            return;
        }

        self::write(['role_id' => $roleId], $title, $message, $link, $poId, $type);
    }

    public static function user(?int $userId, string $title, string $message, string $link, ?int $poId = null, string $type = 'info'): void
    {
        if ($userId === null) {
            return;
        }

        self::write(['user_id' => $userId], $title, $message, $link, $poId, $type);
    }

    private static function write(array $to, string $title, string $message, string $link, ?int $poId, string $type): void
    {
        DB::table('notifications')->insert($to + [
            // Either factory: the work follows the order, whichever company
            // the reader happens to be acting in.
            'company_id' => null,
            'title' => mb_substr($title, 0, 150),
            'message' => mb_substr($message, 0, 500),
            'notification_type' => $type,
            'category' => 'workflow',
            'entity_type' => $poId === null ? null : 'purchase_orders',
            'entity_id' => $poId,
            'link_url' => $link,
            'created_at' => now(),
        ]);
    }
}
