<?php

namespace App\Models;

/**
 * A buyer's own field, carried onto a live order.
 *
 * Victoria's Secret sends a floorset date, CELIO an RFID supplier, Beaumanoir a
 * URL for the style. None of them belong in purchase_orders — widening that table
 * for every buyer's habits is how a schema stops being readable — and none of
 * them should be lost either, because they are why the merchandiser remembers to
 * order the RFID tags.
 */
class PurchaseOrderExtra extends BaseModel
{
    protected $table = 'purchase_order_extras';

    protected $primaryKey = 'extra_id';

    protected $fillable = ['po_id', 'field_key', 'field_value', 'source_file_id', 'created_by'];

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function definition()
    {
        return $this->belongsTo(PoFieldDefinition::class, 'field_key', 'field_key');
    }
}
