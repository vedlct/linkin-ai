<?php

namespace App\Models;

/**
 * One day's work on one floor.
 *
 * Recorded per shift, because a floor that runs three shifts and reports one
 * number a day cannot tell a bad shift from a bad machine.
 *
 * good_qty is not written here. The database generates it as produced minus
 * rejected — rework is output that passed this stage and goes back for a fix,
 * not output lost — and a figure the schema computes is not one an API should
 * be free to disagree with.
 */
class ProductionProgress extends BaseModel
{
    protected $table = 'production_progress';

    protected $primaryKey = 'progress_id';

    protected $fillable = [
        'po_id', 'prod_stage_id', 'plan_id', 'unit_id',
        'production_date', 'shift', 'produced_qty', 'rejected_qty',
        'rework_qty', 'manpower_count', 'machine_hours',
        'remarks', 'recorded_by',
    ];

    protected function casts(): array
    {
        return [
            'production_date' => 'date',
            'produced_qty' => 'decimal:2',
            'rejected_qty' => 'decimal:2',
            'rework_qty' => 'decimal:2',
            'good_qty' => 'decimal:2',
            'machine_hours' => 'decimal:2',
        ];
    }

    public function stage()
    {
        return $this->belongsTo(ProductionStage::class, 'prod_stage_id', 'prod_stage_id');
    }

    public function plan()
    {
        return $this->belongsTo(ProductionPlan::class, 'plan_id', 'plan_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }
}
