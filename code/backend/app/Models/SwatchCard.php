<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Shade approval, which gates bulk knitting.
 *
 * A swatch is knitted from the delivered lot and sent to the buyer: until it
 * comes back approved, the yarn is in the store but must not go up to the
 * floor. That is the whole point of the card — it is the difference between
 * "the yarn has arrived" and "the yarn may be used".
 *
 * Rejection carries a reason and the card is resubmitted rather than replaced,
 * so the history of a shade argument survives. "Resubmit" is a status of its
 * own for the same reason: it says the buyer asked again, not that nobody
 * has looked yet.
 */
class SwatchCard extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'swatch_cards';

    protected $primaryKey = 'swatch_id';

    /** created_at only; submitted_at and approved_at carry the timeline. */
    public $timestamps = false;

    protected $fillable = [
        'swatch_no', 'po_id', 'supplier_order_id', 'batch_id', 'colour_id',
        'submitted_at', 'approval_status', 'approved_by', 'approved_at',
        'rejection_reason', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'submitted_at' => 'datetime',
            'approved_at' => 'datetime',
        ];
    }

    public function scopePending($query)
    {
        return $query->whereIn('approval_status', ['Pending', 'Resubmit']);
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function supplierOrder()
    {
        return $this->belongsTo(YarnSupplierOrder::class, 'supplier_order_id', 'order_id');
    }

    public function batch()
    {
        return $this->belongsTo(YarnDeliveryBatch::class, 'batch_id', 'batch_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function testReports()
    {
        return $this->hasMany(YarnTestReport::class, 'swatch_id', 'swatch_id');
    }

    public function approvedBy()
    {
        return $this->belongsTo(User::class, 'approved_by', 'user_id');
    }
}
