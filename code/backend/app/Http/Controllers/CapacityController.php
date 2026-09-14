<?php

namespace App\Http\Controllers;

use App\Models\CapacityAllocation;
use App\Models\Machine;
use App\Models\MachineCapacity;
use App\Models\StyleSam;
use App\Services\CapacityService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Gauge-wise machine-minute planning.
 *
 * A planner asks one question — can we take this order in March? — and the
 * answer is a pool of minutes for one gauge at one unit in one month, less what
 * is already promised to other orders and to pre-bookings.
 *
 * Free minutes may be negative. An overbooked month is a fact a planner needs
 * rather than an error to suppress, so it is shown as its own state.
 */
class CapacityController extends Controller
{
    public function __construct(private readonly CapacityService $capacity) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'unit_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'from_month' => ['nullable', 'date'],
            'to_month' => ['nullable', 'date'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = MachineCapacity::query()
            ->with([
                'gauge:gauge_id,gauge_code',
                'unit:unit_id,unit_code,unit_name',
                'productionStage:prod_stage_id,stage_code',
            ])
            ->withCount(['allocations as holding_count' => fn ($q) => $q->holding()])
            ->when($filters['unit_id'] ?? null, fn ($q, $v) => $q->where('unit_id', $v))
            ->when($filters['gauge_id'] ?? null, fn ($q, $v) => $q->where('gauge_id', $v))
            ->when(
                $filters['from_month'] ?? null,
                fn ($q, $v) => $q->whereDate('capacity_month', '>=', Carbon::parse($v)->startOfMonth())
            )
            ->when(
                $filters['to_month'] ?? null,
                fn ($q, $v) => $q->whereDate('capacity_month', '<=', Carbon::parse($v)->startOfMonth())
            )
            ->orderBy('capacity_month')
            ->orderBy('gauge_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($c) => $this->pool($c))->values()
        );
    }

    /**
     * What the planning board opens on: the months ahead, and whether any of
     * them has been promised more than it has.
     */
    public function summaryTotals(): JsonResponse
    {
        $pools = MachineCapacity::query()
            ->whereDate('capacity_month', '>=', now()->startOfMonth())
            ->get();

        $load = ['Empty' => 0, 'Open' => 0, 'Tight' => 0, 'Full' => 0, 'Overbooked' => 0];

        foreach ($pools as $pool) {
            $load[$pool->loadState()]++;
        }

        return ApiResponse::ok([
            'months_planned' => $pools->count(),
            'available_minutes' => (int) $pools->sum('available_minutes'),
            'booked_minutes' => (int) $pools->sum('booked_minutes'),
            'free_minutes' => (int) $pools->sum('free_minutes'),
            'load' => $load,
            // Each of these is a month that has promised time it does not have.
            'overbooked_months' => $load['Overbooked'],
            'machines' => Machine::query()->available()->count(),
        ]);
    }

