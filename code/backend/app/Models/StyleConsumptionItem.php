<?php

namespace App\Models;

/**
 * One material line of a consumption sheet.
 *
 * gross_per_unit is computed by the database from consumption and wastage, so
 * the figure an order is costed on cannot be typed over.
 */
class StyleConsumptionItem extends BaseModel
{
    protected $table = 'style_consumption_items';

    protected $primaryKey = 'item_id';

    public $timestamps = false;

    protected $fillable = [
        'consumption_id', 'material_id', 'type_id', 'colour_id', 'size_id',
        'uom_id', 'consumption_per_unit', 'wastage_pct', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'consumption_per_unit' => 'decimal:5',
            'wastage_pct' => 'decimal:2',
            'gross_per_unit' => 'decimal:5',
        ];
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function unitOfMeasure()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }
}
