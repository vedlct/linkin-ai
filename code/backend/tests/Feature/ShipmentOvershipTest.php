<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * A shipment cannot carry more of an order than is left to ship.
 *
 * The database has always refused it — shipped quantity may not pass the
 * confirmed quantity — but the refusal reached the screen as "the database
 * refused the operation", which tells a merchandiser nothing. Found by loading
 * an already-shipped order from the master schedule onto a second container.
 */
class ShipmentOvershipTest extends TestCase
{
    private string $merch;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->merch] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    private function shipment(int $buyerId): int
    {
        return $this->postJson('/api/v1/shipments', [
            'buyer_id' => $buyerId,
            'shipment_mode' => 'Sea',
            'planned_ship_date' => now()->addWeek()->toDateString(),
        ], $this->as($this->merch))->assertCreated()->json('data.id');
    }

    public function test_loading_more_than_is_left_to_ship_is_refused_with_the_figures(): void
    {
        $buyerId = $this->makeBuyer();
        $order = $this->postJson('/api/v1/orders', [
            'buyer_id' => $buyerId,
            'order_type' => 'BULK',
            'order_qty' => 500,
            'confirmed_qty' => 500,
        ], $this->as($this->merch))->assertCreated()->json('data');

        $first = $this->shipment($buyerId);
        $this->putJson("/api/v1/shipments/{$first}/items", [
            'items' => [['po_id' => $order['po_id'], 'shipped_qty' => 300]],
        ], $this->as($this->merch))->assertOk();

        $second = $this->shipment($buyerId);
        $response = $this->putJson("/api/v1/shipments/{$second}/items", [
            'items' => [['po_id' => $order['po_id'], 'shipped_qty' => 250]],
        ], $this->as($this->merch));

        $response->assertStatus(422)->assertJsonPath('error.code', 'over_shipped');
        $this->assertStringContainsString('200', $response->json('error.message'));

        // Changing the first container's own figure is not shipping it twice.
        $this->putJson("/api/v1/shipments/{$first}/items", [
            'items' => [['po_id' => $order['po_id'], 'shipped_qty' => 500]],
        ], $this->as($this->merch))->assertOk();
    }
}
