<?php

namespace App\Models;

/**
 * One fault found in an inspection: which, how many, and where.
 *
 * Severity is copied from the defect type rather than read through it, so a
 * later reclassification — a fault the factory decides is major after all —
 * does not rewrite the verdicts of inspections already taken.
 *
 * responsible_stage_id is the floor the fault is attributed to, which is often
 * not the floor it was found on: a dropped stitch found at finishing belongs to
 * knitting, and a quality report that cannot say so tells the wrong floor to
 * improve.
 */
class QcInspectionDefect extends BaseModel
{
    protected $table = 'qc_inspection_defects';

    public $timestamps = false;

    protected $primaryKey = 'defect_id';

    protected $fillable = [
        'inspection_id', 'defect_type_id', 'defect_qty', 'severity', 'location',
        'colour_id', 'size_id', 'responsible_stage_id', 'action_taken', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'defect_qty' => 'decimal:2',
            'created_at' => 'datetime',
        ];
    }

    public function inspection()
    {
        return $this->belongsTo(QcInspection::class, 'inspection_id', 'inspection_id');
    }

    public function defectType()
    {
        return $this->belongsTo(DefectType::class, 'defect_type_id', 'defect_type_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function size()
    {
        return $this->belongsTo(Size::class, 'size_id', 'size_id');
    }

    /** The floor the fault is attributed to, not the one that found it. */
    public function responsibleStage()
    {
        return $this->belongsTo(ProductionStage::class, 'responsible_stage_id', 'prod_stage_id');
    }
}
