<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\PreBooking;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Capacity promised to a buyer before firm orders exist.
 *
 * The reconciliation is the point. A booking says twelve thousand pieces in
 * March; orders are raised against it over the following weeks; and the
 * question the management reports ask is how much of that twelve thousand ever
 * materialised. If the confirmed figure were typed, the answer would be
 * whatever somebody last remembered to update.
 *
 * So the answer is not typed. Linking an order writes how much of the booking
 * that order consumes, and the variance report sums those links. The
 * confirmed_qty column beside them is what somebody declared the buyer would
 * confirm; the report shows both and the gap between them, and nothing here
 * overwrites one with the other.
 */
class PreBookingService
{
    /**
     * Record a booking.
     *
     * The month is stored as its first day — the table says so, and a booking
     * for "March" that sorts differently from another booking for "March" is
     * the kind of fault that only shows up in a report six weeks later.
     */
    public function create(array $input): PreBooking
    {
        $companyId = ActingContext::companyId();
        $month = Carbon::parse($input['booking_month'])->startOfMonth()->toDateString();

        if (! empty($input['booking_no'])) {
            $taken = PreBooking::query()
                ->withoutCompanyScope()
                ->where('booking_no', $input['booking_no'])
                ->exists();

            if ($taken) {
                throw new DomainRuleException(
                    "Booking number {$input['booking_no']} is already in use.",
                    'duplicate_booking_number',
                    409
                );
            }
        }

        $booking = new PreBooking;
        $booking->fill([
            'booking_no' => $input['booking_no'] ?? null,
            'buyer_id' => $input['buyer_id'],
            'style_id' => $input['style_id'] ?? null,
            'season_id' => $input['season_id'] ?? null,
            // The "GG" column on the client's own pre-booking sheet.
            'gauge_id' => $input['gauge_id'] ?? null,
            'booking_month' => $month,
            'booking_qty' => $input['booking_qty'],
            // Minutes per piece the booking is planned at. Without it the booking
            // holds no machine time on the production dashboard.
            'costing_minutes' => $input['costing_minutes'] ?? null,
            'inspection_date' => $input['inspection_date'] ?? null,
            'status' => 'Pending',
            'remarks' => $input['remarks'] ?? null,
            'created_by' => ActingContext::userId(),
        ]);
        $booking->company_id = $companyId;
        $booking->save();

        return $booking->refresh();
    }

    public function update(PreBooking $booking, array $input): PreBooking
    {
        if ($booking->status === 'Cancelled') {
            throw new DomainRuleException(
                'This booking was cancelled. Raise a new one rather than reviving it — the '
                .'reports measure against what was promised, and a cancelled promise is part '
                .'of that history.',
                'booking_cancelled'
            );
        }

        $linked = $this->linkedQty($booking);

        if (array_key_exists('booking_qty', $input) && (float) $input['booking_qty'] < $linked) {
            throw new DomainRuleException(
                'Orders worth '.rtrim(rtrim(number_format($linked, 2, '.', ''), '0'), '.')
                .' have already been raised against this booking, so it cannot be cut below '
                .'that. The variance report would then read as a buyer who over-ordered, which '
                .'is not what happened.',
                'below_linked'
            );
        }

        $fields = array_intersect_key($input, array_flip([
            'booking_qty', 'confirmed_qty', 'style_id', 'season_id', 'gauge_id',
            'costing_minutes', 'inspection_date', 'remarks',
        ]));

        if (array_key_exists('booking_month', $input)) {
            $fields['booking_month'] = Carbon::parse($input['booking_month'])->startOfMonth()->toDateString();
        }

        $booking->fill($fields)->save();

        return $booking->refresh();
    }

    /**
     * Say that an order was raised against a booking.
     *
     * The applied quantity is how much of the booking this order consumes,
     * which is usually the order's confirmed quantity but need not be: one
     * order can be split across two months' bookings, and two orders can share
     * one.
     */
    public function linkOrder(PreBooking $booking, int $poId, ?float $appliedQty): PreBooking
    {
        if ($booking->status === 'Cancelled') {
            throw new DomainRuleException(
                'A cancelled booking does not take orders.',
                'booking_cancelled'
            );
        }

        $order = PurchaseOrder::query()->find($poId);

        if (! $order) {
            throw new DomainRuleException('No such order.', 'not_found', 404);
        }

        if ((int) $order->buyer_id !== (int) $booking->buyer_id) {
            throw new DomainRuleException(
                'That order is for a different buyer. A booking is a promise to one buyer, and '
                .'filling it with another buyer\'s order would make the variance report '
                .'meaningless.',
                'buyer_mismatch'
            );
        }

        $applied = $appliedQty ?? (float) $order->confirmed_qty;

        if ($applied <= 0) {
            throw new DomainRuleException(
                "Order {$order->po_number} has no confirmed quantity yet, so there is nothing "
                .'to count against the booking. Confirm the quantity first, or say how much of '
                .'the booking it takes.',
                'nothing_to_apply'
            );
        }

        $alreadyElsewhere = (float) DB::table('pre_booking_orders')
            ->where('po_id', $poId)
            ->where('booking_id', '<>', $booking->getKey())
            ->sum('applied_qty');

        if ($alreadyElsewhere + $applied > (float) $order->confirmed_qty + 0.001) {
            throw new DomainRuleException(
                'This order is already counted against another booking for '
                .rtrim(rtrim(number_format($alreadyElsewhere, 2, '.', ''), '0'), '.')
                .'. Counting it twice would show two bookings converting on one order.',
                'order_over_applied'
            );
        }

        DB::table('pre_booking_orders')->updateOrInsert(
            ['booking_id' => $booking->getKey(), 'po_id' => $poId],
            ['applied_qty' => $applied, 'linked_at' => now()],
        );

        $this->settle($booking->refresh());

        return $booking->refresh();
    }

    public function unlinkOrder(PreBooking $booking, int $poId): PreBooking
    {
        DB::table('pre_booking_orders')
            ->where('booking_id', $booking->getKey())
            ->where('po_id', $poId)
            ->delete();

        $this->settle($booking->refresh());

        return $booking->refresh();
    }

    public function cancel(PreBooking $booking, ?string $reason): PreBooking
    {
        if ($this->linkedQty($booking) > 0) {
            throw new DomainRuleException(
                'Orders have already been raised against this booking. Cancel those, or leave '
                .'the booking to close at what it actually converted — the reports measure '
                .'what was promised against what came.',
                'already_converted'
            );
        }

        $booking->forceFill([
            'status' => 'Cancelled',
            'remarks' => $reason ?? $booking->remarks,
        ])->save();

        return $booking->refresh();
    }

    /**
     * Keep the status in step with what has actually converted.
     *
     * Read off the linked orders rather than the declared figure: the status is
     * a statement about what happened, and the declared figure is a statement
     * about what somebody expected.
     */
    private function settle(PreBooking $booking): void
    {
        if ($booking->status === 'Cancelled') {
            return;
        }

        $linked = $this->linkedQty($booking);
        $booked = (float) $booking->booking_qty;

        $status = match (true) {
            $linked <= 0 => 'Pending',
            $linked >= $booked - 0.001 => 'Confirmed',
            default => 'Partially Confirmed',
        };

        if ($status !== $booking->status) {
            $booking->forceFill(['status' => $status])->save();
        }
    }

    /** What the orders linked to this booking actually come to. */
    public function linkedQty(PreBooking $booking): float
    {
        return (float) DB::table('pre_booking_orders')
            ->where('booking_id', $booking->getKey())
            ->sum('applied_qty');
    }
}
