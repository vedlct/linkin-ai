<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * The order actually placed with a yarn or accessories supplier.
 *
 * received_qty is a running total written by the delivery-batch trigger, not a
 * figure anybody types, and pending_qty is generated from it. An order's
 * standing is therefore always what its batches add up to — there is no way to
 * mark an order received without a lot having arrived.
 *
 * is_overdue is set by a scheduled refresh rather than computed on read: a
 * report that says "eleven overdue" and a screen that says "twelve" because
 * they ran a minute apart is worse than both being an hour old.
 */
class YarnSupplierOrder extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'yarn_supplier_orders';

    protected $primaryKey = 'order_id';

    /** Statuses in which the order is still expecting yarn. */
    public const LIVE = ['Draft', 'Ordered', 'In Transit', 'Partially Received'];

    protected $fillable = [
        'order_no', 'request_id', 'quotation_id', 'po_id', 'supplier_id',
        'material_id', 'item_category', 'yarn_type', 'item_name', 'colour_id',
        'uom_id', 'ordered_qty', 'unit_price', 'currency_code',
        'expected_arrival', 'delivery_date', 'status', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'ordered_qty' => 'decimal:3',
            'received_qty' => 'decimal:3',
            'pending_qty' => 'decimal:3',
            'unit_price' => 'decimal:4',
            'order_value' => 'decimal:2',
            'is_overdue' => 'boolean',
            'ordered_at' => 'datetime',
            'expected_arrival' => 'date',
            'delivery_date' => 'date',
        ];
    }

    public function scopeLive($query)
    {
        return $query->whereIn('status', self::LIVE);
    }

    /**
     * How this order reads at a glance.
     *
     * Overdue beats everything: an order that is half received and three weeks
     * late is a late order, and calling it "Partially Received" is how a buyer
     * finds out about it from the buyer.
     */
    public function state(): string
    {
        return match (true) {
            $this->status === 'Cancelled' => 'Cancelled',
            $this->status === 'Fully Received' => 'Received',
            (bool) $this->is_overdue => 'Overdue',
            $this->status === 'Partially Received' => 'Part Received',
            $this->status === 'In Transit' => 'In Transit',
            $this->status === 'Draft' => 'Draft',
            default => 'Ordered',
        };
    }

    public function request()
    {
        return $this->belongsTo(YarnCheckRequest::class, 'request_id', 'request_id');
    }

    public function quotation()
    {
        return $this->belongsTo(SupplierQuotation::class, 'quotation_id', 'quotation_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function uom()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function batches()
    {
        return $this->hasMany(YarnDeliveryBatch::class, 'supplier_order_id', 'order_id');
    }

    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }
}
