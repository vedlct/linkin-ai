<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * The minutes one gauge has in one month, at one unit.
 *
 * This is the pool an order books against, and the reason capacity is planned
 * per gauge: machines cannot be re-pointed, so free minutes at 12 gauge are no
 * help to an order needing 7.
 *
 * Three of the figures are generated and cannot be written. available_minutes
 * is the theoretical total after efficiency — what can honestly be promised
 * rather than what the machines could do if nothing ever went wrong.
 * free_minutes is that less what is booked, and it is allowed to go negative:
 * an overbooked month is a fact worth seeing, not an error to hide. booked
 * follows the allocations through a trigger.
 */
class MachineCapacity extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'machine_capacities';

    protected $primaryKey = 'capacity_id';

    protected $fillable = [
        'unit_id', 'gauge_id', 'prod_stage_id', 'capacity_month',
        'machine_count', 'working_days', 'shifts_per_day', 'minutes_per_shift',
        'efficiency_pct', 'total_minutes', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'capacity_month' => 'date',
            'efficiency_pct' => 'decimal:2',
            'utilisation_pct' => 'decimal:2',
        ];
    }

    /**
     * What a planner reads the month by.
     *
     * Overbooked is its own answer rather than a flavour of full: a month at
     * 100% is planned to the limit, and a month past it has promised time that
     * does not exist.
     *
     * Named loadState rather than load: Eloquent already has a load() for
     * eager-loading relations, and overriding it would silently break every
     * $capacity->load('gauge') in the application.
     */
    public function loadState(): string
    {
        $utilisation = (float) $this->utilisation_pct;

        return match (true) {
            (int) $this->free_minutes < 0 => 'Overbooked',
            $utilisation >= 95 => 'Full',
            $utilisation >= 75 => 'Tight',
            $utilisation > 0 => 'Open',
            default => 'Empty',
        };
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

    public function allocations()
    {
        return $this->hasMany(CapacityAllocation::class, 'capacity_id', 'capacity_id');
    }
}
