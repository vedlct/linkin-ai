<?php

namespace App\Models;

/**
 * One colour-and-size line of an order.
 *
 * The header's quantity is rolled up from these by a trigger, so an order's
 * total can never disagree with the breakdown it is made of.
 */
class PurchaseOrderItem extends BaseModel
{
    protected $table = 'po_items';

    protected $primaryKey = 'po_item_id';

    protected $fillable = [
        'po_id', 'distribution_id', 'colour_id', 'size_id',
        'order_qty', 'confirmed_qty', 'unit_price', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'order_qty' => 'decimal:2',
            'confirmed_qty' => 'decimal:2',
            'unit_price' => 'decimal:4',
        ];
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function size()
    {
        return $this->belongsTo(Size::class, 'size_id', 'size_id');
    }
}
