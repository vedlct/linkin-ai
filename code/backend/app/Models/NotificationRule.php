<?php

namespace App\Models;

/**
 * When to raise an alert, and who to tell.
 *
 * The thresholds are here rather than in the triggers because "warn at 75 per
 * cent of budget" and "warn fifteen days before a letter of credit expires" are
 * judgements that get tuned in use. Held as rows they are edited on a screen;
 * written into triggers they would need a release every time somebody wanted a
 * quieter inbox.
 *
 * event_key is what the triggers look themselves up by, so it is not editable:
 * renaming one would silently stop the alert it belongs to. What can be changed
 * is who is told, how loudly, at what threshold, and whether it fires at all.
 *
 * company_id NULL means the rule applies to both companies, which is how they
 * all start out.
 */
class NotificationRule extends BaseModel
{
    protected $table = 'notification_rules';

    protected $primaryKey = 'rule_id';

    public $timestamps = false;

    /**
     * event_key and company_id are absent deliberately. The first is the
     * trigger's handle on the rule; the second decides which company's triggers
     * find it. Changing either through this screen would move a rule rather
     * than tune it.
     */
    protected $fillable = [
        'event_name', 'notify_role_id', 'notify_creator',
        'notification_type', 'threshold_value', 'is_active', 'description',
    ];

    protected function casts(): array
    {
        return [
            'notify_creator' => 'boolean',
            'is_active' => 'boolean',
            'threshold_value' => 'decimal:2',
        ];
    }

    public function scopeActive($query)
    {
        return $query->where('is_active', 1);
    }

    public function notifyRole()
    {
        return $this->belongsTo(Role::class, 'notify_role_id', 'role_id');
    }
}
