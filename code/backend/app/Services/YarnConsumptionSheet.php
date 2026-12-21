<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\DesignConsumptionRequest;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class YarnConsumptionSheet
{
    public const PROCUREMENT_COMPOSITION_LIMIT = 200;

    public const PROCUREMENT_COLOUR_LIMIT = 150;

    public static function quantityKey(?string $combo, ?int $colourId, ?int $sizeId): string
    {
        $combo = self::normaliseName($combo);

        return $combo === '' ? "legacy:{$colourId}:{$sizeId}" : "combo:{$combo}";
    }

    public static function lineIdentity(array $line): string
    {
        $combo = self::normaliseName($line['combo_name'] ?? null);
        $parts = [
            (int) $line['material_id'],
            isset($line['colour_id']) ? (int) $line['colour_id'] : null,
            isset($line['size_id']) ? (int) $line['size_id'] : null,
            $combo,
        ];

        if ($combo !== '') {
            $parts[] = self::normaliseName($line['yarn_colour_name'] ?? null);
            $parts[] = self::normaliseName($line['yarn_colour_code'] ?? null);
            if (! isset($line['colour_id'], $line['size_id'])) {
                $parts[] = self::normaliseName($line['yarn_composition'] ?? null);
                $parts[] = self::normaliseName($line['yarn_count'] ?? null);
            }
        }

        return json_encode($parts, JSON_THROW_ON_ERROR);
    }

    private static function normaliseName(?string $name): string
    {
        return mb_strtolower(trim($name ?? ''));
    }

    public static function quantitiesFor(int $requestId, string $poNumber): ?array
    {
        $poNumber = trim($poNumber);
        if ($poNumber === '') {
            return null;
        }

        $quantities = DB::table('design_consumption_breakdowns')
            ->where('request_id', $requestId)
            ->where('po_number', $poNumber)
            ->value('quantities');

        return $quantities === null ? null : json_decode($quantities, true, flags: JSON_THROW_ON_ERROR);
    }

    public static function lineQuantity(object $line, array $quantities): ?int
    {
        $group = self::quantityKey($line->combo_name, $line->colour_id, $line->size_id);

        return $quantities['line:'.$line->item_id] ?? $quantities[$group] ?? null;
    }

    public static function hasCompleteQuantities(Collection $items, ?array $quantities): bool
    {
        return $quantities !== null && $items->isNotEmpty()
            && $items->every(fn ($item) => self::lineQuantity($item, $quantities) !== null);
    }

    // Each garment in a combo can use several yarns. Count it once, using
    // the highest populated row quantity for that combo.
    public static function pieceCount(Collection $items, array $quantities): int
    {
        return $items->groupBy(fn ($item) => self::quantityKey($item->combo_name, $item->colour_id, $item->size_id))
            ->sum(fn ($group) => $group->max(fn ($item) => self::lineQuantity($item, $quantities)) ?? 0);
    }

    public static function compositionLabel(string $composition, string $count): string
    {
        $composition = trim($composition);
        $count = trim($count);
        if ($count !== '' && ! preg_match('/(?:^|[\s,;·])'.preg_quote($count, '/').'$/iu', $composition)) {
            $composition .= ' · '.$count;
        }

        return $composition;
    }

    public static function colourLabel(string $name, string $code): string
    {
        $name = trim($name);
        $code = trim($code);
        if ($code === '' || strcasecmp($name, $code) === 0) {
            return $name;
        }

        return $name === '' ? $code : $name.' ('.$code.')';
    }

    public static function breakdowns(int $requestId, ?string $poNumber = null): Collection
    {
        return DB::table('design_consumption_breakdowns')
            ->where('request_id', $requestId)
            ->when($poNumber !== null, fn ($query) => $query->where('po_number', $poNumber))
            ->orderBy('po_number')->get()
            ->map(fn ($row) => self::present(
                $row->po_number,
                $row->calculation_date,
                json_decode($row->quantities, true, flags: JSON_THROW_ON_ERROR),
                json_decode($row->suppliers, true, flags: JSON_THROW_ON_ERROR),
            ));
    }

    public static function saveBreakdown(
        DesignConsumptionRequest $request,
        string $poNumber,
        ?string $calculationDate,
        array $quantities,
        array $suppliers,
    ): array {
        $items = $request->items()->get(['item_id', 'combo_name', 'colour_id', 'size_id']);
        if (array_diff_key($quantities, self::quantityKeys($items))) {
            throw new DomainRuleException('Some quantities refer to yarn rows or groups outside this consumption sheet.', 'unknown_quantity_key');
        }
        if (array_diff_key($suppliers, array_fill_keys($items->modelKeys(), true))) {
            throw new DomainRuleException('Some suppliers refer to yarn rows outside this consumption sheet.', 'unknown_supplier_row');
        }

        $quantities = array_map('intval', $quantities);
        $suppliers = array_filter($suppliers, fn ($supplier) => filled($supplier));

        DB::table('design_consumption_breakdowns')->upsert([[
            'request_id' => $request->getKey(),
            'po_number' => $poNumber,
            'calculation_date' => $calculationDate,
            'quantities' => self::encodeMap($quantities),
            'suppliers' => self::encodeMap($suppliers),
            'updated_at' => now(),
        ]], ['request_id', 'po_number'], ['po_number', 'calculation_date', 'quantities', 'suppliers', 'updated_at']);

        return self::present($poNumber, $calculationDate, $quantities, $suppliers);
    }

    /** Keep applicable quantities and remap supplier entries after a recipe edit or revision. */
    public static function reconcileBreakdowns(DesignConsumptionRequest $request, Collection $previousItems, ?int $sourceRequestId = null, array $renamedItems = []): void
    {
        $breakdowns = DB::table('design_consumption_breakdowns')->where('request_id', $sourceRequestId ?? $request->getKey())->get();
        if ($breakdowns->isEmpty()) {
            return;
        }

        $items = $request->items()->get();
        $quantityKeys = self::quantityKeys($items);
        $newIds = $items->mapWithKeys(fn ($item) => [self::lineIdentity($item->getAttributes()) => $item->getKey()]);
        $replacementIds = $previousItems->mapWithKeys(fn ($item) => [
            $item->getKey() => $renamedItems[$item->getKey()] ?? $newIds->get(self::lineIdentity($item->getAttributes())),
        ]);

        foreach ($breakdowns as $row) {
            $quantities = json_decode($row->quantities, true, flags: JSON_THROW_ON_ERROR);
            $remappedQuantities = [];
            foreach ($quantities as $key => $quantity) {
                if (str_starts_with($key, 'line:')) {
                    $newId = $replacementIds->get(substr($key, 5));
                    if ($newId !== null) {
                        $remappedQuantities['line:'.$newId] = $quantity;
                    }
                } elseif (isset($quantityKeys[$key])) {
                    $remappedQuantities[$key] = $quantity;
                }
            }
            foreach ($previousItems as $item) {
                $newId = $renamedItems[$item->getKey()] ?? null;
                $oldKey = self::quantityKey($item->combo_name, $item->colour_id, $item->size_id);
                if ($newId !== null && array_key_exists($oldKey, $quantities)) {
                    $remappedQuantities['line:'.$newId] ??= $quantities[$oldKey];
                }
            }
            $suppliers = [];
            foreach (json_decode($row->suppliers, true, flags: JSON_THROW_ON_ERROR) as $oldId => $supplier) {
                $newId = $replacementIds->get($oldId);
                if ($newId !== null) {
                    $suppliers[$newId] = $supplier;
                }
            }

            $values = [
                'quantities' => self::encodeMap($remappedQuantities),
                'suppliers' => self::encodeMap($suppliers),
            ];
            if ($sourceRequestId === null) {
                DB::table('design_consumption_breakdowns')->where('breakdown_id', $row->breakdown_id)->update($values);
            } else {
                DB::table('design_consumption_breakdowns')->insert($values + [
                    'request_id' => $request->getKey(),
                    'po_number' => $row->po_number,
                    'calculation_date' => $row->calculation_date,
                ]);
            }
        }
    }

    private static function quantityKeys(Collection $items): array
    {
        return $items->mapWithKeys(fn ($item) => [
            'line:'.$item->item_id => true,
            self::quantityKey($item->combo_name, $item->colour_id, $item->size_id) => true,
        ])->all();
    }

    private static function encodeMap(array $map): string
    {
        return json_encode((object) $map, JSON_THROW_ON_ERROR);
    }

    private static function present(string $poNumber, ?string $date, array $quantities, array $suppliers): array
    {
        return [
            'po_number' => $poNumber,
            'calculation_date' => $date,
            'quantities' => (object) $quantities,
            'suppliers' => (object) $suppliers,
        ];
    }
}
