<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Goods arriving against an invoice.
 *
 * Q22 — one invoice may be delivered in several consignments, and each is its
 * own document with its own challan, date and store. A partial delivery is
 * recorded as a partial delivery rather than rounded up into a whole one, which
 * is what lets the pending quantity on an invoice line mean anything.
 *
 * The receipt does not move stock by itself. Its accepted lines do, through the
 * ledger, and the lot they land in is written back onto the line — so a bag of
 * yarn on the floor can be traced to the delivery it came in on and the invoice
 * that bought it.
 */
class MaterialDeliveryReceipt extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'material_delivery_receipts';

    /** created_at only; a receipt records what arrived on one day. */
    public $timestamps = false;

    protected $primaryKey = 'receipt_id';

    protected $fillable = [
        'receipt_no', 'pi_id', 'supplier_id', 'delivery_no',
        'challan_no', 'invoice_no', 'bl_awb_no', 'receive_date', 'location_id',
        'status', 'is_final_delivery', 'remarks', 'received_by',
    ];

    protected function casts(): array
    {
        return [
            'receive_date' => 'date',
            'is_final_delivery' => 'boolean',
            'created_at' => 'datetime',
        ];
    }

    public function lines()
    {
        return $this->hasMany(MaterialDeliveryReceiptLine::class, 'receipt_id', 'receipt_id');
    }

    public function pi()
    {
        return $this->belongsTo(SupplierPi::class, 'pi_id', 'pi_id');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function location()
    {
        return $this->belongsTo(StockLocation::class, 'location_id', 'location_id');
    }

    public function receivedBy()
    {
        return $this->belongsTo(User::class, 'received_by', 'user_id');
    }
}
