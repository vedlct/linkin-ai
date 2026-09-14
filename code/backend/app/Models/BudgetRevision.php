<?php

namespace App\Models;

/**
 * One move of a ceiling, with the figure before, the figure after and why.
 *
 * Q11 — GM Boss may raise or lower a budget at any time, but never silently.
 * sp_revise_budget writes this row first and the budget's own trigger refuses
 * the change unless it finds it, so a ceiling and its reason cannot come apart.
 */
class BudgetRevision extends BaseModel
{
    protected $table = 'budget_revisions';

    protected $primaryKey = 'revision_id';

    public $timestamps = false;

    protected function casts(): array
    {
        return [
            'previous_amount' => 'decimal:2',
            'new_amount' => 'decimal:2',
            'delta_amount' => 'decimal:2',
            'revised_at' => 'datetime',
        ];
    }

    public function budget()
    {
        return $this->belongsTo(Budget::class, 'budget_id', 'budget_id');
    }

    public function revisedBy()
    {
        return $this->belongsTo(User::class, 'revised_by', 'user_id');
    }
}
