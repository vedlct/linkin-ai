<?php

namespace App\Http\Controllers;

use App\Exceptions\DomainRuleException;
use App\Models\ProductionPlan;
use App\Models\PurchaseOrder;
use App\Models\ProductionProgress;
use App\Models\ProductionStage;
use App\Models\StoreIssue;
use App\Models\StoreRequisition;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The factory floors.
 *
 * Knitting, linking and finishing are three passes over the same order, and
 * they keep the same four kinds of record: what the floor plans to make, what
 * it made yesterday, what it has asked the store for, and what the store gave
 * it. Every one of them is filtered by stage, which is the only thing that
 * differs between the three screens.
 *
 * The floors were built as screens first, keeping their sheets in the browser.
 * That was fine for showing the client the shape of the thing and useless for
 * running on: the knitting supervisor's requisition was invisible to the store
 * that had to fill it, and a merchandiser asking how far an order had got was
 * asking a machine that had never been told.
 *
 * WHAT THE DATABASE DOES, AND THIS DOES NOT
 *
 * A plan's produced quantity and its percentage complete are rolled up by
 * triggers as progress is recorded against it. Nothing here totals anything,
 * and a floor that corrects yesterday's figure sees the plan follow it.
 */
class ProductionController extends Controller
{
    /** The floors, in the order an order passes through them. */
    public function stages(): JsonResponse
    {
        return ApiResponse::ok(
            ProductionStage::query()
                ->orderBy('sequence_order')
                ->get(['prod_stage_id as id', 'stage_code as code', 'stage_name as name', 'sequence_order'])
        );
    }

    // ------------------------------------------------------------ the plan

