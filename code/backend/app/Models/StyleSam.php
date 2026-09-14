<?php

namespace App\Models;

/**
 * Standard allowed minutes — how long one garment of a style takes at a stage.
 *
 * Without this the planner has no way to turn an order quantity into machine
 * minutes, which is the whole arithmetic of capacity planning. The client's own
 * risk register says these are not measured for every style yet, and an
 * allocation is only as accurate as the figure behind it — which is why the
 * figure used is copied onto each allocation rather than read through to here.
 *
 * Versioned like consumption: re-measuring a style raises a new version and
 * leaves the old one, so a booking made last season still says what it was
 * based on.
 */
class StyleSam extends BaseModel
{
    protected $table = 'style_sam';

    public $timestamps = false;

    protected $primaryKey = 'sam_id';

    protected $fillable = [
        'style_id', 'prod_stage_id', 'gauge_id', 'sam_minutes',
        'version_no', 'is_current', 'measured_by', 'measured_at', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'sam_minutes' => 'decimal:3',
            'is_current' => 'boolean',
            'measured_at' => 'date',
            'created_at' => 'datetime',
        ];
    }

    public function scopeCurrent($query)
    {
        return $query->where('is_current', 1);
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function productionStage()
    {
        return $this->belongsTo(ProductionStage::class, 'prod_stage_id', 'prod_stage_id');
    }

    public function measuredBy()
    {
        return $this->belongsTo(User::class, 'measured_by', 'user_id');
    }
}
