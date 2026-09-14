<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The parts of a buyer's order that a colour × size grid cannot hold.
 *
 * Q27 settled seven formats as the launch set. Each needs something the grid
 * has no room for, and each of those things has a way of going wrong:
 *
 *   A dozen countries, each with its own transport mode and cargo closing date.
 *   These arrive as a set, so they are replaced as a set — merging by hand is
 *   how a country stays behind after the buyer drops it and the goods are made
 *   for nobody.
 *
 *   Five organisations on one order at five addresses. Folding them into the
 *   buyer would lose four, and the goods go to the wrong door.
 *
 *   Three numbers for one order, one of them the one that gets printed. Two
 *   marked primary means the wrong one eventually is.
 *
 *   Three price components adding up to the line price. A single unit_price
 *   keeps whichever somebody chose and silently loses the rest.
 */
class PoStructureTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------------ the references

    public function test_one_order_can_be_called_by_several_numbers(): void
    {
        $poId = $this->anOrder();

        $response = $this->putJson("/api/v1/orders/{$poId}/references", [
            'references' => [
                ['ref_type' => 'CPO', 'ref_value' => '4471203', 'is_primary' => true],
                ['ref_type' => 'VPO', 'ref_value' => 'VS-88120'],
                ['ref_type' => 'Customer PO', 'ref_value' => 'PINK-2026-114'],
            ],
        ], $this->as($this->token));

        $response->assertOk();

        $references = collect($response->json('data.references'));

        $this->assertCount(3, $references);
        $this->assertSame('CPO', $references->firstWhere('is_primary', true)['ref_type']);
    }

    public function test_only_one_number_can_be_the_one_that_gets_printed(): void
    {
        $poId = $this->anOrder();

        $response = $this->putJson("/api/v1/orders/{$poId}/references", [
            'references' => [
                ['ref_type' => 'CPO', 'ref_value' => '4471203', 'is_primary' => true],
                ['ref_type' => 'VPO', 'ref_value' => 'VS-88120', 'is_primary' => true],
            ],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'one_primary',
            'Two printed numbers means the wrong one eventually is.'
        );
    }

    public function test_the_same_number_cannot_be_listed_twice(): void
    {
        $poId = $this->anOrder();

        $response = $this->putJson("/api/v1/orders/{$poId}/references", [
            'references' => [
                ['ref_type' => 'CPO', 'ref_value' => '4471203'],
                ['ref_type' => 'CPO', 'ref_value' => '4471203'],
            ],
        ], $this->as($this->token));

        $this->assertRefused($response, 'duplicate_reference', 'One number, one row.');
    }

    public function test_references_are_replaced_as_a_set(): void
    {
        $poId = $this->anOrder();

        $this->putJson("/api/v1/orders/{$poId}/references", [
            'references' => [['ref_type' => 'CPO', 'ref_value' => 'OLD-1']],
        ], $this->as($this->token))->assertOk();

        $response = $this->putJson("/api/v1/orders/{$poId}/references", [
            'references' => [['ref_type' => 'CPO', 'ref_value' => 'NEW-1']],
        ], $this->as($this->token));

        $references = collect($response->json('data.references'));

        $this->assertCount(1, $references, 'A re-read is a new set, not an addition to the old.');
        $this->assertSame('NEW-1', $references->first()['ref_value']);
    }

    // --------------------------------------------------------- the parties

    public function test_five_organisations_can_be_named_on_one_order(): void
    {
        $poId = $this->anOrder();

        $response = $this->putJson("/api/v1/orders/{$poId}/parties", [
            'parties' => [
                ['role_type' => 'customer', 'party_name' => 'Lane Bryant'],
                ['role_type' => 'ship_to', 'party_name' => 'LB DC Columbus', 'address' => 'Ohio'],
                ['role_type' => 'vendor', 'party_name' => 'MGF Sourcing'],
                ['role_type' => 'factory', 'party_name' => 'Best Wool Sweaters Ltd.'],
                ['role_type' => 'bill_to', 'party_name' => 'MGF Sourcing US'],
            ],
        ], $this->as($this->token));

        $response->assertOk();

        $parties = collect($response->json('data.parties'));

        $this->assertCount(5, $parties);
        $this->assertSame(
            'LB DC Columbus',
            $parties->firstWhere('role_type', 'ship_to')['party_name'],
            'The goods go to the ship-to, not to the customer.'
        );
        $this->assertSame('Ohio', $parties->firstWhere('role_type', 'ship_to')['address']);
    }

    public function test_a_buyer_s_warehouse_is_found_again_on_the_next_order(): void
    {
        // One buyer, two orders — which is the case that matters. A warehouse
        // of the same name under a different buyer is a different warehouse,
        // and is deliberately not reused.
        $buyerId = $this->makeBuyer();
        $warehouse = 'LB DC Columbus '.$this->unique();

        $first = $this->makeOrder($buyerId);
        $second = $this->makeOrder($buyerId);

        $this->putJson("/api/v1/orders/{$first}/parties", [
            'parties' => [['role_type' => 'ship_to', 'party_name' => $warehouse]],
        ], $this->as($this->token))->assertOk();

        $this->putJson("/api/v1/orders/{$second}/parties", [
            'parties' => [['role_type' => 'ship_to', 'party_name' => $warehouse]],
        ], $this->as($this->token))->assertOk();

        $this->assertSame(
            1,
            DB::table('parties')->where('party_name', $warehouse)->count(),
            'One warehouse under four spellings is how goods go to the wrong door.'
        );
    }

    public function test_another_buyer_s_warehouse_of_the_same_name_is_not_borrowed(): void
    {
        $warehouse = 'Central DC '.$this->unique();

        $first = $this->makeOrder($this->makeBuyer());
        $second = $this->makeOrder($this->makeBuyer());

        $this->putJson("/api/v1/orders/{$first}/parties", [
            'parties' => [['role_type' => 'ship_to', 'party_name' => $warehouse, 'address' => 'Ohio']],
        ], $this->as($this->token))->assertOk();

        $this->putJson("/api/v1/orders/{$second}/parties", [
            'parties' => [['role_type' => 'ship_to', 'party_name' => $warehouse, 'address' => 'Antwerp']],
        ], $this->as($this->token))->assertOk();

        $this->assertSame(
            2,
            DB::table('parties')->where('party_name', $warehouse)->count(),
            'Two buyers with a warehouse of the same name have two warehouses, and sharing one '
            .'would send Ohio\'s goods to Antwerp.'
        );
    }

    public function test_a_role_has_to_name_somebody(): void
    {
        $poId = $this->anOrder();

        $response = $this->putJson("/api/v1/orders/{$poId}/parties", [
            'parties' => [['role_type' => 'ship_to']],
        ], $this->as($this->token));

        $this->assertRefused($response, 'party_required', 'A ship-to with no address ships nowhere.');
    }

    public function test_a_role_can_be_set_on_one_line_rather_than_the_whole_order(): void
    {
        ['po_id' => $poId, 'item_id' => $itemId] = $this->anOrderWithALine();

        $response = $this->putJson("/api/v1/orders/{$poId}/parties", [
            'parties' => [
                ['role_type' => 'ship_to', 'party_name' => 'Header warehouse'],
                ['role_type' => 'ship_to', 'party_name' => 'Line warehouse', 'po_item_id' => $itemId],
            ],
        ], $this->as($this->token));

        $response->assertOk();

        $lineLevel = collect($response->json('data.parties'))
            ->firstWhere('party_name', 'Line warehouse');

        $this->assertSame(
            $itemId,
            $lineLevel['po_item_id'],
            'Victoria\'s Secret ships per line, and the line beats the header.'
        );
    }

    // --------------------------------------------------- the country splits

    public function test_a_country_keeps_its_own_transport_mode_and_dates(): void
    {
        $poId = $this->anOrder();

        $response = $this->putJson("/api/v1/orders/{$poId}/distributions", [
            'distributions' => [
                [
                    'country_code' => 'DE',
                    'country_name' => 'Germany',
                    'distribution_qty' => 6000,
                    'transport_mode' => 'Sea',
                    'cargo_closing_date' => '2026-03-14',
                ],
                [
                    'country_code' => 'NO',
                    'country_name' => 'Norway',
                    'distribution_qty' => 4000,
                    'transport_mode' => 'Air',
                    'cargo_closing_date' => '2026-04-02',
                ],
            ],
        ], $this->as($this->token));

        $response->assertOk();

        $splits = collect($response->json('data.distributions'));

        $this->assertSame('Sea', $splits->firstWhere('country_code', 'DE')['transport_mode']);
        $this->assertSame(
            '2026-04-02',
            $splits->firstWhere('country_code', 'NO')['cargo_closing_date'],
            'One delivery date on the header would be wrong for eleven of the twelve.'
        );
    }

    public function test_dropping_a_country_takes_its_boxes_with_it(): void
    {
        $poId = $this->anOrder();

        $this->putJson("/api/v1/orders/{$poId}/distributions", [
            'distributions' => [
                ['country_code' => 'DE', 'country_name' => 'Germany', 'distribution_qty' => 6000],
            ],
        ], $this->as($this->token))->assertOk();

        $distributionId = (int) DB::table('po_distributions')->where('po_id', $poId)->value('distribution_id');

        $this->putJson("/api/v1/orders/{$poId}/packing", [
            'packing' => [[
                'distribution_id' => $distributionId,
                'box_no' => 'B-001',
                'qty_per_box' => 12,
                'box_count' => 500,
            ]],
        ], $this->as($this->token))->assertOk();

        // The buyer drops Germany and adds Norway.
        $response = $this->putJson("/api/v1/orders/{$poId}/distributions", [
            'distributions' => [
                ['country_code' => 'NO', 'country_name' => 'Norway', 'distribution_qty' => 6000],
            ],
        ], $this->as($this->token));

        $response->assertOk();
        $this->assertCount(
            0,
            $response->json('data.packing'),
            'A box bound for a country the order no longer has is a box nobody will load.'
        );
    }

    // ------------------------------------------------------- the packing

    public function test_a_box_total_follows_from_its_own_two_figures(): void
    {
        $poId = $this->anOrder();

        $response = $this->putJson("/api/v1/orders/{$poId}/packing", [
            'packing' => [[
                'box_no' => 'B-001',
                'pack_type' => 'prepack',
                'qty_per_box' => 12,
                'box_count' => 500,
                'net_weight_kg' => 9.4,
                'gross_weight_kg' => 10.2,
            ]],
        ], $this->as($this->token));

        $response->assertOk();

        $box = $response->json('data.packing.0');

        $this->assertEquals(
            6000,
            $box['total_qty'],
            'Generated by the database — a total that does not follow from the two figures is why '
            .'a container comes up short.'
        );
        $this->assertSame('prepack', $box['pack_type']);
    }

    // --------------------------------------------------- the line detail

    public function test_a_line_can_carry_three_prices_that_add_up_to_its_own(): void
    {
        ['item_id' => $itemId] = $this->anOrderWithALine();

        $response = $this->putJson("/api/v1/order-lines/{$itemId}/prices", [
            'prices' => [
                ['price_type' => 'Garment', 'amount' => 8.4],
                ['price_type' => 'Trim', 'amount' => 0.35],
                ['price_type' => 'Freight allowance', 'amount' => 0.25],
                ['price_type' => 'Total', 'amount' => 9.0, 'is_total' => true],
            ],
        ], $this->as($this->token));

        $response->assertOk();

        $prices = collect($response->json('data.line_prices'));

        $this->assertCount(4, $prices);
        $this->assertEqualsWithDelta(
            9.0,
            $prices->where('is_total', false)->sum('amount'),
            0.001,
            'The components are what the buyer stated; the stated total sits beside them.'
        );
    }

    public function test_a_line_carries_the_buyer_s_own_codes(): void
    {
        ['item_id' => $itemId] = $this->anOrderWithALine();

        $response = $this->putJson("/api/v1/order-lines/{$itemId}/codes", [
            'codes' => [
                ['code_type' => 'EAN', 'code_value' => '5713236012345'],
                ['code_type' => 'SKU', 'code_value' => 'JJ-12045-NAVY-M'],
            ],
        ], $this->as($this->token));

        $response->assertOk();
        $this->assertCount(2, $response->json('data.line_codes'));
    }

    public function test_the_same_code_cannot_be_listed_twice_on_one_line(): void
    {
        ['item_id' => $itemId] = $this->anOrderWithALine();

        $response = $this->putJson("/api/v1/order-lines/{$itemId}/codes", [
            'codes' => [
                ['code_type' => 'EAN', 'code_value' => '5713236012345'],
                ['code_type' => 'EAN', 'code_value' => '5713236012345'],
            ],
        ], $this->as($this->token));

        $this->assertRefused($response, 'duplicate_code', 'One code, one row.');
    }

    // ------------------------------------------------------- the reckoning

    public function test_the_screen_says_where_the_document_disagrees_with_itself(): void
    {
        ['po_id' => $poId] = $this->anOrderWithALine(1000);

        $this->putJson("/api/v1/orders/{$poId}/distributions", [
            'distributions' => [
                ['country_code' => 'DE', 'country_name' => 'Germany', 'distribution_qty' => 600],
            ],
        ], $this->as($this->token))->assertOk();

        $response = $this->getJson("/api/v1/orders/{$poId}/structure", $this->as($this->token));

        $totals = $response->json('data.totals');

        $this->assertEquals(1000, $totals['ordered_qty']);
        $this->assertEquals(600, $totals['distributed_qty']);
        $this->assertEquals(
            400,
            $totals['distribution_gap'],
            'Four hundred pieces belong to no country, and somebody has to be told rather than '
            .'one of the two figures quietly chosen.'
        );
    }

    public function test_nothing_split_reports_no_gap_rather_than_the_whole_order(): void
    {
        ['po_id' => $poId] = $this->anOrderWithALine(1000);

        $response = $this->getJson("/api/v1/orders/{$poId}/structure", $this->as($this->token));

        $this->assertNull(
            $response->json('data.totals.distribution_gap'),
            'A buyer who does not split by country has no gap; reporting one would cry wolf on '
            .'every order in the system.'
        );
    }

    // --------------------------------------------------- the company boundary

    public function test_the_other_company_cannot_read_this_one_s_order_structure(): void
    {
        $poId = $this->anOrder();

        $this->putJson("/api/v1/orders/{$poId}/references", [
            'references' => [['ref_type' => 'CPO', 'ref_value' => '4471203']],
        ], $this->as($this->token))->assertOk();

        ['token' => $otherToken] = $this->signIn('merch@linkin.ai', companyId: 2);

        $this->getJson("/api/v1/orders/{$poId}/structure", $this->as($otherToken))
            ->assertNotFound();
    }

    public function test_the_other_company_cannot_price_this_one_s_line_by_guessing_a_number(): void
    {
        ['item_id' => $itemId] = $this->anOrderWithALine();

        ['token' => $otherToken] = $this->signIn('merch@linkin.ai', companyId: 2);

        $response = $this->putJson("/api/v1/order-lines/{$itemId}/prices", [
            'prices' => [['price_type' => 'Garment', 'amount' => 1]],
        ], $this->as($otherToken));

        $this->assertRefused($response, 'not_found', 'A line id is a guessable number.');
    }

    // ----------------------------------------------------------- fixtures

    private ?int $orderId = null;

    private ?array $orderWithLine = null;

    private function anOrder(): int
    {
        return $this->orderId ??= $this->makeOrder();
    }

    /** @return array{po_id: int, item_id: int} */
    private function anOrderWithALine(float $qty = 500): array
    {
        if ($this->orderWithLine !== null) {
            return $this->orderWithLine;
        }

        $poId = $this->makeOrder();

        $itemId = DB::table('po_items')->insertGetId([
            'po_id' => $poId,
            'colour_id' => DB::table('colours')->orderBy('colour_id')->value('colour_id'),
            'size_id' => DB::table('sizes')->orderBy('size_id')->value('size_id'),
            'order_qty' => $qty,
            'unit_price' => 9,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $this->orderWithLine = ['po_id' => $poId, 'item_id' => $itemId];
    }

    private function makeOrder(?int $buyerId = null): int
    {
        $buyerId ??= $this->makeBuyer();
        $styleId = $this->makeStyle($buyerId);

        return DB::table('purchase_orders')->insertGetId([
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
}
