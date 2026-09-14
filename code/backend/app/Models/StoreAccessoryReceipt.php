<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * One accessories delivery, as a header with lines.
 *
 * Accessories arrive differently from yarn: a single challan carries buttons,
 * labels, zips and polybags together, in small quantities, often from one
 * supplier for several orders' worth of trims. Recording each as its own
 * receipt would mean typing the same challan seven times, so the header holds
 * what is true of the delivery and the lines hold what actually came.
 *
 * The header is immutable once created — the client's own note on the table.
 * What changes afterwards is the lines' inspection, and that is where the
 * quantities are settled.
 */
class StoreAccessoryReceipt extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'store_accessory_receipts';

    protected $primaryKey = 'receipt_id';

    /** created_at only; what happens next is an inspection. */
    public $timestamps = false;

    protected $fillable = [
        'receipt_no', 'po_id', 'supplier_id', 'supplier_order_id', 'challan_no',
        'batch_number', 'receive_date', 'location_id', 'status', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'receive_date' => 'date',
        ];
    }

    public function scopeAwaitingInspection($query)
    {
        return $query->whereIn('status', ['Received', 'Under Inspection']);
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function supplierOrder()
    {
        return $this->belongsTo(YarnSupplierOrder::class, 'supplier_order_id', 'order_id');
    }

    public function location()
    {
        return $this->belongsTo(StockLocation::class, 'location_id', 'location_id');
    }

    public function lines()
    {
        return $this->hasMany(StoreAccessoryReceiptLine::class, 'receipt_id', 'receipt_id');
    }

    public function inspections()
    {
        return $this->hasMany(StoreInspection::class, 'receipt_id', 'receipt_id');
    }

    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }
}
