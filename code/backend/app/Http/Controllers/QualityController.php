<?php

namespace App\Http\Controllers;

use App\Models\DefectType;
use App\Models\QcCheckpoint;
use App\Models\QcInspection;
use App\Services\QualityService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The inspection register.
 *
 * One register across incoming material, the production floors and
 * pre-shipment, which is what lets the defect trend be read across the factory
 * rather than per department.
 *
 * Nothing here accepts a verdict. An inspection is opened with counts, its
 * findings are recorded, and the database decides what those findings mean
 * against the checkpoint's limits — see QualityService.
 */
class QualityController extends Controller
{
    public function __construct(private readonly QualityService $quality) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'inspection_stage' => ['nullable', 'string', 'max:30'],
            'subject_type' => ['nullable', 'in:yarn_batch,accessory_receipt,production_output,shipment'],
            'verdict' => ['nullable', 'string', 'max:20'],
            'po_id' => ['nullable', 'integer'],
            'standing_failures' => ['nullable', 'boolean'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = QcInspection::query()
            ->with($this->relations())
            ->withCount('defects')
            ->when($filters['inspection_stage'] ?? null, fn ($q, $v) => $q->where('inspection_stage', $v))
            ->when($filters['subject_type'] ?? null, fn ($q, $v) => $q->where('subject_type', $v))
            ->when($filters['verdict'] ?? null, fn ($q, $v) => $q->where('verdict', $v))
            ->when($filters['po_id'] ?? null, fn ($q, $v) => $q->where('po_id', $v))
            // Exactly what the shipment gate will refuse on.
            ->when($filters['standing_failures'] ?? false, fn ($q) => $q->standing())
            ->when($filters['from'] ?? null, fn ($q, $v) => $q->whereDate('inspected_at', '>=', $v))
            ->when($filters['to'] ?? null, fn ($q, $v) => $q->whereDate('inspected_at', '<=', $v))
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('inspection_no', 'like', "%{$v}%")
                        ->orWhereHas('order', fn ($o) => $o->where('po_number', 'like', "%{$v}%"));
                });
            })
            ->orderByDesc('inspected_at')
            ->orderByDesc('inspection_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($i) => $this->summary($i))->values()
        );
    }

    /**
     * What the module's dashboard opens on: how the factory is running, and
     * what is standing in the way of a shipment.
     */
    public function summaryTotals(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
        ]);

        $inspections = QcInspection::query()
            ->when($filters['from'] ?? null, fn ($q, $v) => $q->whereDate('inspected_at', '>=', $v))
            ->when($filters['to'] ?? null, fn ($q, $v) => $q->whereDate('inspected_at', '<=', $v))
            ->get();

        $decided = $inspections->whereIn('verdict', ['Passed', 'Passed With Rework', 'Failed']);

        return ApiResponse::ok([
            'inspections' => $inspections->count(),
            'pending' => $inspections->whereIn('verdict', QcInspection::OPEN)->count(),
            'passed' => $inspections->where('verdict', 'Passed')->count(),
            'passed_with_rework' => $inspections->where('verdict', 'Passed With Rework')->count(),
            'failed' => $inspections->where('verdict', 'Failed')->count(),
            // The figure the client's architecture asks the quality reports to
            // trend: rejected against inspected, over everything decided.
            'defect_rate_pct' => $decided->sum('inspected_qty') > 0
                ? round($decided->sum('rejected_qty') / $decided->sum('inspected_qty') * 100, 2)
                : 0,
            'critical_defects' => (int) $inspections->sum('critical_count'),
            // Failures nobody has cleared. Each one is a shipment that cannot
            // be released.
            'standing_failures' => QcInspection::query()->standing()->count(),
        ]);
    }

    /**
     * Which faults keep happening, and whose they are.
     *
     * Grouped by the floor a fault is attributed to rather than the one that
     * found it — a dropped stitch found at finishing belongs to knitting, and a
     * report that cannot say so tells the wrong floor to improve.
     */
    public function defectAnalysis(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
        ]);

        $rows = DB::table('qc_inspection_defects as d')
            ->join('qc_inspections as i', 'i.inspection_id', '=', 'd.inspection_id')
            ->join('defect_types as t', 't.defect_type_id', '=', 'd.defect_type_id')
            ->leftJoin('production_stages as s', 's.prod_stage_id', '=', 'd.responsible_stage_id')
            ->whereIn('i.inspection_id', QcInspection::query()->select('inspection_id'))
            ->when($filters['from'] ?? null, fn ($q, $v) => $q->whereDate('i.inspected_at', '>=', $v))
            ->when($filters['to'] ?? null, fn ($q, $v) => $q->whereDate('i.inspected_at', '<=', $v))
            ->groupBy('t.defect_type_id', 't.defect_code', 't.defect_name', 't.defect_category', 'd.severity', 's.stage_code')
            ->orderByDesc(DB::raw('SUM(d.defect_qty)'))
            ->get([
                't.defect_code as code',
                't.defect_name as name',
                't.defect_category as category',
                'd.severity',
                's.stage_code as responsible_stage',
                DB::raw('SUM(d.defect_qty) as quantity'),
                DB::raw('COUNT(*) as occurrences'),
            ]);

        return ApiResponse::ok($rows->map(fn ($row) => [
            'code' => $row->code,
            'name' => $row->name,
            'category' => $row->category,
            'severity' => $row->severity,
            'responsible_stage' => $row->responsible_stage,
            'quantity' => (float) $row->quantity,
            'occurrences' => (int) $row->occurrences,
        ])->values());
    }

    public function show(int $id): JsonResponse
    {
        return ApiResponse::ok($this->detail($this->load($id)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'inspection_stage' => ['required', 'in:Yarn Receipt,Accessory Receipt,In-Line,End-Line,Final,Pre-Shipment'],
            'subject_type' => ['required', 'in:yarn_batch,accessory_receipt,production_output,shipment'],
            'lot_qty' => ['required', 'numeric', 'gt:0'],
            'inspected_qty' => ['required', 'numeric', 'gt:0'],
            'checkpoint_id' => ['nullable', 'integer'],
            'po_id' => ['nullable', 'integer'],
            'yarn_batch_id' => ['nullable', 'integer'],
            'store_receipt_id' => ['nullable', 'integer'],
            'progress_id' => ['nullable', 'integer'],
            'shipment_id' => ['nullable', 'integer'],
            'prod_stage_id' => ['nullable', 'integer'],
            'unit_id' => ['nullable', 'integer'],
            'machine_id' => ['nullable', 'integer'],
            'passed_qty' => ['nullable', 'numeric', 'min:0'],
            'rejected_qty' => ['nullable', 'numeric', 'min:0'],
            'rework_qty' => ['nullable', 'numeric', 'min:0'],
            'inspected_at' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $inspection = $this->quality->open($data);

        return ApiResponse::created($this->detail($this->load($inspection->getKey())));
    }

    public function recordDefects(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'defects' => ['required', 'array'],
            'defects.*.defect_type_id' => ['required', 'integer'],
            'defects.*.defect_qty' => ['required', 'numeric', 'gt:0'],
            'defects.*.location' => ['nullable', 'string', 'max:120'],
            'defects.*.colour_id' => ['nullable', 'integer'],
            'defects.*.size_id' => ['nullable', 'integer'],
            'defects.*.responsible_stage_id' => ['nullable', 'integer'],
            'defects.*.action_taken' => ['nullable', 'in:Reject,Rework,Accept On Concession,Return To Supplier,Under Review'],
            'defects.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $inspection = QcInspection::query()->findOrFail($id);

        $this->quality->recordDefects($inspection, $data['defects']);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    /**
     * Settle it. The verdict is the database's, not the caller's — which is why
     * this endpoint takes no body.
     */
    public function decide(int $id): JsonResponse
    {
        $inspection = QcInspection::query()->findOrFail($id);

        $this->quality->decide($inspection);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    public function reinspect(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'inspected_qty' => ['required', 'numeric', 'gt:0'],
            'lot_qty' => ['nullable', 'numeric', 'gt:0'],
            'passed_qty' => ['nullable', 'numeric', 'min:0'],
            'rejected_qty' => ['nullable', 'numeric', 'min:0'],
            'rework_qty' => ['nullable', 'numeric', 'min:0'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $failed = QcInspection::query()->findOrFail($id);

        $inspection = $this->quality->reinspect($failed, $data);

        return ApiResponse::created($this->detail($this->load($inspection->getKey())));
    }

    public function concede(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:400'],
        ]);

        $inspection = QcInspection::query()->findOrFail($id);

        $this->quality->releaseOnConcession($inspection, $data['reason']);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    /** The vocabulary an inspector picks from. */
    public function reference(): JsonResponse
    {
        return ApiResponse::ok([
            'defect_types' => DefectType::query()->active()
                ->orderBy('defect_category')->orderBy('sort_order')
                ->get(['defect_type_id as id', 'defect_code as code', 'defect_name as name',
                    'defect_category as category', 'severity']),
            'checkpoints' => QcCheckpoint::query()->active()
                ->orderBy('inspection_stage')
                ->get(['checkpoint_id as id', 'checkpoint_code as code', 'checkpoint_name as name',
                    'inspection_stage as stage', 'prod_stage_id', 'sample_size_pct',
                    'aql_major_pct', 'aql_minor_pct', 'is_mandatory']),
        ]);
    }

    /** @return array<int, string> */
    private function relations(): array
    {
        return [
            'checkpoint:checkpoint_id,checkpoint_code,checkpoint_name,aql_major_pct,aql_minor_pct',
            'order:po_id,po_number',
            'productionStage:prod_stage_id,stage_code',
            'inspectedBy:user_id,full_name',
            'approvedBy:user_id,full_name',
        ];
    }

    private function load(int $id): QcInspection
    {
        return QcInspection::query()
            ->with(array_merge($this->relations(), [
                'defects.defectType:defect_type_id,defect_code,defect_name,defect_category',
                'defects.responsibleStage:prod_stage_id,stage_code',
                'defects.colour:colour_id,colour_name',
                'reinspectionOf:inspection_id,inspection_no,verdict',
            ]))
            ->findOrFail($id);
    }

    private function summary(QcInspection $i): array
    {
        return [
            'id' => $i->inspection_id,
            'inspection_no' => $i->inspection_no,
            'stage' => $i->inspection_stage,
            'subject_type' => $i->subject_type,
            'po_id' => $i->po_id,
            'po_number' => $i->order?->po_number,
            'floor' => $i->productionStage?->stage_code,
            'checkpoint' => $i->checkpoint?->checkpoint_name,
            'lot_qty' => (float) $i->lot_qty,
            'inspected_qty' => (float) $i->inspected_qty,
            'passed_qty' => (float) $i->passed_qty,
            'rejected_qty' => (float) $i->rejected_qty,
            'rework_qty' => (float) $i->rework_qty,
            // Rolled up from the findings by a trigger, never typed.
            'critical_count' => (int) $i->critical_count,
            'major_count' => (int) $i->major_count,
            'minor_count' => (int) $i->minor_count,
            'defect_rate_pct' => (float) $i->defect_rate_pct,
            'verdict' => $i->verdict,
            'aql_result' => $i->aql_result,
            'attempt_no' => (int) $i->attempt_no,
            'defect_count' => $i->defects_count ?? null,
            'inspected_by' => $i->inspectedBy?->full_name,
            'inspected_at' => $i->inspected_at?->toIso8601String(),
            // A failed lot that somebody released anyway.
            'conceded_by' => $i->approvedBy?->full_name,
            'conceded_at' => $i->approved_at?->toIso8601String(),
        ];
    }

    private function detail(QcInspection $i): array
    {
        return $this->summary($i) + [
            'remarks' => $i->remarks,
            'rejection_reason' => $i->rejection_reason,
            'aql_major_pct' => $i->checkpoint?->aql_major_pct === null ? null : (float) $i->checkpoint->aql_major_pct,
            'aql_minor_pct' => $i->checkpoint?->aql_minor_pct === null ? null : (float) $i->checkpoint->aql_minor_pct,
            'supersedes' => $i->reinspectionOf ? [
                'id' => $i->reinspectionOf->inspection_id,
                'inspection_no' => $i->reinspectionOf->inspection_no,
                'verdict' => $i->reinspectionOf->verdict,
            ] : null,
            'defects' => $i->defects->map(fn ($d) => [
                'id' => $d->defect_id,
                'defect_type_id' => $d->defect_type_id,
                'code' => $d->defectType?->defect_code,
                'name' => $d->defectType?->defect_name,
                'category' => $d->defectType?->defect_category,
                'severity' => $d->severity,
                'quantity' => (float) $d->defect_qty,
                'location' => $d->location,
                'colour' => $d->colour?->colour_name,
                'responsible_stage' => $d->responsibleStage?->stage_code,
                'action_taken' => $d->action_taken,
                'remarks' => $d->remarks,
            ])->values(),
        ];
    }
}
