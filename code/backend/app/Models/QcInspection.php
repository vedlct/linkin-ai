<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * One inspection, whatever was inspected.
 *
 * A yarn lot, an accessories receipt, a day's knitting and a finished shipment
 * all sit in this one table, identified by subject_type and the matching key.
 * That is what lets the quality reports trend across the whole factory rather
 * than per department — the client's Rev 3 asks for "one inspection register",
 * and this is it.
 *
 * **The verdict is not typed.** An inspector records what they found — the
 * counts and the defect lines — and sp_record_qc_inspection decides Passed,
 * Passed With Rework or Failed from those against the checkpoint's limits. One
 * critical defect fails the lot whatever the limits say. This is deliberate and
 * it is the module's whole point: an inspector records findings, not
 * conclusions, so a lot cannot be passed that the numbers say should fail.
 *
 * The three severity counts follow the defect lines through a trigger, and
 * defect_rate_pct is generated from rejected against inspected. None of the
 * four is fillable.
 */
class QcInspection extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'qc_inspections';

    /** created_at only; an inspection records one moment. */
    public $timestamps = false;

    protected $primaryKey = 'inspection_id';

    /** What can still be looked at again rather than argued about. */
    public const OPEN = ['Pending', 'On Hold'];

    protected $fillable = [
        'inspection_no', 'checkpoint_id', 'inspection_stage', 'subject_type',
        'po_id', 'yarn_batch_id', 'store_receipt_id', 'progress_id', 'shipment_id',
        'prod_stage_id', 'unit_id', 'machine_id',
        'lot_qty', 'inspected_qty', 'passed_qty', 'rejected_qty', 'rework_qty',
        'reinspection_of', 'attempt_no', 'inspected_by', 'inspected_at', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'lot_qty' => 'decimal:2',
            'inspected_qty' => 'decimal:2',
            'passed_qty' => 'decimal:2',
            'rejected_qty' => 'decimal:2',
            'rework_qty' => 'decimal:2',
            'defect_rate_pct' => 'decimal:2',
            'inspected_at' => 'datetime',
            'approved_at' => 'datetime',
            'created_at' => 'datetime',
        ];
    }

    public function scopeFailed($query)
    {
        return $query->where('verdict', 'Failed');
    }

    /**
     * A failure that still stands.
     *
     * The same condition sp_release_shipment uses: a failure counts only while
     * nobody has released it on concession and no later re-inspection has
     * passed. Written here so a screen can show exactly what the shipment gate
     * will refuse on.
     */
    public function scopeStanding($query)
    {
        return $query->where('verdict', 'Failed')
            ->whereNull('approved_by')
            ->whereNotExists(function ($q) {
                $q->selectRaw('1')
                    ->from('qc_inspections as later')
                    ->whereColumn('later.reinspection_of', 'qc_inspections.inspection_id')
                    ->whereIn('later.verdict', ['Passed', 'Passed With Rework']);
            });
    }

    public function isDecided(): bool
    {
        return ! in_array($this->verdict, self::OPEN, true);
    }

    public function checkpoint()
    {
        return $this->belongsTo(QcCheckpoint::class, 'checkpoint_id', 'checkpoint_id');
    }

    public function defects()
    {
        return $this->hasMany(QcInspectionDefect::class, 'inspection_id', 'inspection_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function productionStage()
    {
        return $this->belongsTo(ProductionStage::class, 'prod_stage_id', 'prod_stage_id');
    }

    public function inspectedBy()
    {
        return $this->belongsTo(User::class, 'inspected_by', 'user_id');
    }

    /** Set only when a failed lot is released on concession. */
    public function approvedBy()
    {
        return $this->belongsTo(User::class, 'approved_by', 'user_id');
    }

    public function reinspectionOf()
    {
        return $this->belongsTo(QcInspection::class, 'reinspection_of', 'inspection_id');
    }
}
