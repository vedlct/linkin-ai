<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Capacity promised to a buyer before any firm order exists.
 *
 * "Roughly twelve thousand pieces in March." It is a commitment of quantity and
 * capacity, and it is not the same thing as a sample round — a sample asks
 * whether the garment is acceptable and says nothing about how much will be
 * ordered. Q4 confirmed both stay, and neither gates the other.
 *
 * Four management reports measure against this: Initial Booking vs Confirmed
 * Balance, Month-wise Confirmed Quantity, Order Booking Summary and the
 * Management Summary. Removing pre-booking would remove all four.
 *
 * Two figures, deliberately not one. confirmed_qty is what somebody declared
 * the buyer would confirm; the orders actually linked to the booking are the
 * other. vw_initial_booking_cfmd_balance shows both and the gap between them,
 * because a booking whose declared figure and whose real orders disagree is
 * exactly the row a management report exists to surface. Nothing here quietly
 * overwrites one with the other.
 */
class PreBooking extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'pre_bookings';

    protected $primaryKey = 'booking_id';

    /** Bookings with quantity still to convert into firm orders. */
    public const OPEN = ['Pending', 'Partially Confirmed'];

    protected $fillable = [
        'booking_no', 'buyer_id', 'style_id', 'season_id', 'gauge_id',
        'booking_month', 'booking_qty',
        // What somebody declared the buyer would confirm. The orders actually
        // raised are counted separately, and the reports compare the two.
        'confirmed_qty',
        // Minutes per piece; total_minutes is generated from it by the database.
        'costing_minutes',
        'inspection_date', 'status', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'booking_month' => 'date',
            'booking_qty' => 'decimal:2',
            'costing_minutes' => 'decimal:2',
            'total_minutes' => 'decimal:2',
            'confirmed_qty' => 'decimal:2',
            'balance_qty' => 'decimal:2',
            'inspection_date' => 'date',
        ];
    }

    public function scopeOpen($query)
    {
        return $query->whereIn('status', self::OPEN);
    }

    /**
     * How far the booking has turned into real orders.
     *
     * Judged on the quantity of orders actually linked, not on the declared
     * figure — the whole reason both exist is that they can disagree.
     *
     * Over-converted is its own answer rather than a flavour of complete: a
     * buyer who ordered more than they booked has taken capacity that was
     * promised to somebody else, and a planner needs to see that as its own
     * thing rather than as a full booking.
     */
    public function conversion(float $linkedQty): string
    {
        $booked = (float) $this->booking_qty;

        return match (true) {
            $this->status === 'Cancelled' => 'Cancelled',
            $booked <= 0 => 'No Quantity',
            $linkedQty > $booked + 0.001 => 'Over Converted',
            $linkedQty >= $booked - 0.001 => 'Converted',
            $linkedQty > 0 => 'Part Converted',
            default => 'Open',
        };
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function season()
    {
        return $this->belongsTo(Season::class, 'season_id', 'season_id');
    }

    public function gauge()
    {
        return $this->belongsTo(Gauge::class, 'gauge_id', 'gauge_id');
    }

    /** The firm orders raised against this booking. */
    public function orders()
    {
        return $this->belongsToMany(PurchaseOrder::class, 'pre_booking_orders', 'booking_id', 'po_id')
            ->withPivot(['applied_qty', 'linked_at']);
    }

    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }
}
