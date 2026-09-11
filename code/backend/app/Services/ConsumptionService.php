<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\StyleConsumption;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * The consumption sheet for a style, and its versions.
 *
 * Exactly one version is current per style, enforced by a uniqueness rule in
 * the database rather than by care taken here. The consequence is that raising
 * a new version is an operation rather than an update: sp_supersede_consumption
 * retires the old one and creates the new one in a single transaction, so there
 * is never a moment with two current versions or none.
 */
class ConsumptionService
{
    /**
     * Raise a new version of a style's consumption.
     *
     * @param  bool  $copyLines  carry the previous version's lines forward, which is
     *                           almost always wanted — a revision usually changes one
     *                           material, not all of them
     */
    public function supersede(int $styleId, string $reason, bool $copyLines = true): StyleConsumption
    {
        if (trim($reason) === '') {
            throw new DomainRuleException(
                'Say why the consumption is being revised. The reason is what someone '
                .'costing this style in six months will need.',
                'reason_required'
            );
        }

        // sp_supersede_consumption retires a current version and raises the
        // next one. It cannot create the first, because there is nothing to
        // supersede — so the first version is written here instead.
        $existing = StyleConsumption::query()->where('style_id', $styleId)->current()->exists();

        $id = $existing
            ? StoredProcedure::callReturning('sp_supersede_consumption', [
                $styleId,
                $reason,
                ActingContext::userId(),
                $copyLines ? 1 : 0,
            ], ['consumption_id'])['consumption_id']
            : $this->createFirstVersion($styleId, $reason);

        return StyleConsumption::query()
            ->with('items.material')
            ->findOrFail($id);
    }

    /**
     * The first version for a style that has never had one.
     *
     * The uniqueness rule in the database is what guarantees this cannot race
     * with another first version: a second insert with is_current = 1 for the
     * same style is refused, so the loser gets an error rather than a silent
     * duplicate.
     */
    private function createFirstVersion(int $styleId, string $reason): int
    {
        $style = DB::table('styles')->where('style_id', $styleId)->first();

        if (! $style) {
            throw new DomainRuleException('No such style.', 'not_found', 404);
        }

        return DB::table('style_consumptions')->insertGetId([
            'company_id' => $style->company_id ?? ActingContext::companyId(),
            'style_id' => $styleId,
            'version_no' => 1,
            'is_current' => 1,
            'status' => 'Draft',
            'effective_from' => now()->toDateString(),
            'revision_reason' => $reason,
            'prepared_by' => ActingContext::userId(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /**
     * Replace the lines of a version that is still being prepared.
     *
     * Refused once the version has been approved: an approved sheet is what
     * requirements were calculated from, so changing it would rewrite history.
     * Raise a new version instead.
     */
    public function replaceLines(StyleConsumption $consumption, array $lines): StyleConsumption
    {
        if ($consumption->status === 'Approved') {
            throw new DomainRuleException(
                'This version is approved and orders may already have been costed on it. '
                .'Raise a new version instead.',
                'version_approved'
            );
        }

        // A line is measured in whatever unit its material is held in, so the
        // caller need not repeat it. The column is not nullable — a consumption
        // figure without a unit means nothing.
        $materialUnits = DB::table('materials')
            ->whereIn('material_id', array_column($lines, 'material_id'))
            ->pluck('uom_id', 'material_id');

        DB::transaction(function () use ($consumption, $lines, $materialUnits) {
            $consumption->items()->delete();

            foreach ($lines as $line) {
                $uom = $line['uom_id'] ?? $materialUnits[$line['material_id']] ?? null;

                if ($uom === null) {
                    throw new DomainRuleException(
                        "Material {$line['material_id']} has no unit of measure, so a "
                        .'consumption figure for it would be meaningless. Set one on the material first.',
                        'no_unit_of_measure'
                    );
                }

                $consumption->items()->create([
                    'material_id' => $line['material_id'],
                    'type_id' => $line['type_id'] ?? null,
                    'colour_id' => $line['colour_id'] ?? null,
                    'size_id' => $line['size_id'] ?? null,
                    'uom_id' => $uom,
                    'consumption_per_unit' => $line['consumption_per_unit'],
                    'wastage_pct' => $line['wastage_pct'] ?? 0,
                    'remarks' => $line['remarks'] ?? null,
                ]);
            }
        });

        return $consumption->refresh()->load('items.material');
    }

    /**
     * Approve a version, making it the sheet requirements are calculated from.
     */
    public function approve(StyleConsumption $consumption): StyleConsumption
    {
        if (! $consumption->isCurrent()) {
            throw new DomainRuleException(
                'Only the current version can be approved; this one has been superseded.',
                'not_current'
            );
        }

        if ($consumption->items()->count() === 0) {
            throw new DomainRuleException(
                'A consumption sheet with no materials cannot be approved — nothing could be sourced from it.',
                'no_lines'
            );
        }

        $consumption->forceFill([
            'status' => 'Approved',
            'approved_by' => ActingContext::userId(),
            'approved_at' => now(),
        ])->save();

        return $consumption->refresh()->load('items.material');
    }

    /**
     * The version in force for a style, if any.
     */
    public function current(int $styleId): ?StyleConsumption
    {
        return StyleConsumption::query()
            ->with('items.material', 'items.unitOfMeasure')
            ->where('style_id', $styleId)
            ->current()
            ->first();
    }
}