    public function show(int $id): JsonResponse
    {
        $capacity = MachineCapacity::query()
            ->with([
                'gauge:gauge_id,gauge_code',
                'unit:unit_id,unit_code,unit_name',
                'productionStage:prod_stage_id,stage_code',
                'allocations.order:po_id,po_number,buyer_id',
                'allocations.style:style_id,style_no',
                'allocations.createdBy:user_id,full_name',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->pool($capacity) + [
            'allocations' => $capacity->allocations->map(fn (CapacityAllocation $a) => [
                'id' => $a->allocation_id,
                'po_id' => $a->po_id,
                'po_number' => $a->order?->po_number,
                'booking_id' => $a->booking_id,
                'style_no' => $a->style?->style_no,
                'allocated_qty' => (float) $a->allocated_qty,
                // The figure the booking was worked out with, kept on the row so
                // a later re-measure does not rewrite it.
                'sam_minutes' => (float) $a->sam_minutes,
                'allocated_minutes' => (int) $a->allocated_minutes,
                'consumed_minutes' => (int) $a->consumed_minutes,
                'planned_start_date' => $a->planned_start_date?->toDateString(),
                'planned_end_date' => $a->planned_end_date?->toDateString(),
                'status' => $a->status,
                'holding' => in_array($a->status, CapacityAllocation::HOLDING, true),
                'booked_by' => $a->createdBy?->full_name,
                'remarks' => $a->remarks,
            ])->values(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'unit_id' => ['required', 'integer'],
            'gauge_id' => ['required', 'integer'],
            'capacity_month' => ['required', 'date'],
            'prod_stage_id' => ['nullable', 'integer'],
            'machine_count' => ['nullable', 'integer', 'min:1'],
            'working_days' => ['nullable', 'integer', 'min:1', 'max:31'],
            'shifts_per_day' => ['nullable', 'integer', 'min:1', 'max:3'],
            'minutes_per_shift' => ['nullable', 'integer', 'min:1', 'max:1440'],
            'efficiency_pct' => ['nullable', 'numeric', 'gt:0', 'max:200'],
            'remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $capacity = $this->capacity->openMonth($data);

        return ApiResponse::created($this->pool($capacity->load(['gauge', 'unit'])));
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'machine_count' => ['nullable', 'integer', 'min:0'],
            'working_days' => ['nullable', 'integer', 'min:1', 'max:31'],
            'shifts_per_day' => ['nullable', 'integer', 'min:1', 'max:3'],
            'minutes_per_shift' => ['nullable', 'integer', 'min:1', 'max:1440'],
            'efficiency_pct' => ['nullable', 'numeric', 'gt:0', 'max:200'],
            'remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $capacity = MachineCapacity::query()->findOrFail($id);

        $this->capacity->reviseMonth($capacity, $data);

        return ApiResponse::ok($this->pool(
            MachineCapacity::query()->with(['gauge', 'unit'])->findOrFail($id)
        ));
    }

    /**
     * Book an order onto a month.
     */
    public function allocate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'capacity_id' => ['required', 'integer'],
            'allocated_qty' => ['required', 'numeric', 'gt:0'],
            'po_id' => ['nullable', 'integer'],
            'booking_id' => ['nullable', 'integer'],
            'sam_minutes' => ['nullable', 'numeric', 'gt:0'],
            'planned_start_date' => ['nullable', 'date'],
            'planned_end_date' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $allocation = $this->capacity->allocate($data);

        return ApiResponse::created([
            'id' => $allocation->allocation_id,
            'capacity_id' => $allocation->capacity_id,
            'allocated_qty' => (float) $allocation->allocated_qty,
            'sam_minutes' => (float) $allocation->sam_minutes,
            'allocated_minutes' => (int) $allocation->allocated_minutes,
            'status' => $allocation->status,
        ]);
    }

    public function setAllocationStatus(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'status' => ['required', 'in:Tentative,Confirmed,In Progress,Completed,Released,Cancelled'],
            'reason' => ['nullable', 'string', 'max:255'],
        ]);

        $allocation = CapacityAllocation::query()->findOrFail($id);

        $this->capacity->setStatus($allocation, $data['status'], $data['reason'] ?? null);

        return ApiResponse::ok([
            'id' => $allocation->allocation_id,
            'status' => $allocation->refresh()->status,
        ]);
    }

    /** The machines a pool is built from. */
    public function machines(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'unit_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:20'],
        ]);

        $machines = Machine::query()
            ->with(['gauge:gauge_id,gauge_code', 'unit:unit_id,unit_code'])
            ->when($filters['unit_id'] ?? null, fn ($q, $v) => $q->where('unit_id', $v))
            ->when($filters['gauge_id'] ?? null, fn ($q, $v) => $q->where('gauge_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->orderBy('machine_code')
            ->get();

        return ApiResponse::ok($machines->map(fn (Machine $m) => [
            'id' => $m->machine_id,
            'code' => $m->machine_code,
            'name' => $m->machine_name,
            'gauge' => $m->gauge?->gauge_code,
            'gauge_id' => $m->gauge_id,
            'unit' => $m->unit?->unit_code,
            'unit_id' => $m->unit_id,
            'brand' => $m->brand,
            'status' => $m->status,
            'daily_minutes' => (int) $m->daily_minutes,
            'efficiency_pct' => (float) $m->efficiency_pct,
        ])->values());
    }

    /**
     * Standard allowed minutes by style — the figure that turns a quantity into
     * machine time, and the one the client's risk register says is not measured
     * everywhere yet.
     */
    public function standardMinutes(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'style_id' => ['nullable', 'integer'],
        ]);

        $rows = StyleSam::query()
            ->with(['style:style_id,style_no,style_name', 'productionStage:prod_stage_id,stage_code'])
            ->current()
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->orderBy('style_id')
            ->get();

        return ApiResponse::ok($rows->map(fn (StyleSam $s) => [
            'id' => $s->sam_id,
            'style_id' => $s->style_id,
            'style_no' => $s->style?->style_no,
            'stage' => $s->productionStage?->stage_code,
            'sam_minutes' => (float) $s->sam_minutes,
            'version_no' => (int) $s->version_no,
            'measured_at' => $s->measured_at?->toDateString(),
        ])->values());
    }

    private function pool(MachineCapacity $c): array
    {
        return [
            'id' => $c->capacity_id,
            'month' => $c->capacity_month?->toDateString(),
            'unit' => $c->unit?->unit_code,
            'unit_id' => $c->unit_id,
            'gauge' => $c->gauge?->gauge_code,
            'gauge_id' => $c->gauge_id,
            'stage' => $c->productionStage?->stage_code,
            'machine_count' => (int) $c->machine_count,
            'working_days' => (int) $c->working_days,
            'shifts_per_day' => (int) $c->shifts_per_day,
            'minutes_per_shift' => (int) $c->minutes_per_shift,
            'efficiency_pct' => (float) $c->efficiency_pct,
            'total_minutes' => (int) $c->total_minutes,
            // After efficiency: what can honestly be promised.
            'available_minutes' => (int) $c->available_minutes,
            'booked_minutes' => (int) $c->booked_minutes,
            // Negative where the month has been promised time it does not have.
            'free_minutes' => (int) $c->free_minutes,
            'utilisation_pct' => (float) $c->utilisation_pct,
            'load' => $c->loadState(),
            'holding_count' => $c->holding_count ?? null,
            'remarks' => $c->remarks,
        ];
    }
}
