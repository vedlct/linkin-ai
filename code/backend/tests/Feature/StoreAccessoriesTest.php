<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Accessories and trims: buttons, labels, zips, polybags.
 *
 * Three things are being protected, and the third is the reason migration 054
 * was written:
 *
 *   A delivery is not stock. Accessories are the easiest thing in the building
 *   to put on a shelf and forget to check, so nothing reaches the ledger until
 *   a line has been inspected.
 *
 *   Re-inspecting moves the difference, not the total. A line that took 300 in
 *   and now accepts 500 has 200 more on the shelf, not 800 — the ledger records
 *   what physically happened.
 *
 *   An issue fills up the requisition it answers. Before 054 it did not: the
 *   store handed over every button a floor asked for, the requisition still
 *   read as fully pending, and the store — reading the same figure — would send
 *   them again.
 */
class StoreAccessoriesTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('store@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------------- the receiving

    public function test_a_delivery_is_recorded_as_one_challan_with_its_items(): void
    {
        $receipt = $this->receive([
            ['received_qty' => 5000],
            ['received_qty' => 1200, 'material_id' => $this->aSecondMaterial()],
        ]);

        $this->assertCount(2, $receipt['lines'], 'One challan, two items.');
        $this->assertEquals(6200, $receipt['received_qty']);
        $this->assertSame('Received', $receipt['status']);
    }

    public function test_a_delivery_with_no_lines_has_delivered_nothing(): void
    {
        $response = $this->postJson('/api/v1/store/receipts', [
            'po_id' => $this->anOrder(),
            'supplier_id' => $this->makeSupplier(),
            'location_id' => $this->aLocation(),
            'lines' => [],
        ], $this->as($this->token));

        // Caught by validation before the service sees it — min:1 on the array.
        $response->assertStatus(422);
    }

    public function test_one_item_cannot_be_entered_twice_on_one_delivery(): void
    {
        $material = $this->aMaterial();

        $response = $this->postJson('/api/v1/store/receipts', [
            'po_id' => $this->anOrder(),
            'supplier_id' => $this->makeSupplier(),
            'location_id' => $this->aLocation(),
            'lines' => [
                ['material_id' => $material['material_id'], 'uom_id' => $material['uom_id'], 'received_qty' => 3000],
                ['material_id' => $material['material_id'], 'uom_id' => $material['uom_id'], 'received_qty' => 2000],
            ],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'duplicate_item',
            'Two lines for one button would double what the store thinks arrived.'
        );
    }

    public function test_goods_at_the_gate_are_not_yet_on_the_shelf(): void
    {
        $materialId = $this->aMaterial()['material_id'];
        $before = $this->onHand($materialId);

        $this->receive([['received_qty' => 5000]]);

        $this->assertEquals(
            $before,
            $this->onHand($materialId),
            'Nothing reaches the ledger until the line has been inspected.'
        );
    }

    // ------------------------------------------------------ the inspecting

    public function test_accepting_a_line_is_what_puts_it_in_stock(): void
    {
        $materialId = $this->aMaterial()['material_id'];
        $receipt = $this->receive([['received_qty' => 5000]]);
        $before = $this->onHand($materialId);

        $response = $this->inspect($receipt['lines'][0]['id'], 4800, 200, 'Two hundred cracked.');

        $response->assertOk();
        $this->assertEquals($before + 4800, $this->onHand($materialId));
        $this->assertSame(
            'Partially Accepted',
            $response->json('data.status'),
            'The receipt follows its lines rather than being chosen.'
        );
    }

    public function test_a_receipt_whose_lines_are_all_clean_reads_as_accepted(): void
    {
        $receipt = $this->receive([
            ['received_qty' => 5000],
            ['received_qty' => 1200, 'material_id' => $this->aSecondMaterial()],
        ]);

        $this->inspect($receipt['lines'][0]['id'], 5000, 0);
        $response = $this->inspect($receipt['lines'][1]['id'], 1200, 0);

        $this->assertSame('Accepted', $response->json('data.status'));
    }

    public function test_a_receipt_with_a_line_nobody_has_looked_at_is_still_under_inspection(): void
    {
        $receipt = $this->receive([
            ['received_qty' => 5000],
            ['received_qty' => 1200, 'material_id' => $this->aSecondMaterial()],
        ]);

        $response = $this->inspect($receipt['lines'][0]['id'], 5000, 0);

        $this->assertSame(
            'Under Inspection',
            $response->json('data.status'),
            'A delivery marked Accepted with a line nobody has checked is how a bad lot gets out.'
        );
    }

    public function test_more_cannot_be_decided_than_the_challan_says_arrived(): void
    {
        $receipt = $this->receive([['received_qty' => 5000]]);

        $response = $this->postJson(
            "/api/v1/store/receipt-lines/{$receipt['lines'][0]['id']}/inspect",
            ['accepted_qty' => 4900, 'rejected_qty' => 300],
            $this->as($this->token)
        );

        // The refusal is the procedure's, so it holds for every route in.
        $this->assertSame('rule_violation', $response->json('error.code'));
    }

    public function test_a_rejection_has_to_say_why(): void
    {
        $receipt = $this->receive([['received_qty' => 5000]]);

        $response = $this->postJson(
            "/api/v1/store/receipt-lines/{$receipt['lines'][0]['id']}/inspect",
            ['accepted_qty' => 4000, 'rejected_qty' => 1000],
            $this->as($this->token)
        );

        $this->assertSame(
            'rule_violation',
            $response->json('error.code'),
            'Without a reason the supplier has nothing to correct.'
        );
    }

    public function test_re_inspecting_moves_the_difference_and_not_the_total(): void
    {
        $materialId = $this->aMaterial()['material_id'];
        $receipt = $this->receive([['received_qty' => 5000]]);
        $lineId = $receipt['lines'][0]['id'];

        $this->inspect($lineId, 3000, 2000, 'Two thousand off shade.');
        $after = $this->onHand($materialId);

        // The supplier replaced them; they are looked at again and pass.
        $this->inspect($lineId, 5000, 0);

        $this->assertEquals(
            $after + 2000,
            $this->onHand($materialId),
            'Five thousand accepted after three thousand already were is two thousand more, not five.'
        );
    }

    public function test_accepting_less_on_a_second_look_takes_the_difference_back_out(): void
    {
        $materialId = $this->aMaterial()['material_id'];
        $receipt = $this->receive([['received_qty' => 5000]]);
        $lineId = $receipt['lines'][0]['id'];

        $this->inspect($lineId, 5000, 0);
        $after = $this->onHand($materialId);

        $this->inspect($lineId, 4000, 1000, 'A thousand found broken after they were shelved.');

        $this->assertEquals($after - 1000, $this->onHand($materialId));
        $this->assertSame(
            'adjustment',
            DB::table('stock_movements')->orderByDesc('movement_id')->value('movement_type'),
            'Taking goods back out is an adjustment, not a pretence that the receipt never happened.'
        );
    }

    public function test_each_look_is_kept_as_its_own_attempt(): void
    {
        $receipt = $this->receive([['received_qty' => 5000]]);
        $lineId = $receipt['lines'][0]['id'];

        $this->inspect($lineId, 3000, 2000, 'Two thousand off shade.');
        $this->inspect($lineId, 5000, 0);

        $attempts = DB::table('store_inspections')
            ->where('line_id', $lineId)
            ->orderBy('attempt_no')
            ->get();

        $this->assertCount(2, $attempts, 'The first verdict is what the supplier was told.');
        $this->assertSame('Partially Approved', $attempts[0]->inspection_status);
        $this->assertSame('Approved', $attempts[1]->inspection_status);
        $this->assertSame('Two thousand off shade.', $attempts[0]->rejection_reason);
    }

    public function test_the_register_shows_every_verdict_rather_than_only_the_last(): void
    {
        $receipt = $this->receive([['received_qty' => 5000]]);
        $lineId = $receipt['lines'][0]['id'];

        $this->inspect($lineId, 3000, 2000, 'Two thousand off shade.');
        $this->inspect($lineId, 5000, 0);

        $register = $this->getJson(
            "/api/v1/store/inspections?receipt_id={$receipt['id']}",
            $this->as($this->token)
        );

        $this->assertCount(2, $register->json('data'));
    }

    // ------------------------------------------------- the asking and giving

    public function test_issuing_against_a_requisition_fills_it_up(): void
    {
        ['stock_item_id' => $stockItemId, 'material_id' => $materialId] = $this->lotOnShelf(5000);
        ['id' => $requisitionId, 'line_id' => $requisitionLineId] =
            $this->requisition($materialId, 5000);

        $this->postJson("/api/v1/store/requisitions/{$requisitionId}/approve", [], $this->as($this->token))
            ->assertOk();

        $response = $this->postJson('/api/v1/store/issues', [
            'requisition_id' => $requisitionId,
            'to_location_id' => $this->aFloor(),
            'lines' => [[
                'stock_item_id' => $stockItemId,
                'issued_qty' => 5000,
                'requisition_line_id' => $requisitionLineId,
            ]],
        ], $this->as($this->token));

        $response->assertCreated();

        $line = DB::table('store_requisition_lines')->where('line_id', $requisitionLineId)->first();

        $this->assertEquals(5000, $line->issued_qty, 'The request fills up as the goods leave.');
        $this->assertEquals(
            0,
            $line->pending_qty,
            'Before migration 054 this stayed at 5,000 and the store sent them twice.'
        );
        $this->assertSame(
            'Issued',
            DB::table('store_requisitions')->where('requisition_id', $requisitionId)->value('status')
        );
    }

    public function test_a_part_issue_leaves_the_requisition_partly_open(): void
    {
        ['stock_item_id' => $stockItemId, 'material_id' => $materialId] = $this->lotOnShelf(5000);
        ['id' => $requisitionId, 'line_id' => $requisitionLineId] =
            $this->requisition($materialId, 5000);

        $this->postJson('/api/v1/store/issues', [
            'requisition_id' => $requisitionId,
            'to_location_id' => $this->aFloor(),
            'lines' => [[
                'stock_item_id' => $stockItemId,
                'issued_qty' => 2000,
                'requisition_line_id' => $requisitionLineId,
            ]],
        ], $this->as($this->token))->assertCreated();

        $this->assertEquals(
            3000,
            DB::table('store_requisition_lines')->where('line_id', $requisitionLineId)->value('pending_qty')
        );
        $this->assertSame(
            'Partially Issued',
            DB::table('store_requisitions')->where('requisition_id', $requisitionId)->value('status')
        );
    }

    public function test_issuing_takes_the_goods_off_the_shelf(): void
    {
        ['stock_item_id' => $stockItemId, 'material_id' => $materialId] = $this->lotOnShelf(5000);
        $before = $this->onHand($materialId);

        $response = $this->postJson('/api/v1/store/issues', [
            'po_id' => $this->anOrder(),
            'to_stage' => 'Finishing',
            'to_location_id' => $this->aFloor(),
            'received_by_name' => 'Floor supervisor',
            'lines' => [['stock_item_id' => $stockItemId, 'issued_qty' => 1200]],
        ], $this->as($this->token));

        $response->assertCreated();
        $this->assertEquals($before - 1200, $this->onHand($materialId));
        $this->assertNotNull(
            $response->json('data.lines.0.movement_id'),
            'The line points at the ledger entry that moved the stock.'
        );
    }

    public function test_more_cannot_be_issued_than_the_lot_holds(): void
    {
        ['stock_item_id' => $stockItemId] = $this->lotOnShelf(5000);

        $response = $this->postJson('/api/v1/store/issues', [
            'po_id' => $this->anOrder(),
            'to_stage' => 'Packing',
            'to_location_id' => $this->aFloor(),
            'lines' => [['stock_item_id' => $stockItemId, 'issued_qty' => 99999]],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'insufficient_stock',
            'The whole note is turned back before any of it moves.'
        );
    }

    public function test_an_issue_note_has_to_say_where_the_goods_are_going(): void
    {
        ['stock_item_id' => $stockItemId] = $this->lotOnShelf(5000);

        $response = $this->postJson('/api/v1/store/issues', [
            'po_id' => $this->anOrder(),
            'to_stage' => 'Packing',
            'lines' => [['stock_item_id' => $stockItemId, 'issued_qty' => 10]],
        ], $this->as($this->token));

        $response->assertStatus(422);
    }

    public function test_a_requisition_is_approved_once_and_not_twice(): void
    {
        $materialId = $this->aMaterial()['material_id'];
        ['id' => $requisitionId] = $this->requisition($materialId, 500);

        $this->postJson("/api/v1/store/requisitions/{$requisitionId}/approve", [], $this->as($this->token))
            ->assertOk();

        $response = $this->postJson(
            "/api/v1/store/requisitions/{$requisitionId}/approve",
            [],
            $this->as($this->token)
        );

        $this->assertRefused($response, 'not_pending', 'It has already been agreed to.');
    }

    // ----------------------------------------------------- the order snapshot

    public function test_the_order_snapshot_follows_what_was_received_and_issued(): void
    {
        ['stock_item_id' => $stockItemId, 'po_id' => $poId] = $this->lotOnShelf(5000);

        $this->postJson('/api/v1/store/issues', [
            'po_id' => $poId,
            'to_stage' => 'Finishing',
            'to_location_id' => $this->aFloor(),
            'lines' => [['stock_item_id' => $stockItemId, 'issued_qty' => 1500]],
        ], $this->as($this->token))->assertCreated();

        $snapshot = DB::table('store_controller_po')->where('po_id', $poId)->first();

        $this->assertEquals(5000, $snapshot->received_qty);
        $this->assertEquals(1500, $snapshot->issued_qty);
        $this->assertEquals(
            3500,
            $snapshot->stock_balance,
            'Generated from the two above; nobody types a balance.'
        );
    }

    public function test_the_dashboard_counts_what_somebody_should_do_today(): void
    {
        $this->receive([['received_qty' => 5000]]);

        $dashboard = $this->getJson('/api/v1/store/dashboard', $this->as($this->token));

        $dashboard->assertOk();
        $this->assertGreaterThan(0, $dashboard->json('data.receipts_awaiting_inspection'));
        $this->assertGreaterThan(0, $dashboard->json('data.lines_awaiting_inspection'));
    }

    // --------------------------------------------------- the company boundary

    public function test_the_other_company_does_not_see_this_one_s_deliveries(): void
    {
        $receipt = $this->receive([['received_qty' => 5000]]);

        ['token' => $otherToken] = $this->signIn('store@linkin.ai', companyId: 2);

        $theirs = $this->getJson(
            "/api/v1/store/receipts?search={$receipt['receipt_no']}",
            $this->as($otherToken)
        );

        $this->assertCount(0, $theirs->json('data'));
    }

    // ----------------------------------------------------------- fixtures

    /** @param  array<int, array{received_qty: float}>  $lines */
    private function receive(array $lines): array
    {
        $material = $this->aMaterial();

        $response = $this->postJson('/api/v1/store/receipts', [
            'po_id' => $this->anOrder(),
            'supplier_id' => $this->makeSupplier(),
            'location_id' => $this->aLocation(),
            'challan_no' => 'CH-'.$this->unique(),
            'batch_number' => 'ACC-'.$this->unique(),
            'lines' => array_map(fn ($line) => [
                'material_id' => $line['material_id'] ?? $material['material_id'],
                'uom_id' => $material['uom_id'],
                'received_qty' => $line['received_qty'],
            ], $lines),
        ], $this->as($this->token));

        $response->assertCreated();

        return $response->json('data');
    }

    private function inspect(int $lineId, float $accepted, float $rejected, ?string $reason = null)
    {
        $response = $this->postJson("/api/v1/store/receipt-lines/{$lineId}/inspect", array_filter([
            'accepted_qty' => $accepted,
            'rejected_qty' => $rejected,
            'rejection_reason' => $reason,
        ], fn ($value) => $value !== null), $this->as($this->token));

        $response->assertOk();

        return $response;
    }

    /** A lot that has been inspected and is therefore actually on the shelf. */
    private function lotOnShelf(float $quantity): array
    {
        $material = $this->aMaterial();
        $receipt = $this->receive([['received_qty' => $quantity]]);

        $this->inspect($receipt['lines'][0]['id'], $quantity, 0);

        $fresh = $this->getJson(
            "/api/v1/store/receipts?search={$receipt['receipt_no']}",
            $this->as($this->token)
        );

        return [
            'stock_item_id' => $fresh->json('data.0.lines.0.stock_item_id'),
            'material_id' => $material['material_id'],
            'po_id' => $this->anOrder(),
        ];
    }

    private function requisition(int $materialId, float $quantity): array
    {
        $requisitionId = DB::table('store_requisitions')->insertGetId([
            'company_id' => 1,
            'requisition_no' => 'SRQ-'.$this->unique(),
            'po_id' => $this->anOrder(),
            'requesting_stage' => 'Finishing',
            'required_by_date' => now()->addWeek()->toDateString(),
            'status' => 'Pending',
            'requested_at' => now(),
        ]);

        $lineId = DB::table('store_requisition_lines')->insertGetId([
            'requisition_id' => $requisitionId,
            'material_id' => $materialId,
            'uom_id' => $this->aMaterial()['uom_id'],
            'requested_qty' => $quantity,
            'issued_qty' => 0,
        ]);

        return ['id' => $requisitionId, 'line_id' => $lineId];
    }

    private function onHand(int $materialId): float
    {
        return (float) DB::table('stock_items')
            ->where('material_id', $materialId)
            ->sum('qty_on_hand');
    }

    // --- reference data, made once per test ------------------------------

    private ?int $orderId = null;

    private ?array $material = null;

    private ?int $locationId = null;

    private ?int $floorId = null;

    private function anOrder(): int
    {
        if ($this->orderId !== null) {
            return $this->orderId;
        }

        $buyerId = $this->makeBuyer();
        $styleId = $this->makeStyle($buyerId);

        return $this->orderId = DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'TPO-'.$this->unique(),
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'order_qty' => 1000,
            'confirmed_qty' => 1000,
            'currency_code' => 'USD',
            'unit_price' => 10,
            'order_date' => now()->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /**
     * An accessory of this test's own.
     *
     * Shared with nobody: the assertions below count what is on hand for this
     * material, and one another test is also receiving would make them a
     * lottery.
     */
    private function aMaterial(): array
    {
        if ($this->material !== null) {
            return $this->material;
        }

        $uomId = (int) DB::table('units_of_measure')->where('uom_code', 'PCS')->value('uom_id')
            ?: (int) DB::table('units_of_measure')->orderBy('uom_id')->value('uom_id');

        $code = 'TACC-'.$this->unique();

        return $this->material = [
            'material_id' => DB::table('materials')->insertGetId([
                'company_id' => 1,
                'material_code' => $code,
                'material_name' => 'Test Button '.$code,
                'material_category' => 'Accessory',
                'uom_id' => $uomId,
                'is_active' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]),
            'uom_id' => $uomId,
        ];
    }

    /** A second accessory, for the tests that need a challan with two items. */
    private ?int $secondMaterial = null;

    private function aSecondMaterial(): int
    {
        if ($this->secondMaterial !== null) {
            return $this->secondMaterial;
        }

        $code = 'TACC2-'.$this->unique();

        return $this->secondMaterial = DB::table('materials')->insertGetId([
            'company_id' => 1,
            'material_code' => $code,
            'material_name' => 'Test Label '.$code,
            'material_category' => 'Accessory',
            'uom_id' => $this->aMaterial()['uom_id'],
            'is_active' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function aLocation(): int
    {
        return $this->locationId ??= (int) DB::table('stock_locations')
            ->where('company_id', 1)
            ->where('location_type', 'accessories_store')
            ->value('location_id');
    }

    private function aFloor(): int
    {
        return $this->floorId ??= (int) DB::table('stock_locations')
            ->where('company_id', 1)
            ->whereIn('location_type', ['knitting_floor', 'linking_floor', 'finishing_floor'])
            ->value('location_id');
    }

    private function makeSupplier(): int
    {
        $code = 'TSUP-'.$this->unique();

        return DB::table('suppliers')->insertGetId([
            'company_id' => 1,
            'supplier_code' => $code,
            'supplier_name' => 'Test Supplier '.$code,
            'supplier_type' => 'Accessories',
            'country' => 'Bangladesh',
            'default_currency' => 'USD',
            'lead_time_days' => 14,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
