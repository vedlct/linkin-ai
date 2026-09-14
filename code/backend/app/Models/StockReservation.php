<?php

namespace App\Models;

/**
 * A soft claim on a lot, held for one order.
 *
 * Reservations are what make qty_available mean anything when several orders
 * want the same yarn. The claim itself is posted to the ledger as a movement —
 * that is what moves the lot's qty_reserved — and this row is the order-facing
 * record of who is holding it and why.
 *
 * po_id is not nullable, so a sample requirement covered from stock has a
 * ledger reservation and no row here: there is no order to hold it for.
 */
class StockReservation extends BaseModel
{
    protected $table = 'stock_reservations';

    protected $primaryKey = 'reservation_id';

    public $timestamps = false;

    protected $fillable = [
        'stock_item_id', 'po_id', 'reserved_qty', 'status', 'reserved_by',
    ];

    protected function casts(): array
    {
        return [
            'reserved_qty' => 'decimal:3',
            'released_qty' => 'decimal:3',
            'outstanding_qty' => 'decimal:3',
            'reserved_at' => 'datetime',
            'released_at' => 'datetime',
        ];
    }

    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }
}
