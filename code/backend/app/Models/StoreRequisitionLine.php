<?php

namespace App\Models;

/**
 * One material on a requisition, and how much of it the store has sent.
 *
 * pending_qty is what the floor is still waiting for; it is the difference the
 * store works from, so it lives beside the two figures it comes from.
 */
class StoreRequisitionLine extends BaseModel
{
    protected $table = 'store_requisition_lines';

    protected $primaryKey = 'line_id';

    public $timestamps = false;

    /**
     * pending_qty is absent deliberately: the database generates it from the
     * two figures above, and offering it here would let a caller send a value
     * MySQL then refuses.
     */
    protected $fillable = [
        'requisition_id', 'material_id', 'uom_id',
        'requested_qty', 'issued_qty', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'requested_qty' => 'decimal:3',
            'issued_qty' => 'decimal:3',
            'pending_qty' => 'decimal:3',
        ];
    }

    public function requisition()
    {
        return $this->belongsTo(StoreRequisition::class, 'requisition_id', 'requisition_id');
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function uom()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }
}
