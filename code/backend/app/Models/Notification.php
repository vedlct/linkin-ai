<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;

/**
 * One alert, addressed either to a person or to a role.
 *
 * Never both — the table's own check constraint enforces it, and the reason is
 * in migration 029: an approval request goes to the role that holds the
 * authority so it survives a change of staff, while the outcome goes back to
 * the individual who raised the document. An alert addressed to both would be
 * answered twice or by nobody.
 *
 * Nothing here is fillable. Every row is written by a database trigger at the
 * moment the thing it reports actually happened, which is the only way an alert
 * and the fact behind it cannot disagree.
 *
 * No global company scope: a row may be addressed to a role across both
 * companies (company_id NULL), so the boundary is applied by the `for` scope
 * along with the addressing, which is one question rather than two.
 */
class Notification extends BaseModel
{
    protected $table = 'notifications';

    protected $primaryKey = 'notification_id';

    /** created_at only; read_at is the other time that matters. */
    public $timestamps = false;

    protected function casts(): array
    {
        return [
            'is_read' => 'boolean',
            'read_at' => 'datetime',
            'created_at' => 'datetime',
            'expires_at' => 'datetime',
        ];
    }

    /**
     * What this person should see.
     *
     * Addressed to them, or to their role. Company-wide alerts are included
     * only for the company they are acting as; an alert with no company
     * (company_id NULL) belongs to both and is always included.
     *
     * Expired alerts drop out on their own date rather than being deleted —
     * "the letter of credit expires in fifteen days" is worth nothing on the
     * sixteenth day, but is worth having in the record.
     */
    public function scopeFor(Builder $query, int $userId, ?int $roleId, ?int $companyId): Builder
    {
        return $query
            ->where(function (Builder $addressed) use ($userId, $roleId) {
                $addressed->where('notifications.user_id', $userId);

                if ($roleId !== null) {
                    $addressed->orWhere('notifications.role_id', $roleId);
                }
            })
            ->where(function (Builder $scoped) use ($companyId) {
                $scoped->whereNull('notifications.company_id');

                if ($companyId !== null) {
                    $scoped->orWhere('notifications.company_id', $companyId);
                }
            })
            ->where(function (Builder $live) {
                $live->whereNull('notifications.expires_at')->orWhere('notifications.expires_at', '>', now());
            });
    }

    public function scopeUnread(Builder $query): Builder
    {
        return $query->where('is_read', 0);
    }

    public function user()
    {
        return $this->belongsTo(User::class, 'user_id', 'user_id');
    }

    public function role()
    {
        return $this->belongsTo(Role::class, 'role_id', 'role_id');
    }
}
