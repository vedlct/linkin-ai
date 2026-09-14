<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Pre-booking, and the reports that measure against it.
 *
 * A booking is capacity promised to a buyer before any firm order exists —
 * "roughly twelve thousand pieces in March". The four management reports all
 * ask one question of it: how much of that promise ever materialised.
 *
 * Which is why two quantities are kept apart and never merged. confirmed_qty is
 * what somebody declared; the orders actually linked are what happened. A
 * booking where those disagree is precisely the row the variance report exists
 * to surface, so nothing may quietly overwrite one with the other.
 *
 * The other half of this file is the company boundary. Two of the report views
 * used to sum BWSL and DISL into one row, which is not a leak but a wrong
 * number — and a wrong number that looks exactly like the right one, only
 * larger.
 */
class PreBookingTest extends TestCase
{
    private string $merchToken;

    private string $managementToken;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $this->managementToken] = $this->signIn('management@linkin.ai', companyId: 1);
    }

    // --------------------------------------------------------- the booking

    public function test_a_booking_records_a_promise_for_a_month(): void
    {
        $buyerId = $this->makeBuyer();

        $booking = $this->postJson('/api/v1/pre-bookings', [
            'buyer_id' => $buyerId,
            // Given mid-month on purpose: the table stores the first of the
            // month, and two bookings for March must sort together.
            'booking_month' => '2027-03-18',
            'booking_qty' => 12000,
        ], $this->as($this->merchToken))->assertCreated()->json('data');

        $this->assertSame('2027-03-01', $booking['booking_month']);
        $this->assertEquals(12000, $booking['booking_qty']);
        $this->assertEquals(0, $booking['linked_qty']);
        $this->assertSame('Open', $booking['conversion']);
        $this->assertSame('Pending', $booking['status']);
    }

    public function test_linking_an_order_converts_part_of_the_booking(): void
    {
        $context = $this->bookingWithOrder(12000, 5000);

        $booking = $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk()->json('data');

        $this->assertEquals(5000, $booking['linked_qty'], 'Taken from the order.');
        $this->assertEquals(7000, $booking['balance_qty']);
        $this->assertSame('Part Converted', $booking['conversion']);
        $this->assertSame('Partially Confirmed', $booking['status']);
    }

    public function test_a_booking_filled_in_full_says_so(): void
    {
        $context = $this->bookingWithOrder(5000, 5000);

        $booking = $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk()->json('data');

        $this->assertSame('Converted', $booking['conversion']);
        $this->assertSame('Confirmed', $booking['status']);
        $this->assertEquals(0, $booking['balance_qty']);
    }

    public function test_a_buyer_who_ordered_more_than_they_booked_is_its_own_state(): void
    {
        $context = $this->bookingWithOrder(3000, 5000);

        $booking = $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk()->json('data');

        $this->assertSame(
            'Over Converted',
            $booking['conversion'],
            'Capacity promised to somebody else has been taken; that is not a full booking.'
        );
    }

    public function test_another_buyers_order_cannot_fill_a_booking(): void
    {
        $context = $this->bookingWithOrder(5000, 5000);
        $otherOrder = $this->makeOrder($this->makeBuyer(), 4000);

        $response = $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $otherOrder,
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'buyer_mismatch',
            'A booking is a promise to one buyer.'
        );
    }

    public function test_one_order_cannot_convert_two_bookings(): void
    {
        $context = $this->bookingWithOrder(5000, 5000);

        $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk();

        $second = $this->makeBooking($context['buyer_id'], 5000);

        $response = $this->postJson("/api/v1/pre-bookings/{$second}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'order_over_applied',
            'Counting one order twice would show two bookings converting on it.'
        );
    }

    public function test_an_order_may_be_split_across_two_months(): void
    {
        $context = $this->bookingWithOrder(5000, 5000);
        $second = $this->makeBooking($context['buyer_id'], 5000);

        $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
            'applied_qty' => 2000,
        ], $this->as($this->merchToken))->assertOk();

        $other = $this->postJson("/api/v1/pre-bookings/{$second}/orders", [
            'po_id' => $context['po_id'],
            'applied_qty' => 3000,
        ], $this->as($this->merchToken))->assertOk()->json('data');

        $this->assertEquals(3000, $other['linked_qty'], 'Five thousand split across two months.');
    }

    public function test_a_booking_cannot_be_cut_below_what_was_ordered(): void
    {
        $context = $this->bookingWithOrder(12000, 5000);

        $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk();

        $response = $this->patchJson("/api/v1/pre-bookings/{$context['booking_id']}", [
            'booking_qty' => 2000,
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'below_linked',
            'The variance report would read as a buyer who over-ordered, which is not what happened.'
        );
    }

    public function test_a_converted_booking_cannot_be_cancelled(): void
    {
        $context = $this->bookingWithOrder(5000, 5000);

        $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk();

        $response = $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/cancel", [
            'reason' => 'Never mind.',
        ], $this->as($this->merchToken));

        $this->assertRefused($response, 'already_converted', 'The orders exist; the promise was kept.');
    }

    public function test_unlinking_an_order_puts_the_booking_back(): void
    {
        $context = $this->bookingWithOrder(5000, 5000);

        $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk();

        $booking = $this->deleteJson(
            "/api/v1/pre-bookings/{$context['booking_id']}/orders/{$context['po_id']}",
            [],
            $this->as($this->merchToken)
        )->assertOk()->json('data');

        $this->assertEquals(0, $booking['linked_qty']);
        $this->assertSame('Pending', $booking['status']);
    }

    // -------------------------------------------- the declared figure apart

    public function test_the_declared_figure_and_the_real_orders_are_reported_apart(): void
    {
        $context = $this->bookingWithOrder(12000, 5000);

        // Somebody declares the buyer will confirm ten thousand …
        $this->patchJson("/api/v1/pre-bookings/{$context['booking_id']}", [
            'confirmed_qty' => 10000,
        ], $this->as($this->merchToken))->assertOk();

        // … and five thousand actually arrives.
        $booking = $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk()->json('data');

        $this->assertEquals(10000, $booking['declared_confirmed_qty']);
        $this->assertEquals(5000, $booking['linked_qty']);
        $this->assertEquals(
            5000,
            $booking['reconciliation_gap'],
            'The gap is the whole reason both figures are kept.'
        );
    }

    // ------------------------------------------------------------ reports

    public function test_the_variance_report_shows_the_gap(): void
    {
        $context = $this->bookingWithOrder(12000, 5000);

        $this->patchJson("/api/v1/pre-bookings/{$context['booking_id']}", [
            'confirmed_qty' => 10000,
        ], $this->as($this->merchToken))->assertOk();

        $this->postJson("/api/v1/pre-bookings/{$context['booking_id']}/orders", [
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken))->assertOk();

        $row = collect(
            $this->getJson('/api/v1/reports/booking-vs-confirmed?gaps_only=1', $this->as($this->managementToken))
                ->assertOk()->json('data')
        )->firstWhere('booking_id', $context['booking_id']);

        $this->assertNotNull($row, 'A booking whose figures disagree belongs in this report.');
        $this->assertEquals(12000, $row['booking_qty']);
        $this->assertEquals(10000, $row['declared_confirmed_qty']);
        $this->assertEquals(5000, $row['linked_order_qty']);
        $this->assertEquals(5000, $row['reconciliation_gap']);
    }

    public function test_every_report_answers(): void
    {
        foreach ([
            '/api/v1/reports/dashboard',
            '/api/v1/reports/po-tracker',
            '/api/v1/reports/order-booking-summary',
            '/api/v1/reports/monthly-confirmed-qty',
            '/api/v1/reports/booking-vs-confirmed',
            '/api/v1/reports/production-summary',
        ] as $route) {
            $this->getJson($route, $this->as($this->managementToken))
                ->assertOk();
        }
    }

    public function test_the_monthly_report_no_longer_adds_the_two_companies_together(): void
    {
        $rows = $this->getJson('/api/v1/reports/monthly-confirmed-qty', $this->as($this->managementToken))
            ->assertOk()->json('data');

        foreach ($rows as $row) {
            $this->assertSame(
                1,
                (int) $row['company_id'],
                'A BWSL manager must not be shown DISL quantities inside their own totals.'
            );
        }
    }

    public function test_the_production_summary_can_be_widened_deliberately(): void
    {
        $scoped = $this->getJson('/api/v1/reports/production-summary', $this->as($this->managementToken))
            ->assertOk()->json('data');

        foreach ($scoped as $row) {
            $this->assertSame(1, (int) $row['company_id']);
        }

        // The one report the client reads across both companies — but only when
        // asked, never by omission.
        $this->getJson('/api/v1/reports/production-summary?both_companies=1', $this->as($this->managementToken))
            ->assertOk();
    }

    public function test_a_designer_cannot_read_the_management_reports(): void
    {
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/reports/po-tracker', $this->as($design))->assertForbidden();
    }

    // ---------------------------------------------------------- fixtures

    /** @return array<string, int> */
    private function bookingWithOrder(float $bookingQty, float $orderQty): array
    {
        $buyerId = $this->makeBuyer();

        return [
            'buyer_id' => $buyerId,
            'booking_id' => $this->makeBooking($buyerId, $bookingQty),
            'po_id' => $this->makeOrder($buyerId, $orderQty),
        ];
    }

    private function makeBooking(int $buyerId, float $qty): int
    {
        return $this->postJson('/api/v1/pre-bookings', [
            'buyer_id' => $buyerId,
            'booking_month' => '2027-03-01',
            'booking_qty' => $qty,
        ], $this->as($this->merchToken))->assertCreated()->json('data.id');
    }

    private function makeOrder(int $buyerId, float $confirmedQty): int
    {
        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'TPB-'.$this->unique(),
            'buyer_id' => $buyerId,
            'style_id' => $this->makeStyle($buyerId),
            'order_type' => 'BULK',
            'order_qty' => $confirmedQty,
            'confirmed_qty' => $confirmedQty,
            'currency_code' => 'USD',
            'unit_price' => 10,
            'order_date' => now()->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
