<?php

namespace App\Models;

/**
 * One of the twenty workflow statuses. Global reference data: a status means
 * the same in both companies.
 */
class PoStatus extends BaseModel
{
    protected $table = 'po_statuses';

    protected $primaryKey = 'status_id';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['is_terminal' => 'boolean'];
    }

    public function stage()
    {
        return $this->belongsTo(PoStage::class, 'stage_id', 'stage_id');
    }
}
