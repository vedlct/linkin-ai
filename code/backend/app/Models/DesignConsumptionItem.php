<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * What one garment takes of one material.
 *
 * The net figure and the wastage allowance are kept apart so a planner can see
 * what allowance they are carrying, and the gross is generated from the two —
 * a sheet cannot state a gross its own figures do not support, which is the
 * arithmetic every purchase downstream is built on.
 *
 * colour_id and size_id are set only where consumption actually differs by
 * them. A sweater's yarn varies by size and its main label does not, so a line
 * that names neither applies to the whole order.
 */
class DesignConsumptionItem extends BaseModel
{
    protected $table = 'design_consumption_items';

    protected $primaryKey = 'item_id';

    public $timestamps = false;

    /**
     * gross_per_unit is absent deliberately: the database computes it from the
     * net figure and the allowance.
     */
    protected $fillable = [
        'request_id', 'material_id', 'colour_id', 'size_id', 'uom_id', 'yarn_count',
        'combo_name', 'yarn_colour_name', 'yarn_colour_code', 'yarn_composition',
        'consumption_per_unit', 'wastage_pct', 'remarks',
    ];

    /**
     * A line reaches a company through the request, and the request through its
     * order — or, for a style sheet, its own company.
     */
    protected static function booted(): void
    {
        static::addGlobalScope('company', function (Builder $builder) {
            $companyId = ActingContext::companyId();

            if ($companyId === null) {
                if (ActingContext::isConsole()) {
                    return;
                }

                $builder->whereRaw('1 = 0');

                return;
            }

            $builder->whereIn(
                $builder->getModel()->qualifyColumn('request_id'),
                DB::table('design_consumption_requests AS r')
                    ->leftJoin('purchase_orders AS o', 'o.po_id', '=', 'r.po_id')
                    ->select('r.request_id')
                    // A style sheet has no order and carries the company itself.
                    ->where(fn ($q) => $q->where('o.company_id', $companyId)
                        ->orWhere(fn ($q) => $q->whereNull('r.po_id')->where('r.company_id', $companyId)))
            );
        });
    }

    protected function casts(): array
    {
        return [
            'consumption_per_unit' => 'decimal:8',
            'wastage_pct' => 'decimal:2',
            'gross_per_unit' => 'decimal:5',
        ];
    }

    public function request()
    {
        return $this->belongsTo(DesignConsumptionRequest::class, 'request_id', 'request_id');
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function size()
    {
        return $this->belongsTo(Size::class, 'size_id', 'size_id');
    }

    public function uom()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }
}
