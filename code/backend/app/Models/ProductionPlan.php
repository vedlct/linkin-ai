<?php

namespace App\Models;

/**
 * What a floor intends to make against one order.
 *
 * A plan is per stage: the same order is planned on knitting, then on linking,
 * then on finishing, and each floor has its own dates and its own machines.
 * produced_qty and completion_pct are kept by the database as progress is
 * recorded against the plan, so a floor never has to total its own sheets.
 */
class ProductionPlan extends BaseModel
{
    protected $table = 'production_plans';

    protected $primaryKey = 'plan_id';

    protected $fillable = [
        'po_id', 'prod_stage_id', 'unit_id', 'planned_qty',
        'planned_start_date', 'planned_end_date',
        'actual_start_date', 'actual_end_date',
        'machine_allocation', 'status', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'planned_qty' => 'decimal:2',
            'produced_qty' => 'decimal:2',
            'completion_pct' => 'decimal:2',
            'planned_start_date' => 'date',
            'planned_end_date' => 'date',
            'actual_start_date' => 'date',
            'actual_end_date' => 'date',
        ];
    }

    public function stage()
    {
        return $this->belongsTo(ProductionStage::class, 'prod_stage_id', 'prod_stage_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function progress()
    {
        return $this->hasMany(ProductionProgress::class, 'plan_id', 'plan_id');
    }
}
