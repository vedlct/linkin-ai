<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Requirements, and the stock check that comes before buying.
 *
 * Q17 is the rule under test: stock is looked at first, and only the shortfall
 * goes to a supplier. The failure it exists to prevent is buying yarn that is
 * already in the store — which is expensive, and invisible until somebody
 * counts.
 *
 * The second rule is that the figure has to hold still. A requirement
 * calculated twice would double, and a lot promised to two orders would leave
 * one of them short on the knitting floor. Both are checked here.
 */
class SourcingRequirementTest extends TestCase
{
    private string $merchToken;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    public function test_a_requirement_is_calculated_from_the_current_consumption_sheet(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 9500);

        $rows = $this->postJson('/api/v1/requirements/calculate', [
            'sourcing_stage' => 'BULK',
            'po_id' => $context['po_id'],
            'required_by_date' => now()->addMonth()->toDateString(),
        ], $this->as($this->merchToken))->assertCreated()->json('data');

        $this->assertCount(1, $rows, 'One requirement per material on the sheet.');

        // 0.5 per garment plus 10% wastage, over 9,500 garments.
        $this->assertEquals(9500.0, $rows[0]['order_qty']);
        $this->assertEquals(0.55, $rows[0]['gross_per_unit']);
        $this->assertEquals(5225.0, $rows[0]['required_qty']);
        $this->assertEquals(5225.0, $rows[0]['uncovered_qty']);
        $this->assertSame('Draft', $rows[0]['status']);
    }

    public function test_the_same_order_cannot_be_calculated_twice(): void
    {
        $context = $this->makeOrderWithConsumption();

        $this->calculate($context['po_id']);

        $response = $this->postJson('/api/v1/requirements/calculate', [
            'sourcing_stage' => 'BULK',
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'requirement_exists',
            'A second run would double every figure behind the requirement.'
        );
    }

    public function test_an_order_with_no_confirmed_quantity_is_refused(): void
    {
        $context = $this->makeOrderWithConsumption(confirmedQty: 0);

        $response = $this->postJson('/api/v1/requirements/calculate', [
            'sourcing_stage' => 'BULK',
            'po_id' => $context['po_id'],
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'no_confirmed_quantity',
            'There is nothing to work a requirement out from until the quantity is settled.'
        );
    }

    public function test_a_style_with_no_consumption_sheet_is_refused(): void
    {
        $styleId = $this->makeStyle();
        $poId = $this->makeOrder($styleId, 1000);

        $response = $this->postJson('/api/v1/requirements/calculate', [
            'sourcing_stage' => 'BULK',
            'po_id' => $poId,
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'rule_violation',
            'Without a consumption sheet there is no figure to multiply out.'
        );
    }

    // ------------------------------------------------------- the stock check

    public function test_covering_from_stock_reduces_what_has_to_be_bought(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        // 550 needed; the store holds 200 of it.
        $lot = $this->receiveStock($context['material_id'], 200);

        $covered = $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 200]],
        ], $this->as($this->merchToken))->assertOk()->json('data');

        $this->assertEquals(200.0, $covered['stock_covered_qty']);
        $this->assertEquals(350.0, $covered['shortfall_qty'], 'Only the gap goes to a supplier.');
        $this->assertSame('Stock Checked', $covered['status']);
        $this->assertCount(1, $covered['allocations'], 'The covered figure can be taken apart.');
    }

    public function test_a_requirement_covered_in_full_says_so(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        $lot = $this->receiveStock($context['material_id'], 600);

        $covered = $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 550]],
        ], $this->as($this->merchToken))->assertOk()->json('data');

        $this->assertEquals(0.0, $covered['shortfall_qty']);
        $this->assertSame('Covered By Stock', $covered['status']);
    }

    public function test_claiming_stock_holds_it_against_other_orders(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        $lot = $this->receiveStock($context['material_id'], 500);

        $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 300]],
        ], $this->as($this->merchToken))->assertOk();

        $row = DB::table('stock_items')->where('stock_item_id', $lot)->first();

        $this->assertSame('500.000', $row->qty_on_hand, 'Nothing has physically moved.');
        $this->assertSame('300.000', $row->qty_reserved);
        $this->assertSame('200.000', $row->qty_available, 'The rest is what another order may still claim.');
    }

    public function test_more_stock_cannot_be_claimed_than_the_lot_holds(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        $lot = $this->receiveStock($context['material_id'], 100);

        $response = $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 400]],
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'rule_violation',
            'A lot cannot be promised more than it holds.'
        );

        $this->assertSame(
            '0.000',
            DB::table('stock_items')->where('stock_item_id', $lot)->value('qty_reserved'),
            'A refused claim must leave the lot untouched.'
        );
    }

    public function test_more_cannot_be_covered_than_the_requirement_needs(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        $lot = $this->receiveStock($context['material_id'], 5000);

        $response = $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 900]],
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'over_allocation',
            'Holding stock nothing is going to use starves the order that needs it.'
        );
    }

    public function test_a_lot_of_another_material_is_refused(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        $other = DB::table('materials')
            ->where('material_id', '<>', $context['material_id'])
            ->value('material_id');

        $lot = $this->receiveStock($other, 500);

        $response = $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 100]],
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'material_mismatch',
            'Covering a yarn requirement from a box of buttons is not a coverage.'
        );
    }

    public function test_the_lots_offered_are_only_those_with_something_left(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        $lot = $this->receiveStock($context['material_id'], 550);

        $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 550]],
        ], $this->as($this->merchToken))->assertOk();

        $lots = $this->getJson("/api/v1/requirements/{$requirement['id']}/stock", $this->as($this->merchToken))
            ->assertOk()
            ->json('data.lots');

        $this->assertSame(
            [],
            array_values(array_filter($lots, fn ($row) => $row['stock_item_id'] === $lot)),
            'A lot with nothing available is not a choice.'
        );
    }

    // ------------------------------------------------- the rest goes to a PI

    public function test_an_invoice_line_against_the_requirement_moves_the_ordered_figure(): void
    {
        $context = $this->makeOrderWithConsumption(orderQty: 1000);
        $requirement = $this->calculate($context['po_id'])[0];

        $lot = $this->receiveStock($context['material_id'], 200);

        $this->postJson("/api/v1/requirements/{$requirement['id']}/allocate-stock", [
            'allocations' => [['stock_item_id' => $lot, 'quantity' => 200]],
        ], $this->as($this->merchToken))->assertOk();

        $piId = $this->postJson('/api/v1/supplier-pis', [
            'supplier_id' => $this->makeSupplier(),
            'currency_code' => 'USD',
            'total_amount' => 3500,
            'buyer_id' => $context['buyer_id'],
            'style_id' => $context['style_id'],
            'lines' => [[
                'requirement_id' => $requirement['id'],
                'material_id' => $context['material_id'],
                'quantity' => 350,
                'unit_price' => 10,
            ]],
        ], $this->as($this->merchToken))->assertCreated()->json('data.id');

        // A draft does not count — the trigger only rolls up documents that
        // have left the merchandiser's hands.
        $this->assertSame(
            '0.000',
            DB::table('raw_material_requirements')->where('requirement_id', $requirement['id'])->value('ordered_qty')
        );

        $this->postJson("/api/v1/supplier-pis/{$piId}/submit", [], $this->as($this->merchToken))->assertOk();

        $after = $this->getJson("/api/v1/requirements/{$requirement['id']}", $this->as($this->merchToken))
            ->assertOk()
            ->json('data');

        $this->assertEquals(350.0, $after['ordered_qty']);
        $this->assertEquals(0.0, $after['uncovered_qty'], 'Stock plus what was ordered covers the requirement.');
        $this->assertCount(1, $after['invoice_lines']);
    }

    // ---------------------------------------------------------- fixtures

    /** @return array<string, int> */
    private function makeOrderWithConsumption(float $orderQty = 1000, ?float $confirmedQty = null): array
    {
        $buyerId = $this->makeBuyer();
        ['style_id' => $styleId, 'consumption_id' => $consumptionId] =
            $this->makeStyleWithConsumption($buyerId);

        $materialId = (int) DB::table('style_consumption_items')
            ->where('consumption_id', $consumptionId)
            ->value('material_id');

        return [
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'material_id' => $materialId,
            'po_id' => $this->makeOrder($styleId, $orderQty, $confirmedQty ?? $orderQty, $buyerId),
        ];
    }

    private function makeOrder(int $styleId, float $orderQty, ?float $confirmedQty = null, ?int $buyerId = null): int
    {
        $buyerId ??= (int) DB::table('styles')->where('style_id', $styleId)->value('buyer_id');

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'TPO-'.$this->unique(),
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'order_qty' => $orderQty,
            'confirmed_qty' => $confirmedQty ?? $orderQty,
            'currency_code' => 'USD',
            'unit_price' => 10,
            'order_date' => now()->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function makeSupplier(): int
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

    /**
     * Put stock in the yarn store through the ledger, which is the only way
     * stock gets anywhere.
     */
    private function receiveStock(int $materialId, float $quantity): int
    {
        $locationId = (int) DB::table('stock_locations')
            ->where('company_id', 1)
            ->where('location_type', 'yarn_store')
            ->value('location_id');

        $lotNo = 'TLOT-'.$this->unique();

        DB::statement('CALL sp_post_stock_movement(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, @movement)', [
            $materialId, $locationId, $lotNo, 'receipt', $quantity,
            null, null, 'tests', null, null, 'Opening stock for a test',
        ]);

        return (int) DB::table('stock_items')
            ->where('material_id', $materialId)
            ->where('location_id', $locationId)
            ->where('lot_no', $lotNo)
            ->value('stock_item_id');
    }

    /** @return array<int, array<string, mixed>> */
    private function calculate(int $poId): array
    {
        return $this->postJson('/api/v1/requirements/calculate', [
            'sourcing_stage' => 'BULK',
            'po_id' => $poId,
        ], $this->as($this->merchToken))->assertCreated()->json('data');
    }
}
