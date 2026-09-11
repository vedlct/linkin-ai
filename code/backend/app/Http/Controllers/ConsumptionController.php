<?php

namespace App\Http\Controllers;

use App\Models\StyleConsumption;
use App\Services\ConsumptionService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ConsumptionController extends Controller
{
    public function __construct(private readonly ConsumptionService $consumption) {}

    /**
     * Every version of a style's consumption, newest first, so the history of
     * what changed and why can be read.
     */
    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'style_id' => ['nullable', 'integer'],
            'current_only' => ['nullable', 'boolean'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $page = StyleConsumption::query()
            ->with(['style:style_id,style_no,style_name'])
            ->withCount('items')
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['current_only'] ?? false, fn ($q) => $q->current())
            ->orderByDesc('style_id')
            ->orderByDesc('version_no')
            ->paginate($filters['per_page'] ?? 25);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($c) => $this->summary($c))->values()
        );
    }

    public function show(int $id): JsonResponse
    {
        $consumption = StyleConsumption::query()
            ->with(['style', 'items.material', 'items.unitOfMeasure', 'items.colour'])
            ->findOrFail($id);

        return ApiResponse::ok($this->detail($consumption));
    }

    /**
     * The version in force for a style — what a requirement will be calculated
     * from.
     */
    public function current(int $styleId): JsonResponse
    {
        $consumption = $this->consumption->current($styleId);

        if (! $consumption) {
            return ApiResponse::error(
                'no_consumption',
                'This style has no consumption sheet yet. Nothing can be sourced for it until it has one.',
                404
            );
        }

        return ApiResponse::ok($this->detail($consumption));
    }

    /**
     * Raise a new version, retiring the one it replaces.
     */
    public function supersede(Request $request): JsonResponse
    {
        $data = $request->validate([
            'style_id' => ['required', 'integer'],
            'reason' => ['required', 'string', 'max:500'],
            'copy_lines' => ['nullable', 'boolean'],
        ]);

        $consumption = $this->consumption->supersede(
            $data['style_id'],
            $data['reason'],
            $data['copy_lines'] ?? true,
        );

        return ApiResponse::created($this->detail($consumption));
    }

    public function replaceLines(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.material_id' => ['required', 'integer'],
            'lines.*.type_id' => ['nullable', 'integer'],
            'lines.*.colour_id' => ['nullable', 'integer'],
            'lines.*.size_id' => ['nullable', 'integer'],
            'lines.*.uom_id' => ['nullable', 'integer'],
            'lines.*.consumption_per_unit' => ['required', 'numeric', 'min:0'],
            'lines.*.wastage_pct' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'lines.*.remarks' => ['nullable', 'string', 'max:255'],
        ]);

        $consumption = StyleConsumption::query()->findOrFail($id);

        return ApiResponse::ok(
            $this->detail($this->consumption->replaceLines($consumption, $data['lines']))
        );
    }

    public function approve(int $id): JsonResponse
    {
        $consumption = StyleConsumption::query()->findOrFail($id);

        return ApiResponse::ok($this->detail($this->consumption->approve($consumption)));
    }

    private function summary(StyleConsumption $c): array
    {
        return [
            'consumption_id' => $c->consumption_id,
            'style_id' => $c->style_id,
            'style_no' => $c->style?->style_no,
            'version_no' => $c->version_no,
            'is_current' => $c->isCurrent(),
            'status' => $c->status,
            'revision_reason' => $c->revision_reason,
            'effective_from' => $c->effective_from?->toDateString(),
            'superseded_at' => $c->superseded_at?->toIso8601String(),
            'line_count' => $c->items_count ?? $c->items()->count(),
        ];
    }

    private function detail(StyleConsumption $c): array
    {
        return $this->summary($c) + [
            'supersedes_id' => $c->supersedes_id,
            'remarks' => $c->remarks,
            'items' => $c->items->map(fn ($i) => [
                'item_id' => $i->item_id,
                'material_id' => $i->material_id,
                'material' => $i->material?->material_name,
                'material_code' => $i->material?->material_code,
                'uom' => $i->unitOfMeasure?->uom_code,
                'consumption_per_unit' => $i->consumption_per_unit,
                'wastage_pct' => $i->wastage_pct,
                // Computed by the database from the two above.
                'gross_per_unit' => $i->gross_per_unit,
            ])->values(),
        ];
    }
}
