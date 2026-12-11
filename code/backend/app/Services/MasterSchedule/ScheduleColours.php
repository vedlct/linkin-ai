<?php

namespace App\Services\MasterSchedule;

use App\Models\PurchaseOrder;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * The row colours of the master schedule, and who may paint which.
 *
 * The sheet's key, printed above every month:
 *   GREEN  follow up needed · GREY pre-booking · YELLOW new insert ·
 *   BLUE   amendment + comments · RED cancelled · red lettering awareness.
 *
 * A merchandiser's order goes up yellow when it is sent; they may turn it blue
 * when there is a correction or a comment on it, and nothing else. Management,
 * the GM and the administrator use every colour. When any of them changes a
 * row's colour, the merchandiser and the departments are told; when a
 * merchandiser does, the GM, the administrator and management are.
 */
final class ScheduleColours
{
    /** The colours a merchandiser may put on their own rows. */
    public const MERCHANDISER = ['new-insert', 'amendment'];

    public const ALL = ['follow-up', 'pre-booking', 'new-insert', 'amendment', 'cancelled'];

    /** How a colour reads in a notification. */
    private const SAID = [
        'follow-up' => 'GREEN — follow up needed',
        'pre-booking' => 'GREY — pre-booking',
        'new-insert' => 'YELLOW — new insert',
        'amendment' => 'BLUE — amendment + comments',
        'cancelled' => 'RED — cancelled',
    ];

    /** The roles that paint any colour: the GM, the administrator, management. */
    private const MANAGERS = ['super_admin', 'gm_boss', 'management_user'];

    public static function roleOf(?User $user): ?string
    {
        if ($user === null) {
            return null;
        }

        return DB::table('roles')->where('role_id', $user->role_id)->value('role_code');
    }

    /** Whether this person may use every colour and the red lettering. */
    public static function usesEvery(?User $user): bool
    {
        return $user === null
            || ScheduleApprovals::keepsTheSchedule($user)
            || in_array(self::roleOf($user), self::MANAGERS, true);
    }

    /** The colours this person may choose, or none. */
    public static function allowedFor(?User $user): array
    {
        if (self::usesEvery($user)) {
            return self::ALL;
        }

        return $user->canWriteModule('merchandise') ? self::MERCHANDISER : [];
    }

    /**
     * Tell the people who should know that a row's colour, or its lettering,
     * changed. Nothing is said when nothing changed.
     */
    public static function tell(PurchaseOrder $order, ?string $was, ?string $now, bool $wasAware, bool $nowAware, ?int $userId): void
    {
        $parts = [];

        if ($was !== $now) {
            $parts[] = $now === null ? 'took the colour off' : 'marked it '.(self::SAID[$now] ?? $now);
        }

        if ($wasAware !== $nowAware) {
            $parts[] = $nowAware ? 'turned on the red lettering — awareness' : 'took the red lettering off';
        }

        if ($parts === [] || $userId === null) {
            return;
        }

        $user = User::query()->find($userId);
        $role = self::roleOf($user);
        $message = ScheduleApprovals::nameOf($userId).' '.implode(' and ', $parts).' on '.ScheduleApprovals::orderName($order).'.';
        $title = $now !== null && $was !== $now ? 'Row colour: '.strtok(self::SAID[$now] ?? $now, ' ') : 'Row on the master schedule';

        $roles = DB::table('roles')->pluck('role_id', 'role_code');
        $send = [];

        if (self::usesEvery($user)) {
            // The order's merchandiser, by name where the order knows them.
            $creator = $order->created_by !== null && (int) $order->created_by !== $userId ? (int) $order->created_by : null;

            foreach ($roles as $code => $roleId) {
                if (in_array($code, self::MANAGERS, true) || $code === $role) {
                    continue;
                }

                // With a merchandiser named, they are told themselves rather than every merchandiser.
                if ($code === 'merchandising_user' && $order->created_by !== null) {
                    continue;
                }

                $send[] = ['role_id' => $roleId, 'user_id' => null];
            }

            if ($creator !== null) {
                $send[] = ['role_id' => null, 'user_id' => $creator];
            }
        } else {
            foreach (self::MANAGERS as $code) {
                if (isset($roles[$code])) {
                    $send[] = ['role_id' => $roles[$code], 'user_id' => null];
                }
            }
        }

        foreach ($send as $to) {
            DB::table('notifications')->insert($to + [
                'company_id' => null,
                'title' => mb_substr($title, 0, 150),
                'message' => mb_substr($message, 0, 500),
                'notification_type' => $now === 'cancelled' || ($nowAware && ! $wasAware) ? 'danger' : 'info',
                'category' => 'schedule',
                'entity_type' => 'purchase_orders',
                'entity_id' => $order->po_id,
                'link_url' => '/master-schedule',
                'created_at' => now(),
            ]);
        }
    }
}
