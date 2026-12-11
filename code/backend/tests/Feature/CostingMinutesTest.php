<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * An order or pre-booking entered in the system books machine time.
 *
 * The production dashboard counts quantity × costing minutes. Imported rows
 * carried their minutes from the master schedule, but an order or booking typed
 * in here had no way to say them — so it held no capacity at all, and a month
 * could look emptier than it was. Found by booking 20,000 pieces during the
 * end-to-end run and watching November's figure not move.
 */
class CostingMinutesTest extends TestCase
{
    private string $merch;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->merch] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    public function test_an_order_carries_its_costing_minutes_and_their_total(): void
    {
        $order = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 1000,
            'costing_minutes' => 45.5,
        ], $this->as($this->merch))->assertCreated()->json('data');

        $this->assertEquals(45.5, $order['costing_minutes']);
        $this->assertEquals(45500, $order['total_minutes']);

        // Changed by the administrator, who keeps the schedule, so it goes straight on.
        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);
        $updated = $this->putJson("/api/v1/orders/{$order['po_id']}", ['costing_minutes' => 60], $this->as($admin))
            ->assertOk()->json('data');

        $this->assertEquals(60000, $updated['total_minutes']);
    }

    public function test_a_pre_booking_carries_its_costing_minutes_and_their_total(): void
    {
        $booking = $this->postJson('/api/v1/pre-bookings', [
            'buyer_id' => $this->makeBuyer(),
            'booking_month' => now()->addMonths(3)->startOfMonth()->toDateString(),
            'booking_qty' => 20000,
            'costing_minutes' => 62,
        ], $this->as($this->merch))->assertCreated()->json('data');

        $this->assertEquals(62, $booking['costing_minutes']);
        $this->assertEquals(1240000, $booking['total_minutes']);
    }

    public function test_costing_minutes_cannot_be_negative(): void
    {
        $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_qty' => 100,
            'costing_minutes' => -5,
        ], $this->as($this->merch))->assertStatus(422);
    }
}
