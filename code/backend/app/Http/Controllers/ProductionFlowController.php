<?php

namespace App\Http\Controllers;

use App\Services\Production\ProductionFlowService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The production flowchart, as the floors and their inspectors work it.
 *
 * The arithmetic — what is waiting at a box, what is in repair, what a section
 * has let through — is the service's. This takes the request and says no in
 * a sentence when the flow would break.
 */
class ProductionFlowController extends Controller
{
    public function __construct(private readonly ProductionFlowService $flow) {}

    public function overview(): JsonResponse
    {
        return ApiResponse::ok($this->flow->overview());
    }

    public function board(string $section): JsonResponse
    {
        return ApiResponse::ok($this->flow->board($section));
    }

    public function order(int $poId): JsonResponse
    {
        return ApiResponse::ok($this->flow->order($poId));
    }

    public function search(Request $request): JsonResponse
    {
        $data = $request->validate(['q' => ['required', 'string', 'min:1', 'max:60']]);

        return ApiResponse::ok($this->flow->searchOrders($data['q']));
    }

    public function dailyReport(Request $request): JsonResponse
    {
        $data = $request->validate(['date' => ['nullable', 'date']]);

        return ApiResponse::ok($this->flow->dailyReport($data['date'] ?? \App\Services\Production\ProductionFlowService::factoryToday()));
    }

    public function record(int $poId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'step' => ['required', 'string', 'max:40'],
            'date' => ['required', 'date'],
            'shift' => ['nullable', 'in:A,B,General'],
            'qty' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'pass' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'repair' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'reject' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'repaired' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        return ApiResponse::created($this->flow->record($poId, $data['step'], $data));
    }

    public function saveReportExtras(Request $request): JsonResponse
    {
        $data = $request->validate([
            'date' => ['required', 'date'],
            'items' => ['nullable', 'array', 'max:40'],
            'items.*' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'remarks' => ['nullable', 'array', 'max:300'],
            'remarks.*' => ['nullable', 'string', 'max:120'],
        ]);

        $this->flow->saveReportExtras($data['date'], $data['items'] ?? [], $data['remarks'] ?? []);

        return ApiResponse::ok($this->flow->dailyReport($data['date']));
    }

    public function recordMany(int $poId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'date' => ['required', 'date'],
            'shift' => ['nullable', 'in:A,B,General'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'lines' => ['required', 'array', 'min:1', 'max:60'],
            'lines.*.step' => ['required', 'string', 'max:40'],
            'lines.*.qty' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'lines.*.pass' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'lines.*.repair' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'lines.*.reject' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'lines.*.repaired' => ['nullable', 'integer', 'min:0', 'max:10000000'],
        ]);

        $common = array_intersect_key($data, array_flip(['date', 'shift', 'remarks']));

        return ApiResponse::created($this->flow->recordMany($poId, $data['lines'], $common));
    }

    public function deleteEntry(int $id): JsonResponse
    {
        $this->flow->deleteEntry($id);

        return ApiResponse::ok(['deleted' => true]);
    }

    public function setSetup(int $poId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'step' => ['required', 'string', 'max:40'],
            'date' => ['required', 'date'],
            'note' => ['nullable', 'string', 'max:500'],
        ]);

        $this->flow->setSetup($poId, $data['step'], $data);

        return ApiResponse::created(['done' => true]);
    }

    public function undoSetup(int $poId, Request $request): JsonResponse
    {
        $data = $request->validate(['step' => ['required', 'string', 'max:40']]);

        $this->flow->undoSetup($poId, $data['step']);

        return ApiResponse::ok(['undone' => true]);
    }

    public function updateRoute(int $poId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'attachment_required' => ['sometimes', 'boolean'],
            'yarn_winding' => ['sometimes', 'boolean'],
            'inline_sewing_qc' => ['sometimes', 'boolean'],
            'poly_sticker' => ['sometimes', 'boolean'],
            'blister_packing' => ['sometimes', 'boolean'],
            'fg_warehouse' => ['sometimes', 'boolean'],
        ]);

        return ApiResponse::ok($this->flow->updateRoute($poId, $data));
    }
}
