<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\CapacityAllocation;
use App\Models\Machine;
use App\Models\MachineCapacity;
use App\Models\PurchaseOrder;
use App\Models\StyleSam;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Carbon;

/**
 * Machine minutes, gauge by gauge and month by month.
 *
 * Capacity is planned per gauge because a machine serves one gauge and cannot
 * be re-pointed: twenty free machines at 12 gauge are no use to an order that
 * needs 7. So the pool is (unit, gauge, month), and an order books against the
 * pool that matches it.
 *
 * The arithmetic that matters is in the database. sp_allocate_capacity locks
 * the pool, works out the minutes needed from the quantity and the standard
 * allowed minutes, and refuses an allocation the month cannot take — unless
 * overbooking is switched on, in which case the month goes negative and says so
 * rather than pretending.
 *
 * What this class adds is the part above that: building a month's pool from the
 * machines that actually exist, finding the standard minutes for a style, and
 * releasing a booking without losing the fact that it was made.
 */
class CapacityService
{
    /**
     * Open a month for a gauge.
     *
     * The theoretical total is worked out from the machines, days, shifts and
     * minutes rather than typed, so a month cannot quietly be given more time
     * than the floor has. Efficiency is applied on top by the database — the
     * difference between what the machines could do and what can honestly be
     * promised.
     */
    public function openMonth(array $input): MachineCapacity
    {
        $companyId = ActingContext::companyId();
        $month = Carbon::parse($input['capacity_month'])->startOfMonth()->toDateString();

        $existing = MachineCapacity::query()
            ->where('unit_id', $input['unit_id'])
            ->where('gauge_id', $input['gauge_id'])
            ->where('prod_stage_id', $input['prod_stage_id'] ?? null)
            ->whereDate('capacity_month', $month)
            ->first();

        if ($existing) {
            throw new DomainRuleException(
                'That gauge already has a pool for this month. Revise it rather than opening a '
                .'second — two pools for one month would let the same minutes be sold twice.',
                'capacity_exists',
                409
            );
        }

        // Counted rather than asked for: a machine in maintenance is not
        // capacity, and a planner typing the number will not remember that.
        $machineCount = $input['machine_count'] ?? Machine::query()
            ->available()
            ->where('unit_id', $input['unit_id'])
            ->where('gauge_id', $input['gauge_id'])
            ->count();

        if ($machineCount < 1) {
            throw new DomainRuleException(
                'No running machine of that gauge is recorded at this unit, so the month has no '
                .'minutes in it. Add the machines first, or say how many to plan for.',
                'no_machines'
            );
        }

        $workingDays = $input['working_days'] ?? 26;
        $shifts = $input['shifts_per_day'] ?? 1;
        $minutesPerShift = $input['minutes_per_shift'] ?? 480;

        $capacity = new MachineCapacity;
        $capacity->fill([
            'unit_id' => $input['unit_id'],
            'gauge_id' => $input['gauge_id'],
            'prod_stage_id' => $input['prod_stage_id'] ?? null,
            'capacity_month' => $month,
            'machine_count' => $machineCount,
            'working_days' => $workingDays,
            'shifts_per_day' => $shifts,
            'minutes_per_shift' => $minutesPerShift,
            'efficiency_pct' => $input['efficiency_pct'] ?? 85,
            'total_minutes' => $machineCount * $workingDays * $shifts * $minutesPerShift,
            'remarks' => $input['remarks'] ?? null,
            'created_by' => ActingContext::userId(),
        ]);
        $capacity->company_id = $companyId;
        $capacity->save();

        return $capacity->refresh();
    }

