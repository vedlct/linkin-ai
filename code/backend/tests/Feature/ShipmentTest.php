<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The container, and what goes in it.
 *
 * The loading list is the point of these tests. sp_release_shipment refuses a
 * shipment carrying an order with an outstanding failed inspection, and it
 * finds those orders by joining through shipment_items — so until something
 * wrote them, a shipment was invisible to the one check standing between a bad
 * lot and the buyer. That block had never once fired.
 *
 * Two other things are protected here: a shipment carries one buyer's goods,
 * because one container goes to one consignee; and once it has gone, what it
 * carried is what was declared to customs and to the bank, and is not
 * re-written.
 */
class ShipmentTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------------- the booking

    public function test_a_shipment_is_booked_empty(): void
    {
        $response = $this->postJson('/api/v1/shipments', [
            'buyer_id' => $this->aBuyer(),
            'shipment_mode' => 'Sea',
            'port_of_loading' => 'Chattogram',
            'planned_ship_date' => now()->addMonth()->toDateString(),
        ], $this->as($this->token));

        $response->assertCreated();

        $this->assertSame('Planned', $response->json('data.status'));
        $this->assertEquals(
            0,
            $response->json('data.total_qty'),
            'A container is booked against a sailing weeks before anybody knows what will make it.'
        );
    }

    public function test_what_it_carries_is_the_sum_of_what_was_loaded(): void
    {
        $shipmentId = $this->aShipment();

        $response = $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [
                ['po_id' => $this->anOrder(), 'shipped_qty' => 3000, 'carton_count' => 120],
                ['po_id' => $this->anotherOrder(), 'shipped_qty' => 1500, 'carton_count' => 60],
            ],
        ], $this->as($this->token));

        $response->assertOk();

        $this->assertCount(2, $response->json('data.items'));
        $this->assertEquals(
            4500,
            $response->json('data.total_qty'),
            'A trigger keeps it, so a shipment cannot claim to carry more than it was given.'
        );
    }

    public function test_the_loading_list_is_replaced_whole(): void
    {
        $shipmentId = $this->aShipment();

        $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [['po_id' => $this->anOrder(), 'shipped_qty' => 3000]],
        ], $this->as($this->token))->assertOk();

        $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [['po_id' => $this->anotherOrder(), 'shipped_qty' => 1500]],
        ], $this->as($this->token))->assertOk();

        $response = $this->getJson("/api/v1/shipments/{$shipmentId}", $this->as($this->token));

        $this->assertCount(
            1,
            $response->json('data.items'),
            'Three orders going out together is one decision; dropping one changes the other two.'
        );
        $this->assertEquals(1500, $response->json('data.total_qty'));
    }

    public function test_one_container_goes_to_one_consignee(): void
    {
        $shipmentId = $this->aShipment();

        $otherBuyer = $this->makeBuyer();
        $otherOrder = $this->makeOrder($otherBuyer);

        $response = $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [
                ['po_id' => $this->anOrder(), 'shipped_qty' => 3000],
                ['po_id' => $otherOrder, 'shipped_qty' => 500],
            ],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'buyer_mismatch',
            'Somebody\'s goods would go to the wrong company.'
        );
    }

    public function test_an_empty_container_is_not_a_shipment(): void
    {
        $shipmentId = $this->aShipment();

        $response = $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [],
        ], $this->as($this->token));

        $response->assertStatus(422);
    }

    // -------------------------------------------------------- the release

    public function test_a_shipment_is_not_declared_ready_while_it_is_empty(): void
    {
        $shipmentId = $this->aShipment();

        $response = $this->postJson(
            "/api/v1/shipments/{$shipmentId}/ready",
            [],
            $this->as($this->token)
        );

        $this->assertRefused(
            $response,
            'items_required',
            'A container declared ready and empty is one the quality check cannot see into.'
        );
    }

    public function test_a_loaded_shipment_goes(): void
    {
        $shipmentId = $this->aLoadedShipment();

        $this->postJson("/api/v1/shipments/{$shipmentId}/ready", [], $this->as($this->token))
            ->assertOk();

        $response = $this->postJson(
            "/api/v1/shipments/{$shipmentId}/release",
            [],
            $this->as($this->token)
        );

        $response->assertOk();
        $this->assertSame('Shipped', $response->json('data.status'));
        $this->assertNotNull($response->json('data.actual_ship_date'));
    }

    public function test_an_order_with_a_failed_inspection_holds_the_container(): void
    {
        $poId = $this->anOrder();
        $shipmentId = $this->aShipment();

        $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [['po_id' => $poId, 'shipped_qty' => 3000]],
        ], $this->as($this->token))->assertOk();

        $this->aFailedInspectionOn($poId, $shipmentId);

        $response = $this->postJson(
            "/api/v1/shipments/{$shipmentId}/release",
            [],
            $this->as($this->token)
        );

        // The refusal is sp_release_shipment's, found by joining through the
        // loading list — which is the whole reason the list has to exist.
        $this->assertSame(
            'rule_violation',
            $response->json('error.code'),
            'This check had never fired: nothing wrote the items it reads.'
        );

        $this->assertSame(
            'Planned',
            DB::table('shipments')->where('shipment_id', $shipmentId)->value('status'),
            'And the container is still here.'
        );
    }

    public function test_an_empty_shipment_cannot_be_released_past_the_check(): void
    {
        $shipmentId = $this->aShipment();

        $response = $this->postJson(
            "/api/v1/shipments/{$shipmentId}/release",
            [],
            $this->as($this->token)
        );

        $this->assertRefused(
            $response,
            'items_required',
            'With nothing loaded, the quality check has nothing to look at — which is not the '
            .'same as everything being fine.'
        );
    }

    // ------------------------------------------------- once it has gone

    public function test_what_it_carried_is_not_rewritten_after_it_leaves(): void
    {
        $shipmentId = $this->aLoadedShipment();

        $this->postJson("/api/v1/shipments/{$shipmentId}/ready", [], $this->as($this->token));
        $this->postJson("/api/v1/shipments/{$shipmentId}/release", [], $this->as($this->token))
            ->assertOk();

        $response = $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [['po_id' => $this->anOrder(), 'shipped_qty' => 99]],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'already_shipped',
            'The contents are what was declared to customs and to the bank.'
        );
    }

    public function test_the_documents_that_follow_it_can_still_be_filled_in(): void
    {
        $shipmentId = $this->aLoadedShipment();

        $this->postJson("/api/v1/shipments/{$shipmentId}/ready", [], $this->as($this->token));
        $this->postJson("/api/v1/shipments/{$shipmentId}/release", [], $this->as($this->token))
            ->assertOk();

        $response = $this->patchJson("/api/v1/shipments/{$shipmentId}", [
            'bl_awb_no' => 'MAEU-4471203',
            'container_no' => 'MSKU1234567',
            'eta_destination' => now()->addMonths(2)->toDateString(),
        ], $this->as($this->token));

        $response->assertOk();
        $this->assertSame('MAEU-4471203', $response->json('data.bl_awb_no'));
    }

    public function test_changing_the_sailing_date_after_it_has_gone_is_refused(): void
    {
        $shipmentId = $this->aLoadedShipment();

        $this->postJson("/api/v1/shipments/{$shipmentId}/ready", [], $this->as($this->token));
        $this->postJson("/api/v1/shipments/{$shipmentId}/release", [], $this->as($this->token))
            ->assertOk();

        $response = $this->patchJson("/api/v1/shipments/{$shipmentId}", [
            'planned_ship_date' => now()->addYear()->toDateString(),
        ], $this->as($this->token));

        $this->assertRefused($response, 'already_shipped', 'The delay is what it was.');
    }

    // ------------------------------------------------------- the summary

    public function test_the_summary_counts_what_is_waiting_to_go(): void
    {
        $before = $this->getJson('/api/v1/shipments/summary', $this->as($this->token))->json('data');

        $this->aShipment();

        $after = $this->getJson('/api/v1/shipments/summary', $this->as($this->token))->json('data');

        $this->assertSame($before['planned'] + 1, $after['planned']);
    }

    public function test_the_other_company_does_not_see_this_one_s_shipments(): void
    {
        $shipmentId = $this->aShipment();

        ['token' => $otherToken] = $this->signIn('merch@linkin.ai', companyId: 2);

        $this->getJson("/api/v1/shipments/{$shipmentId}", $this->as($otherToken))
            ->assertNotFound();
    }

    // ----------------------------------------------------------- fixtures

    private function aShipment(): int
    {
        $response = $this->postJson('/api/v1/shipments', [
            'buyer_id' => $this->aBuyer(),
            'planned_ship_date' => now()->addMonth()->toDateString(),
        ], $this->as($this->token));

        $response->assertCreated();

        return $response->json('data.id');
    }

    private function aLoadedShipment(): int
    {
        $shipmentId = $this->aShipment();

        $this->putJson("/api/v1/shipments/{$shipmentId}/items", [
            'items' => [['po_id' => $this->anOrder(), 'shipped_qty' => 3000, 'carton_count' => 120]],
        ], $this->as($this->token))->assertOk();

        return $shipmentId;
    }

    /**
     * A lot that failed inspection on an order, with nobody having signed it
     * off and no passing re-inspection after it.
     */
    private function aFailedInspectionOn(int $poId, int $shipmentId): void
    {
        DB::table('qc_inspections')->insert([
            'company_id' => 1,
            'inspection_no' => 'QC-'.$this->unique(),
            'po_id' => $poId,
            'shipment_id' => $shipmentId,
            'checkpoint_id' => DB::table('qc_checkpoints')->value('checkpoint_id'),
            'inspection_stage' => 'Pre-Shipment',
            // The table insists the subject key matches the subject type.
            'subject_type' => 'shipment',
            'lot_qty' => 100,
            'inspected_qty' => 100,
            'rejected_qty' => 40,
            'verdict' => 'Failed',
            'rejection_reason' => 'Forty pieces with a dropped stitch at the rib.',
            'inspected_at' => now(),
            'created_at' => now(),
        ]);
    }

    private ?int $buyerId = null;

    private ?int $orderId = null;

    private ?int $secondOrderId = null;

    private function aBuyer(): int
    {
        return $this->buyerId ??= $this->makeBuyer();
    }

    private function anOrder(): int
    {
        return $this->orderId ??= $this->makeOrder($this->aBuyer());
    }

    private function anotherOrder(): int
    {
        return $this->secondOrderId ??= $this->makeOrder($this->aBuyer());
    }

    private function makeOrder(int $buyerId): int
    {
        $styleId = $this->makeStyle($buyerId);

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'TPO-'.$this->unique(),
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'order_qty' => 5000,
            'confirmed_qty' => 5000,
            'currency_code' => 'USD',
            'unit_price' => 10,
            'order_date' => now()->toDateString(),
            'delivery_date' => now()->addMonths(3)->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
