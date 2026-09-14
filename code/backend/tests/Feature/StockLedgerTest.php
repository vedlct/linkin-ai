<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The ledger, and the hand-overs between floors.
 *
 * Every balance in the system is the sum of the ledger's entries, so the ledger
 * is not a report of the stock — it is the stock. Two things follow, and both
 * are tested here:
 *
 *   There is no write path. Movements arrive through the procedures that
 *   receive and issue, each carrying the document that caused it; a ledger an
 *   application can edit is not a ledger.
 *
 *   A lot's history adds up. Read oldest first, the running balance after the
 *   last entry is the quantity on hand — and if it is not, one of them is
 *   lying.
 *
 * The floor hand-overs ask the same question about garments. Knitting says it
 * sent 4,000 and linking says it received 3,940; the sixty pieces are somebody's
 * to explain, and the gap is generated so that no floor can declare it away.
 */
class StockLedgerTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        // The floors hold production; the ledger is read from the same module.
        ['token' => $this->token] = $this->signIn('admin@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------------------ the ledger

    public function test_receiving_yarn_writes_an_entry_that_names_the_document(): void
    {
        ['stock_item_id' => $stockItemId, 'batch_id' => $batchId] = $this->yarnOnTheShelf(500);

        $ledger = $this->getJson(
            "/api/v1/stock/movements?stock_item_id={$stockItemId}",
            $this->as($this->token)
        );

        $entry = collect($ledger->json('data'))->first();

        $this->assertSame('receipt', $entry['movement_type']);
        $this->assertSame('in', $entry['direction']);
        $this->assertEquals(500, $entry['quantity']);
        $this->assertSame(
            'yarn_delivery_batches',
            $entry['source_table'],
            'A movement always records what caused it.'
        );
        $this->assertSame($batchId, $entry['source_id']);
    }

    public function test_a_lot_s_history_adds_up_to_what_is_on_the_shelf(): void
    {
        ['stock_item_id' => $stockItemId] = $this->yarnOnTheShelf(500);

        $this->issue($stockItemId, 120);
        $this->issue($stockItemId, 80);

        $history = $this->getJson(
            "/api/v1/stock/lots/{$stockItemId}/history",
            $this->as($this->token)
        );

        $history->assertOk();

        $movements = collect($history->json('data.movements'));

        $this->assertCount(3, $movements, 'One receipt and two issues.');
        $this->assertEquals(
            $history->json('data.qty_on_hand'),
            $movements->last()['balance_after'],
            'The running balance after the last entry is the quantity on hand, or one of them '
            .'is lying.'
        );
        $this->assertEquals(300, $movements->last()['balance_after']);
    }

    public function test_an_issue_reads_as_leaving_rather_than_as_a_bare_number(): void
    {
        ['stock_item_id' => $stockItemId] = $this->yarnOnTheShelf(500);

        $this->issue($stockItemId, 120);

        $history = $this->getJson(
            "/api/v1/stock/lots/{$stockItemId}/history",
            $this->as($this->token)
        );

        $issue = collect($history->json('data.movements'))->firstWhere('movement_type', 'issue');

        $this->assertSame('out', $issue['direction']);
        $this->assertEquals(120, $issue['quantity']);
        $this->assertEquals(-120, $issue['signed_qty']);
    }

    public function test_the_ledger_offers_no_way_to_write_to_it(): void
    {
        $response = $this->postJson('/api/v1/stock/movements', [
            'stock_item_id' => 1,
            'movement_type' => 'receipt',
            'quantity' => 999,
        ], $this->as($this->token));

        // 405, not 404: the path exists and reading it is allowed. There is
        // simply no verb that writes, which is the point.
        $this->assertSame(
            405,
            $response->getStatusCode(),
            'A ledger an application can edit is not a ledger.'
        );
    }

    public function test_the_other_company_cannot_read_this_one_s_lot(): void
    {
        ['stock_item_id' => $stockItemId] = $this->yarnOnTheShelf(500);

        ['token' => $otherToken] = $this->signIn('admin@linkin.ai', companyId: 2);

        $this->getJson("/api/v1/stock/lots/{$stockItemId}/history", $this->as($otherToken))
            ->assertNotFound();
    }

    // ---------------------------------------------------- the shared read

    public function test_the_shelf_can_be_read_without_holding_the_yarn_module(): void
    {
        ['stock_item_id' => $stockItemId] = $this->yarnOnTheShelf(500);

        // A merchandiser wondering whether their order's yarn has landed holds
        // production, not yarn.
        ['token' => $merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);

        $poId = DB::table('stock_items')->where('stock_item_id', $stockItemId)->value('po_id');

        $lots = collect(
            $this->getJson("/api/v1/stock/inventory?po_id={$poId}", $this->as($merchToken))
                ->json('data')
        );

        $lot = $lots->firstWhere('stock_item_id', $stockItemId);

        $this->assertNotNull($lot);
        $this->assertEquals(500, $lot['qty_available']);
    }

    public function test_the_shelf_can_be_cut_by_what_is_on_it(): void
    {
        ['stock_item_id' => $stockItemId] = $this->yarnOnTheShelf(500);

        $accessories = collect(
            $this->getJson('/api/v1/stock/inventory?category=Accessory', $this->as($this->token))
                ->json('data')
        );

        $this->assertNull(
            $accessories->firstWhere('stock_item_id', $stockItemId),
            'A yarn lot is not an accessory, whichever screen is asking.'
        );
    }

    public function test_the_other_company_s_shelf_is_not_on_this_one_s(): void
    {
        ['stock_item_id' => $stockItemId] = $this->yarnOnTheShelf(500);

        ['token' => $otherToken] = $this->signIn('admin@linkin.ai', companyId: 2);

        $lots = collect(
            $this->getJson('/api/v1/stock/inventory', $this->as($otherToken))->json('data')
        );

        $this->assertNull($lots->firstWhere('stock_item_id', $stockItemId));
    }

    // -------------------------------------------------------- the hand-overs

    public function test_a_floor_hands_work_over_and_nothing_is_confirmed_yet(): void
    {
        $response = $this->postJson('/api/v1/transfers', [
            'po_id' => $this->anOrder(),
            'from_stage_id' => $this->stage('Knitting'),
            'to_stage_id' => $this->stage('Linking'),
            'transferred_qty' => 4000,
        ], $this->as($this->token));

        $response->assertCreated();

        $this->assertSame('Sent', $response->json('data.status'));
        $this->assertNull(
            $response->json('data.received_qty'),
            'Nothing is wrong yet, because nobody has looked.'
        );
        $this->assertEquals(0, $response->json('data.discrepancy_qty'));
        $this->assertSame('Awaiting count', $response->json('data.state'));
    }

    public function test_a_floor_does_not_hand_over_to_itself(): void
    {
        $stage = $this->stage('Knitting');

        $response = $this->postJson('/api/v1/transfers', [
            'po_id' => $this->anOrder(),
            'from_stage_id' => $stage,
            'to_stage_id' => $stage,
            'transferred_qty' => 4000,
        ], $this->as($this->token));

        $this->assertRefused($response, 'same_stage', 'There is no such movement.');
    }

    public function test_counts_that_agree_close_the_hand_over(): void
    {
        $id = $this->handOver(4000);

        $response = $this->postJson(
            "/api/v1/transfers/{$id}/receive",
            ['received_qty' => 4000],
            $this->as($this->token)
        );

        $response->assertOk();
        $this->assertSame('Received', $response->json('data.status'));
        $this->assertEquals(0, $response->json('data.discrepancy_qty'));
    }

    public function test_counts_that_disagree_become_a_dispute_rather_than_a_rounding(): void
    {
        $id = $this->handOver(4000);

        $response = $this->postJson(
            "/api/v1/transfers/{$id}/receive",
            ['received_qty' => 3940, 'remarks' => 'Sixty pieces not on the trolley.'],
            $this->as($this->token)
        );

        $response->assertOk();
        $this->assertSame('Disputed', $response->json('data.status'));
        $this->assertEquals(
            60,
            $response->json('data.discrepancy_qty'),
            'Generated by the database, so no floor can declare it away.'
        );
        $this->assertSame('Disputed', $response->json('data.state'));
    }

    public function test_a_short_count_has_to_say_what_happened(): void
    {
        $id = $this->handOver(4000);

        $response = $this->postJson(
            "/api/v1/transfers/{$id}/receive",
            ['received_qty' => 3940],
            $this->as($this->token)
        );

        $this->assertRefused(
            $response,
            'reason_required',
            '"Sixty missing" with nothing beside it tells the next shift nothing.'
        );
    }

    public function test_a_hand_over_is_not_counted_in_twice(): void
    {
        $id = $this->handOver(4000);

        $this->postJson("/api/v1/transfers/{$id}/receive", ['received_qty' => 4000], $this->as($this->token))
            ->assertOk();

        $response = $this->postJson(
            "/api/v1/transfers/{$id}/receive",
            ['received_qty' => 3000],
            $this->as($this->token)
        );

        $this->assertRefused($response, 'already_received', 'One count, taken once.');
    }

    public function test_closing_a_dispute_explains_it_rather_than_correcting_the_counts(): void
    {
        $id = $this->handOver(4000);

        $this->postJson(
            "/api/v1/transfers/{$id}/receive",
            ['received_qty' => 3940, 'remarks' => 'Sixty pieces not on the trolley.'],
            $this->as($this->token)
        )->assertOk();

        $response = $this->postJson(
            "/api/v1/transfers/{$id}/settle",
            ['explanation' => 'Found on the second trolley; already counted at linking.'],
            $this->as($this->token)
        );

        $response->assertOk();
        $this->assertSame('Received', $response->json('data.status'));
        $this->assertEquals(
            4000,
            $response->json('data.transferred_qty'),
            'The counts stay exactly as they were taken.'
        );
        $this->assertEquals(
            3940,
            $response->json('data.received_qty'),
            'Rewriting one to make them agree is how a floor\'s losses stop being visible.'
        );
        $this->assertEquals(60, $response->json('data.discrepancy_qty'));
    }

    public function test_a_dispute_cannot_be_closed_without_saying_why(): void
    {
        $id = $this->handOver(4000);

        $this->postJson(
            "/api/v1/transfers/{$id}/receive",
            ['received_qty' => 3940, 'remarks' => 'Short.'],
            $this->as($this->token)
        )->assertOk();

        $response = $this->postJson(
            "/api/v1/transfers/{$id}/settle",
            ['explanation' => ''],
            $this->as($this->token)
        );

        $response->assertStatus(422);
    }

    public function test_the_summary_counts_what_cannot_be_located(): void
    {
        $before = $this->getJson('/api/v1/transfers/summary', $this->as($this->token))->json('data');

        $this->handOver(4000);

        $disputed = $this->handOver(1000);
        $this->postJson(
            "/api/v1/transfers/{$disputed}/receive",
            ['received_qty' => 900, 'remarks' => 'A hundred short.'],
            $this->as($this->token)
        )->assertOk();

        $after = $this->getJson('/api/v1/transfers/summary', $this->as($this->token))->json('data');

        $this->assertSame($before['awaiting_count'] + 1, $after['awaiting_count']);
        $this->assertSame($before['disputed'] + 1, $after['disputed']);
        $this->assertEquals($before['qty_disputed'] + 100, $after['qty_disputed']);
    }

    // ----------------------------------------------------------- fixtures

    private function handOver(float $qty): int
    {
        $response = $this->postJson('/api/v1/transfers', [
            'po_id' => $this->anOrder(),
            'from_stage_id' => $this->stage('Knitting'),
            'to_stage_id' => $this->stage('Linking'),
            'transferred_qty' => $qty,
        ], $this->as($this->token));

        $response->assertCreated();

        return $response->json('data.id');
    }

    /**
     * Yarn that has arrived, been inspected and is therefore on the shelf.
     *
     * Through the module's own endpoints rather than by inserting rows: the
     * point of these tests is that the ledger records what actually happened,
     * and a row inserted behind the procedures would record nothing.
     */
    private function yarnOnTheShelf(float $quantity): array
    {
        ['token' => $yarnToken] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $material = $this->aMaterial();

        $request = $this->postJson('/api/v1/yarn/requests', [
            'po_id' => $this->anOrder(),
            'yarn_composition' => '100% Acrylic 2/28',
            'uom_id' => $material['uom_id'],
            'material_id' => $material['material_id'],
            'required_qty' => $quantity,
        ], $this->as($yarnToken));

        $request->assertCreated();

        $order = $this->postJson('/api/v1/yarn/orders', [
            'request_id' => $request->json('data.id'),
            'supplier_id' => $this->aSupplier(),
            'ordered_qty' => $quantity,
            'unit_price' => 4.5,
        ], $this->as($yarnToken));

        $order->assertCreated();

        $batch = $this->postJson("/api/v1/yarn/orders/{$order->json('data.id')}/batches", [
            'batch_number' => 'LOT-'.$this->unique(),
            'quantity' => $quantity,
        ], $this->as($yarnToken));

        $batch->assertCreated();

        $inspected = $this->postJson("/api/v1/yarn/batches/{$batch->json('data.id')}/inspect", [
            'accepted_qty' => $quantity,
            'rejected_qty' => 0,
            'location_id' => $this->aStore(),
        ], $this->as($yarnToken));

        $inspected->assertOk();

        return [
            'stock_item_id' => $inspected->json('data.stock_item_id'),
            'batch_id' => $batch->json('data.id'),
        ];
    }

    private function issue(int $stockItemId, float $quantity): void
    {
        ['token' => $yarnToken] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $this->postJson('/api/v1/yarn/issues', [
            'po_id' => $this->anOrder(),
            'to_location_id' => $this->aFloor(),
            'lines' => [['stock_item_id' => $stockItemId, 'issued_qty' => $quantity]],
        ], $this->as($yarnToken))->assertCreated();
    }

    private ?int $orderId = null;

    private ?array $material = null;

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
            'order_qty' => 5000,
            'confirmed_qty' => 5000,
            'currency_code' => 'USD',
            'unit_price' => 10,
            'order_date' => now()->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function aMaterial(): array
    {
        if ($this->material !== null) {
            return $this->material;
        }

        $uomId = (int) DB::table('units_of_measure')->where('uom_code', 'KG')->value('uom_id')
            ?: (int) DB::table('units_of_measure')->orderBy('uom_id')->value('uom_id');

        $code = 'TLEDGER-'.$this->unique();

        return $this->material = [
            'material_id' => DB::table('materials')->insertGetId([
                'company_id' => 1,
                'material_code' => $code,
                'material_name' => 'Ledger Test Yarn '.$code,
                'material_category' => 'Yarn',
                'uom_id' => $uomId,
                'is_active' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]),
            'uom_id' => $uomId,
        ];
    }

    private function aSupplier(): int
    {
        $code = 'TSUP-'.$this->unique();

        return DB::table('suppliers')->insertGetId([
            'company_id' => 1,
            'supplier_code' => $code,
            'supplier_name' => 'Test Supplier '.$code,
            'supplier_type' => 'Yarn',
            'country' => 'China',
            'default_currency' => 'USD',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function aStore(): int
    {
        return (int) DB::table('stock_locations')
            ->where('company_id', 1)
            ->where('location_type', 'yarn_store')
            ->value('location_id');
    }

    private function aFloor(): int
    {
        return (int) DB::table('stock_locations')
            ->where('company_id', 1)
            ->where('location_type', 'knitting_floor')
            ->value('location_id');
    }

    private function stage(string $code): int
    {
        return (int) DB::table('production_stages')->where('stage_code', $code)->value('prod_stage_id');
    }
}