    /**
     * Change what a month has in it.
     *
     * A shift added or a machine lost changes the pool, and the booked minutes
     * stay where they are — which is how a month that was comfortable becomes
     * overbooked without anybody booking anything.
     */
    public function reviseMonth(MachineCapacity $capacity, array $input): MachineCapacity
    {
        $machineCount = $input['machine_count'] ?? $capacity->machine_count;
        $workingDays = $input['working_days'] ?? $capacity->working_days;
        $shifts = $input['shifts_per_day'] ?? $capacity->shifts_per_day;
        $minutesPerShift = $input['minutes_per_shift'] ?? $capacity->minutes_per_shift;

        $capacity->forceFill([
            'machine_count' => $machineCount,
            'working_days' => $workingDays,
            'shifts_per_day' => $shifts,
            'minutes_per_shift' => $minutesPerShift,
            'efficiency_pct' => $input['efficiency_pct'] ?? $capacity->efficiency_pct,
            'total_minutes' => $machineCount * $workingDays * $shifts * $minutesPerShift,
            'remarks' => $input['remarks'] ?? $capacity->remarks,
        ])->save();

        return $capacity->refresh();
    }

    /**
     * Book an order onto a month.
     *
     * The standard minutes come from the style unless the caller states them,
     * because a planner who has to look the figure up will eventually type the
     * wrong one. Where the style has never been measured the caller must say so
     * explicitly — the client's own risk register notes that not every style has
     * a SAM yet, and guessing one silently would make the whole plan fiction.
     */
    public function allocate(array $input): CapacityAllocation
    {
        $capacity = MachineCapacity::query()->find($input['capacity_id']);

        if (! $capacity) {
            throw new DomainRuleException('No such capacity pool.', 'not_found', 404);
        }

        if (empty($input['po_id']) && empty($input['booking_id'])) {
            throw new DomainRuleException(
                'Minutes are booked by an order or by a pre-booking. An allocation belonging to '
                .'neither is time nobody is accountable for.',
                'source_required'
            );
        }

        $samMinutes = $input['sam_minutes'] ?? $this->samFor(
            $input['po_id'] ?? null,
            $capacity->prod_stage_id,
        );

        if ($samMinutes === null) {
            throw new DomainRuleException(
                'This style has no standard allowed minutes measured for that stage, so its '
                .'quantity cannot be turned into machine minutes. Measure it, or state the '
                .'minutes for this booking.',
                'no_sam'
            );
        }

        $result = StoredProcedure::callReturning('sp_allocate_capacity', [
            $capacity->getKey(),
            $input['po_id'] ?? null,
            $input['booking_id'] ?? null,
            $input['allocated_qty'],
            $samMinutes,
            ActingContext::userId(),
        ], ['allocation_id']);

        $allocation = CapacityAllocation::query()->findOrFail($result['allocation_id']);

        // The procedure writes what it must; the planning dates are the
        // planner's and are set here.
        if (! empty($input['planned_start_date']) || ! empty($input['planned_end_date'])) {
            $allocation->forceFill([
                'planned_start_date' => $input['planned_start_date'] ?? null,
                'planned_end_date' => $input['planned_end_date'] ?? null,
                'remarks' => $input['remarks'] ?? null,
            ])->save();
        }

        return $allocation->refresh();
    }

    /**
     * Give the minutes back.
     *
     * A released allocation keeps its row — the month has to remember it was
     * promised and to whom — and the trigger takes the minutes off the pool
     * because Released is not one of the statuses that hold.
     */
    public function setStatus(CapacityAllocation $allocation, string $status, ?string $reason): CapacityAllocation
    {
        if ($allocation->status === 'Completed' && $status !== 'Completed') {
            throw new DomainRuleException(
                'This booking has been worked. Its minutes are what the floor actually spent, '
                .'and that is not reopened.',
                'already_completed'
            );
        }

        $allocation->forceFill([
            'status' => $status,
            'remarks' => $reason ?? $allocation->remarks,
        ])->save();

        return $allocation->refresh();
    }

    /**
     * The standard minutes in force for an order's style at a stage.
     */
    private function samFor(?int $poId, ?int $stageId): ?float
    {
        if (! $poId || ! $stageId) {
            return null;
        }

        $styleId = PurchaseOrder::query()->whereKey($poId)->value('style_id');

        if (! $styleId) {
            return null;
        }

        $sam = StyleSam::query()
            ->where('style_id', $styleId)
            ->where('prod_stage_id', $stageId)
            ->current()
            ->orderByDesc('version_no')
            ->value('sam_minutes');

        return $sam === null ? null : (float) $sam;
    }
}
