<?php

namespace App\Services;

use App\Models\DesignConsumptionRequest;
use App\Support\ActingContext;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

final class ConsumptionAudit
{
    public static function sheet(DesignConsumptionRequest $sheet, string $event, string $action, ?array $before, array $after): void
    {
        self::record('design_consumption_requests', (int) $sheet->getKey(), $sheet->company_id, $event, $action, $before, $after);
    }

    public static function record(string $entity, int $id, ?int $company, string $event, string $action, ?array $before, array $after): void
    {
        $keys = array_unique(array_merge(array_keys($before ?? []), array_keys($after)));
        $changed = array_values(array_filter($keys, fn ($key) =>
            $before === null || ($before[$key] ?? null) !== ($after[$key] ?? null)
        ));
        if ($action === 'update' && $changed === []) {
            return;
        }

        DB::table('audit_logs')->insert([
            'entity_type' => $entity,
            'entity_id' => $id,
            'company_id' => $company,
            'action' => $action,
            'changed_by' => ActingContext::userId(),
            'request_id' => ActingContext::requestId(),
            'ip_address' => ActingContext::ip(),
            'old_values' => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'new_values' => json_encode(['event' => $event] + $after, JSON_THROW_ON_ERROR),
            'changed_columns' => json_encode($changed, JSON_THROW_ON_ERROR),
        ]);
    }

    public static function recipe(DesignConsumptionRequest $sheet, iterable $items): array
    {
        return [
            'sheet_details' => $sheet->sheet_details,
            'status' => $sheet->status,
            'lines' => collect($items)->map(fn ($item) => Arr::only($item->getAttributes(), [
                'material_id', 'colour_id', 'size_id', 'uom_id', 'yarn_count', 'combo_name',
                'yarn_colour_name', 'yarn_colour_code', 'yarn_composition', 'consumption_per_unit',
                'wastage_pct', 'remarks',
            ]))->values()->all(),
        ];
    }
}
