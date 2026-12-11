<?php

namespace App\Services\MasterSchedule;

use App\Models\User;
use Illuminate\Database\Eloquent\Builder;

/**
 * Which orders are a merchandiser's own.
 *
 * Theirs when BYR NAME names them — the merchandiser after the dash, alone or
 * with a colleague (SHAFIQ/MIZAN), with or without a word in front (NOS
 * FAISAL) — or when they raised the order themselves. My PO and the PO list
 * both show a merchandiser their own orders by this one rule.
 */
class MyOrders
{
    /** The role whose people see only their own orders. */
    public const ROLE = 'merchandising_user';

    /** Whether this person sees only their own orders. */
    public static function appliesTo(?User $user): bool
    {
        return $user !== null && $user->role?->role_code === self::ROLE;
    }

    /** Narrow a query of purchase orders to this person's own. */
    public static function scope(Builder $query, ?User $user): Builder
    {
        $name = strtoupper(trim((string) $user?->full_name));
        // The name as one run of words in the merchandiser column, split on
        // spaces and slashes: /NAG/LITON/ within /NOS/NAG/LITON/.
        $words = '%/'.addcslashes(str_replace(' ', '/', $name), '%_\\').'/%';

        return $query->where(function ($q) use ($user, $name, $words) {
            $q->where('purchase_orders.created_by', $user?->user_id ?? 0);

            if ($name !== '') {
                $q->orWhereRaw(
                    "CONCAT('/', REPLACE(REPLACE(UPPER(TRIM(purchase_orders.merchandiser_name)), ' ', '/'), '//', '/'), '/') LIKE ?",
                    [$words]
                );
            }
        });
    }
}
