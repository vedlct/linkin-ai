<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Laboratory results attached to a lot, an inspection or a swatch.
 *
 * overall_result is the lab's own summary and is stored rather than derived
 * from the parameters, because "Conditional Pass" is a judgement: every
 * parameter can be inside tolerance and the lot still be held, or one can be
 * marginally out and the lot passed with a note. Deriving it would throw that
 * judgement away.
 */
class YarnTestReport extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'yarn_test_reports';

    protected $primaryKey = 'report_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'report_no', 'batch_id', 'inspection_id', 'swatch_id', 'test_category',
        'tested_by', 'tested_at', 'overall_result', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'tested_at' => 'datetime',
        ];
    }

    public function batch()
    {
        return $this->belongsTo(YarnDeliveryBatch::class, 'batch_id', 'batch_id');
    }

    public function inspection()
    {
        return $this->belongsTo(YarnBatchInspection::class, 'inspection_id', 'inspection_id');
    }

    public function swatch()
    {
        return $this->belongsTo(SwatchCard::class, 'swatch_id', 'swatch_id');
    }

    public function parameters()
    {
        return $this->hasMany(YarnTestParameter::class, 'report_id', 'report_id');
    }

    public function testedBy()
    {
        return $this->belongsTo(User::class, 'tested_by', 'user_id');
    }
}
