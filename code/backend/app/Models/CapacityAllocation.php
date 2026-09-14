<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Minutes booked by one order — or one pre-booking — against one pool.
 *
 * Q4 is why a booking can hold minutes: capacity is promised to a buyer before
 * any firm order exists, and a planner who cannot see that promise will sell
 * the same month twice. The table refuses an allocation belonging to neither.
 *
 * sam_minutes is copied onto the row rather than read through to style_sam.
 * Re-measuring a style must not silently change what a booking made last season
 * was based on — the figure used is part of the booking.
 *
 * allocated_minutes is quantity times SAM rounded up, written by the procedure
 * that checks the pool can take it. Releasing capacity is a status change here,
 * never a deletion: the month has to remember it was promised.
 */
class CapacityAllocation extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'capacity_allocations';

    protected $primaryKey = 'allocation_id';

    /** Statuses that still hold minutes against the pool. */
    public const HOLDING = ['Tentative', 'Confirmed', 'In Progress'];

    protected $fillable = [
        'capacity_id', 'po_id', 'booking_id', 'style_id', 'plan_id',
        'allocated_qty', 'sam_minutes', 'allocated_minutes', 'consumed_minutes',
        'planned_start_date', 'planned_end_date', 'status', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'allocated_qty' => 'decimal:2',
            'sam_minutes' => 'decimal:3',
            'planned_start_date' => 'date',
            'planned_end_date' => 'date',
        ];
    }

    public function scopeHolding($query)
    {
        return $query->whereIn('status', self::HOLDING);
    }

    public function capacity()
    {
        return $this->belongsTo(MachineCapacity::class, 'capacity_id', 'capacity_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }
}