    public function plans(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'stage' => ['nullable', 'string', 'max:20'],
            'po_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:20'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = ProductionPlan::query()
            ->with(['stage:prod_stage_id,stage_code,stage_name', 'order:po_id,po_number,buyer_id,order_qty'])
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->whereHas('stage', fn ($s) => $s->where('stage_code', $v)))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->orderByDesc('plan_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (ProductionPlan $p) => $this->planOf($p))->values()
        );
    }

    public function storePlan(Request $request): JsonResponse
    {
        $data = $request->validate([
            'po_id' => ['required', 'integer', 'exists:purchase_orders,po_id'],
            'stage' => ['required', 'string', 'max:20'],
            'unit_id' => ['nullable', 'integer'],
            'planned_qty' => ['required', 'numeric', 'min:0.01'],
            'planned_start_date' => ['nullable', 'date'],
            'planned_end_date' => ['nullable', 'date', 'after_or_equal:planned_start_date'],
            'machine_allocation' => ['nullable', 'string', 'max:150'],
            'status' => ['nullable', 'in:Planned,In Progress,Completed,On Hold,Cancelled'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $stageId = $this->stageId($data['stage']);

        // One plan per order per floor — the database says so, and it is right:
        // an order is planned once on knitting, once on linking, once on
        // finishing. Said here so the answer is a sentence rather than a
        // duplicate-key error, and so it says what to do instead.
        $existing = ProductionPlan::query()
            ->where('po_id', $data['po_id'])
            ->where('prod_stage_id', $stageId)
            ->value('plan_id');

        if ($existing !== null) {
            throw new DomainRuleException(
                "This order already has a {$data['stage']} plan. Open plan #{$existing} and change it.",
                'plan_already_exists',
                409,
            );
        }

        $plan = ProductionPlan::query()->create([
            'po_id' => $data['po_id'],
            'prod_stage_id' => $stageId,
            'unit_id' => $data['unit_id'] ?? null,
            'planned_qty' => $data['planned_qty'],
            'planned_start_date' => $data['planned_start_date'] ?? null,
            'planned_end_date' => $data['planned_end_date'] ?? null,
            'machine_allocation' => $data['machine_allocation'] ?? null,
            'status' => $data['status'] ?? 'Planned',
            'remarks' => $data['remarks'] ?? null,
            'created_by' => ActingContext::user()?->getKey(),
        ]);

        return ApiResponse::created($this->planOf($plan->fresh(['stage', 'order'])));
    }

    public function updatePlan(int $id, Request $request): JsonResponse
    {
        $plan = ProductionPlan::query()->findOrFail($id);

        $data = $request->validate([
            'planned_qty' => ['sometimes', 'numeric', 'min:0.01'],
            'unit_id' => ['nullable', 'integer'],
            'planned_start_date' => ['nullable', 'date'],
            'planned_end_date' => ['nullable', 'date'],
            'actual_start_date' => ['nullable', 'date'],
            'actual_end_date' => ['nullable', 'date'],
            'machine_allocation' => ['nullable', 'string', 'max:150'],
            'status' => ['sometimes', 'in:Planned,In Progress,Completed,On Hold,Cancelled'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        // produced_qty and completion_pct belong to the database, which keeps
        // them from the progress recorded against this plan. Anything sent for
        // them is ignored rather than obeyed.
        $plan->fill($data)->save();

        return ApiResponse::ok($this->planOf($plan->fresh(['stage', 'order'])));
    }

    // -------------------------------------------------------- the day's work

    public function progress(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'stage' => ['nullable', 'string', 'max:20'],
            'po_id' => ['nullable', 'integer'],
            'plan_id' => ['nullable', 'integer'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = ProductionProgress::query()
            ->with(['stage:prod_stage_id,stage_code,stage_name', 'order:po_id,po_number'])
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->whereHas('stage', fn ($s) => $s->where('stage_code', $v)))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            ->when($filters['plan_id'] ?? null, fn ($q, $v) => $q->where('plan_id', $v))
            ->when($filters['from'] ?? null, fn ($q, $v) => $q->whereDate('production_date', '>=', $v))
            ->when($filters['to'] ?? null, fn ($q, $v) => $q->whereDate('production_date', '<=', $v))
            ->orderByDesc('production_date')
            ->orderByDesc('progress_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (ProductionProgress $p) => $this->progressOf($p))->values()
        );
    }

    public function recordProgress(Request $request): JsonResponse
    {
        $data = $request->validate([
            'po_id' => ['required', 'integer', 'exists:purchase_orders,po_id'],
            'stage' => ['required', 'string', 'max:20'],
            'plan_id' => ['nullable', 'integer', 'exists:production_plans,plan_id'],
            'unit_id' => ['nullable', 'integer'],
            'production_date' => ['required', 'date'],
            'shift' => ['nullable', 'in:A,B,C,General'],
            'produced_qty' => ['required', 'numeric', 'min:0'],
            'rejected_qty' => ['nullable', 'numeric', 'min:0'],
            'rework_qty' => ['nullable', 'numeric', 'min:0'],
            'manpower_count' => ['nullable', 'integer', 'min:0'],
            'machine_hours' => ['nullable', 'numeric', 'min:0'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $produced = (float) $data['produced_qty'];
        $rejected = (float) ($data['rejected_qty'] ?? 0);
        $rework = (float) ($data['rework_qty'] ?? 0);

        // Rejected and rework are what happened to the pieces made: one
        // scrapped, one going back for a fix. Between them they cannot come to
        // more than the day produced, and a sheet that says they do is a slip
        // of the pen worth catching before it reaches a report.
        if ($rejected + $rework > $produced) {
            throw new DomainRuleException(
                'More pieces were rejected or sent for rework than were made that day.',
                'progress_does_not_add_up',
            );
        }

        $stageId = $this->stageId($data['stage']);
        $shift = $data['shift'] ?? 'General';

        // One entry per order, floor, day and shift — the database says so, and
        // it is right: a shift reports once. A floor correcting yesterday
        // changes the entry rather than adding a second, and the plan follows
        // it, so the answer here names the one to change.
        $already = ProductionProgress::query()
            ->where('po_id', $data['po_id'])
            ->where('prod_stage_id', $stageId)
            ->whereDate('production_date', $data['production_date'])
            ->where('shift', $shift)
            ->value('progress_id');

        if ($already !== null) {
            throw new DomainRuleException(
                "That shift has already been reported. Change entry #{$already} instead of adding a second.",
                'day_already_reported',
                409,
            );
        }

        $progress = ProductionProgress::query()->create([
            'po_id' => $data['po_id'],
            'prod_stage_id' => $stageId,
            'plan_id' => $data['plan_id'] ?? null,
            // A sheet that does not name the factory is the order's factory's.
            // Left empty, the day's output would be missing from the BWSL / DISL
            // production summary, which reads output by unit.
            'unit_id' => $data['unit_id']
                ?? PurchaseOrder::query()->withoutGlobalScopes()->whereKey($data['po_id'])->value('production_unit_id'),
            'production_date' => $data['production_date'],
            'shift' => $shift,
            'produced_qty' => $produced,
            'rejected_qty' => $rejected,
            'rework_qty' => $rework,
            // good_qty is generated by the database as produced minus
            // rejected. Writing it here would be a second opinion.
            'manpower_count' => $data['manpower_count'] ?? null,
            'machine_hours' => $data['machine_hours'] ?? null,
            'remarks' => $data['remarks'] ?? null,
            'recorded_by' => ActingContext::user()?->getKey(),
        ]);

        return ApiResponse::created($this->progressOf($progress->fresh(['stage', 'order'])));
    }

    /**
     * Correct a day already reported.
     *
     * The floor writes its sheet at the end of a shift and the office finds the
     * mistake the next morning. The plan's totals follow, because the database
     * rolls them up from these rows rather than from what was sent.
     */
    public function updateProgress(int $id, Request $request): JsonResponse
    {
        $progress = ProductionProgress::query()->findOrFail($id);

        $data = $request->validate([
            'produced_qty' => ['sometimes', 'numeric', 'min:0'],
            'rejected_qty' => ['sometimes', 'numeric', 'min:0'],
            'rework_qty' => ['sometimes', 'numeric', 'min:0'],
            'manpower_count' => ['nullable', 'integer', 'min:0'],
            'machine_hours' => ['nullable', 'numeric', 'min:0'],
            'plan_id' => ['nullable', 'integer', 'exists:production_plans,plan_id'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $produced = (float) ($data['produced_qty'] ?? $progress->produced_qty);
        $rejected = (float) ($data['rejected_qty'] ?? $progress->rejected_qty);
        $rework = (float) ($data['rework_qty'] ?? $progress->rework_qty);

        if ($rejected + $rework > $produced) {
            throw new DomainRuleException(
                'More pieces were rejected or sent for rework than were made that day.',
                'progress_does_not_add_up',
            );
        }

        $progress->fill($data)->save();

        return ApiResponse::ok($this->progressOf($progress->fresh(['stage', 'order'])));
    }

    // ------------------------------------------- what the floor asked the store for

    public function requisitions(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'stage' => ['nullable', 'string', 'max:20'],
            'status' => ['nullable', 'string', 'max:20'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = StoreRequisition::query()
            // The order number, because that is what a floor reads its own
            // requisitions by — not the id the store keeps them under.
            ->with(['order:po_id,po_number', 'requestedBy:user_id,full_name'])
            ->withCount('lines')
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->where('requesting_stage', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->orderByDesc('requisition_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (StoreRequisition $r) => [
                'requisition_id' => $r->requisition_id,
                'requisition_no' => $r->requisition_no,
                'po_id' => $r->po_id,
                'po_number' => $r->order?->po_number,
                'requested_by' => $r->requestedBy?->full_name,
                'line_count' => $r->lines_count,
                'stage' => $r->requesting_stage,
                'required_by_date' => optional($r->required_by_date)->toDateString() ?? $r->required_by_date,
                'status' => $r->status,
                'requested_at' => $r->requested_at,
                'remarks' => $r->remarks,
            ])->values()
        );
    }

    public function createRequisition(Request $request): JsonResponse
    {
        $data = $request->validate([
            // Required, because the store has to know which order the
            // materials are for before it can pick them.
            'po_id' => ['required', 'integer', 'exists:purchase_orders,po_id'],
            'stage' => ['required', 'in:Knitting,Linking,Finishing,Packing'],
            'required_by_date' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $requisition = StoreRequisition::query()->create([
            'company_id' => ActingContext::companyId(),
            'requisition_no' => $this->nextRequisitionNo($data['stage']),
            'po_id' => $data['po_id'],
            'requesting_stage' => $data['stage'],
            'required_by_date' => $data['required_by_date'] ?? null,
            'status' => 'Pending',
            'requested_by' => ActingContext::user()?->getKey(),
            'requested_at' => now(),
            'remarks' => $data['remarks'] ?? null,
        ]);

        return ApiResponse::created([
            'requisition_id' => $requisition->requisition_id,
            'requisition_no' => $requisition->requisition_no,
            'stage' => $requisition->requesting_stage,
            'status' => $requisition->status,
        ]);
    }

    // --------------------------------------------------- what the store gave it

    public function issues(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'stage' => ['nullable', 'string', 'max:20'],
            'status' => ['nullable', 'string', 'max:20'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = StoreIssue::query()
            ->with(['order:po_id,po_number', 'requisition:requisition_id,requisition_no'])
            ->withCount('lines')
            ->when($filters['stage'] ?? null, fn ($q, $v) => $q->where('to_stage', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->orderByDesc('issue_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (StoreIssue $i) => [
                'issue_id' => $i->issue_id,
                'issue_no' => $i->issue_no,
                'requisition_id' => $i->requisition_id,
                'requisition_no' => $i->requisition?->requisition_no,
                'po_id' => $i->po_id,
                'po_number' => $i->order?->po_number,
                'line_count' => $i->lines_count,
                'stage' => $i->to_stage,
                'issue_date' => optional($i->issue_date)->toDateString() ?? $i->issue_date,
                'received_by_name' => $i->received_by_name,
                'status' => $i->status,
                'remarks' => $i->remarks,
            ])->values()
        );
    }

    // ---------------------------------------------------------------- pieces

    private function stageId(string $code): int
    {
        $id = ProductionStage::query()->where('stage_code', $code)->value('prod_stage_id');

        if ($id === null) {
            throw new DomainRuleException(
                "There is no production floor called \"{$code}\".",
                'unknown_stage',
            );
        }

        return (int) $id;
    }

    /**
     * The next number for a floor's requisitions.
     *
     * Per stage and per company, so knitting and linking do not share a run and
     * one company's numbering says nothing about the other's.
     */
    private function nextRequisitionNo(string $stage): string
    {
        $prefix = 'REQ-'.mb_strtoupper(mb_substr($stage, 0, 2)).'-';

        $last = DB::table('store_requisitions')
            ->where('company_id', ActingContext::companyId())
            ->where('requisition_no', 'like', $prefix.'%')
            ->orderByDesc('requisition_id')
            ->value('requisition_no');

        $next = $last === null ? 1 : ((int) mb_substr($last, mb_strlen($prefix))) + 1;

        return $prefix.str_pad((string) $next, 4, '0', STR_PAD_LEFT);
    }

    /** @return array<string, mixed> */
    private function planOf(ProductionPlan $p): array
    {
        return [
            'plan_id' => $p->plan_id,
            'po_id' => $p->po_id,
            'po_number' => $p->order?->po_number,
            'stage' => $p->stage?->stage_code,
            'unit_id' => $p->unit_id,
            'planned_qty' => (float) $p->planned_qty,
            // Both kept by the database from the progress recorded against it.
            'produced_qty' => (float) $p->produced_qty,
            'completion_pct' => (float) $p->completion_pct,
            'planned_start_date' => optional($p->planned_start_date)->toDateString(),
            'planned_end_date' => optional($p->planned_end_date)->toDateString(),
            'actual_start_date' => optional($p->actual_start_date)->toDateString(),
            'actual_end_date' => optional($p->actual_end_date)->toDateString(),
            'machine_allocation' => $p->machine_allocation,
            'status' => $p->status,
            'remarks' => $p->remarks,
        ];
    }

    /** @return array<string, mixed> */
    private function progressOf(ProductionProgress $p): array
    {
        return [
            'progress_id' => $p->progress_id,
            'po_id' => $p->po_id,
            'po_number' => $p->order?->po_number,
            'plan_id' => $p->plan_id,
            'stage' => $p->stage?->stage_code,
            'production_date' => optional($p->production_date)->toDateString(),
            'shift' => $p->shift,
            'produced_qty' => (float) $p->produced_qty,
            'rejected_qty' => (float) $p->rejected_qty,
            'rework_qty' => (float) $p->rework_qty,
            'good_qty' => (float) $p->good_qty,
            'manpower_count' => $p->manpower_count,
            'machine_hours' => $p->machine_hours === null ? null : (float) $p->machine_hours,
            'remarks' => $p->remarks,
        ];
    }
}
