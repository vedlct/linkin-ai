<?php

namespace App\Models;

/**
 * One material on a goods receipt.
 *
 * Three quantities, and they are not the same thing: what arrived, what was
 * accepted and what was rejected. Only the accepted quantity reaches the
 * ledger — rejected material is in the building but it is not stock, and
 * counting it as stock is how a store ends up short at the moment it matters.
 *
 * The accepted quantity advances the invoice line through a trigger, and the
 * invoice line advances the requirement. stock_item_id and movement_id are
 * written back after the ledger has taken it, so the line says exactly which
 * lot it became.
 */
class MaterialDeliveryReceiptLine extends BaseModel
{
    protected $table = 'material_delivery_receipt_lines';

    protected $primaryKey = 'line_id';

    public $timestamps = false;

    protected $fillable = [
        'receipt_id', 'pi_line_id', 'requirement_id', 'material_id', 'uom_id',
        'lot_no', 'received_qty', 'accepted_qty', 'rejected_qty',
        'stock_item_id', 'movement_id', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'received_qty' => 'decimal:3',
            'accepted_qty' => 'decimal:3',
            'rejected_qty' => 'decimal:3',
        ];
    }

    public function receipt()
    {
        return $this->belongsTo(MaterialDeliveryReceipt::class, 'receipt_id', 'receipt_id');
    }

    public function piLine()
    {
        return $this->belongsTo(SupplierPiLine::class, 'pi_line_id', 'line_id');
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function unitOfMeasure()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }
}
