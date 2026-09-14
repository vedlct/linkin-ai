<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A knitting machine, tied to one gauge.
 *
 * A machine serves one gauge and cannot be re-pointed at another, which is why
 * capacity is planned gauge by gauge rather than as one pool of minutes: twenty
 * free machines at 12 gauge are no use to an order that needs 7.
 *
 * daily_minutes and efficiency_pct describe what this machine can realistically
 * do. The month's pool is built from them rather than from a figure somebody
 * types, so a machine going into maintenance shows up in the plan.
 */
class Machine extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'machines';

    protected $primaryKey = 'machine_id';

    /** Machines that can be counted into a month's pool. */
    public const RUNNING = ['Running', 'Idle'];

    protected $fillable = [
        'unit_id', 'machine_code', 'machine_name', 'gauge_id', 'prod_stage_id',
        'brand', 'model', 'needle_count', 'installed_date', 'status',
        'daily_minutes', 'efficiency_pct', 'is_active', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'installed_date' => 'date',
            'efficiency_pct' => 'decimal:2',
            'is_active' => 'boolean',
        ];
    }

    public function scopeAvailable($query)
    {
        return $query->where('is_active', 1)->whereIn('status', self::RUNNING);
    }

    public function gauge()
    {
        return $this->belongsTo(Gauge::class, 'gauge_id', 'gauge_id');
    }

    public function unit()
    {
        return $this->belongsTo(ProductionUnit::class, 'unit_id', 'unit_id');
    }

    public function productionStage()
    {
        return $this->belongsTo(ProductionStage::class, 'prod_stage_id', 'prod_stage_id');
    }
}
