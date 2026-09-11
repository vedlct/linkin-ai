<?php

namespace App\Models;

/**
 * One move an order made through the workflow.
 *
 * Append-only: the database refuses to alter or delete these rows, so the
 * sequence an order actually passed through survives — including the moves that
 * were later reversed, which is exactly what a dispute needs.
 */
class PoWorkflowHistory extends BaseModel
{
    protected $table = 'po_workflow_history';

    protected $primaryKey = 'history_id';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['changed_at' => 'datetime'];
    }

    public function fromStatus()
    {
        return $this->belongsTo(PoStatus::class, 'from_status_id', 'status_id');
    }

    public function toStatus()
    {
        return $this->belongsTo(PoStatus::class, 'to_status_id', 'status_id');
    }

    public function changedBy()
    {
        return $this->belongsTo(User::class, 'changed_by', 'user_id');
    }
}
