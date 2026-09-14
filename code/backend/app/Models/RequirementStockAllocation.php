<?php

namespace App\Models;

/**
 * Which lot covered a requirement without buying anything.
 *
 * Without this table "covered from stock: 1,500 kg" would be a number with
 * nothing behind it. With it, the figure can be taken apart into the lots it
 * came from — which is what somebody asks for the moment the floor says the
 * yarn is not there.
 *
 * The requirement's stock_covered_qty follows from these rows through a
 * trigger; it is never written directly.
 */
class RequirementStockAllocation extends BaseModel
{
    protected $table = 'requirement_stock_allocations';

    protected $primaryKey = 'allocation_id';

    public $timestamps = false;

    protected $fillable = [
        'requirement_id', 'stock_item_id', 'allocated_qty', 'reservation_id', 'allocated_by',
    ];

    protected function casts(): array
    {
        return [
            'allocated_qty' => 'decimal:3',
            'allocated_at' => 'datetime',
        ];
    }

    public function requirement()
    {
        return $this->belongsTo(RawMaterialRequirement::class, 'requirement_id', 'requirement_id');
    }

    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }

    public function allocatedBy()
    {
        return $this->belongsTo(User::class, 'allocated_by', 'user_id');
    }
}
