<?php

namespace App\Http\Controllers;

use App\Services\Production\IeService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * The IE department's knitting sheets: the floor's day, the style SMVs, the
 * year's goals, and the month every report is added up from.
 */
class KnittingIeController extends Controller
{
    public function __construct(private readonly IeService $ie) {}

    public function setup(): JsonResponse
    {
        return ApiResponse::ok($this->ie->setup());
    }

    public function saveSetup(Request $request): JsonResponse
    {
        $data = $request->validate([
            'floors' => ['present', 'array', 'max:20'],
            'floors.*.floor_id' => ['nullable', 'integer'],
            'floors.*.key' => ['nullable', 'string', 'max:40'],
            'floors.*.floor_name' => ['required', 'string', 'max:40'],
            'floors.*.avg_smv' => ['nullable', 'numeric', 'min:0', 'max:10000'],
            'floors.*.incharge_a' => ['nullable', 'string', 'max:60'],
            'floors.*.incharge_b' => ['nullable', 'string', 'max:60'],
            'floors.*.is_active' => ['nullable', 'boolean'],
            'blocks' => ['present', 'array', 'max:200'],
            'blocks.*.block_id' => ['nullable', 'integer'],
            'blocks.*.floor_id' => ['nullable', 'integer'],
            'blocks.*.floor_key' => ['nullable', 'string', 'max:40'],
            'blocks.*.block_name' => ['required', 'string', 'max:40'],
            'blocks.*.gauge' => ['required', 'string', 'max:20'],
            'blocks.*.supervisor_a' => ['nullable', 'string', 'max:60'],
            'blocks.*.supervisor_b' => ['nullable', 'string', 'max:60'],
            'blocks.*.is_active' => ['nullable', 'boolean'],
        ]);

        return ApiResponse::ok($this->ie->saveSetup($data['floors'], $data['blocks']));
    }

    public function day(Request $request): JsonResponse
    {
        $data = $request->validate(['date' => ['required', 'date'], 'floor_id' => ['required', 'integer']]);

        return ApiResponse::ok($this->ie->day($data['date'], (int) $data['floor_id']));
    }

    public function saveDay(Request $request): JsonResponse
    {
        $n = ['nullable', 'numeric', 'min:0', 'max:100000000'];
        $count = ['nullable', 'integer', 'min:0', 'max:5000'];
        $data = $request->validate([
            'date' => ['required', 'date'],
            'floor_id' => ['required', 'integer'],
            'blocks' => ['present', 'array', 'max:400'],
            'blocks.*.block_id' => ['required', 'integer'],
            'blocks.*.shift' => ['required', Rule::in(['A', 'B'])],
            'blocks.*.supervisor' => ['nullable', 'string', 'max:60'],
            'blocks.*.target' => $n,
            'blocks.*.achieve' => $n,
            'blocks.*.avl_min' => $n,
            'blocks.*.earn_min' => $n,
            'machines' => ['nullable', 'array'],
            'machines.body' => $count, 'machines.size_set' => $count, 'machines.inline_mc' => $count, 'machines.lab_test' => $count,
            'machines.development' => $count, 'machines.sms' => $count, 'machines.component' => $count, 'machines.alter_mc' => $count,
            'machines.off_mc' => $count, 'machines.servicing' => $count,
            'machines.idle_by_gauge' => ['nullable', 'array', 'max:20'],
            'machines.idle_by_gauge.*' => $count,
            'inspection' => ['present', 'array', 'max:200'],
            'inspection.*.auditor_no' => ['required', 'string', 'max:20'],
            'inspection.*.auditor_name' => ['required', 'string', 'max:60'],
            'inspection.*.target' => $n,
            'inspection.*.achieve' => $n,
        ]);

        return ApiResponse::ok($this->ie->saveDay($data['date'], (int) $data['floor_id'], $data['blocks'], $data['machines'] ?? null, $data['inspection']));
    }

    public function month(Request $request): JsonResponse
    {
        $data = $request->validate(['month' => ['required', 'date_format:Y-m']]);

        return ApiResponse::ok($this->ie->month($data['month']));
    }

    public function smv(Request $request): JsonResponse
    {
        return ApiResponse::ok($this->ie->smvList($request->query('q')));
    }

    public function saveSmv(Request $request): JsonResponse
    {
        $data = $request->validate([
            'rows' => ['required', 'array', 'max:300'],
            'rows.*.po_id' => ['required', 'integer'],
            'rows.*.floor_id' => ['nullable', 'integer'],
            'rows.*.mc_brand' => ['nullable', 'string', 'max:40'],
            'rows.*.sample_smv' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            'rows.*.production_smv' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            'rows.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);
        $this->ie->saveSmv($data['rows']);

        return ApiResponse::ok(['saved' => count($data['rows'])]);
    }

    public function goals(Request $request): JsonResponse
    {
        $data = $request->validate(['year' => ['required', 'integer', 'min:2000', 'max:2100']]);

        return ApiResponse::ok($this->ie->goals((int) $data['year']));
    }

    public function saveGoal(Request $request): JsonResponse
    {
        $data = $request->validate([
            'year' => ['required', 'integer', 'min:2000', 'max:2100'],
            'section' => ['required', Rule::in(IeService::SECTIONS)],
            'floor_id' => ['nullable', 'integer'],
            'goal_pct' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'monthly' => ['nullable', 'array'],
            'monthly.*' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'causes' => ['nullable', 'array'],
            'causes.*' => ['nullable', 'string', 'max:255'],
            'steps' => ['nullable', 'array', 'max:20'],
            'steps.*.step' => ['nullable', 'string', 'max:255'],
            'steps.*.responsible' => ['nullable', 'string', 'max:60'],
            'steps.*.follow_up' => ['nullable', 'string', 'max:60'],
        ]);

        return ApiResponse::ok($this->ie->saveGoal((int) $data['year'], $data));
    }
}
