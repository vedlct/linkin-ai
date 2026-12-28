<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Design, Yarn and the Store keep their blocks of the PO list from their own
 * pages, and the PO list shows what they wrote.
 */
class DepartmentProgressTest extends TestCase
{
    private function order(string $merch, int $qty = 1000): int
    {
        return $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => $qty,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $this->as($merch))->assertCreated()->json('data.po_id');
    }

    private function listed(int $poId, string $token): array
    {
        // Searched by its number: the test database keeps every run's orders,
        // some dated years ahead, so the newest is not always on page one.
        $number = DB::table('purchase_orders')->where('po_id', $poId)->value('po_number');

        return collect($this->getJson('/api/v1/orders?with_materials=1&per_page=200&search='.urlencode($number), $this->as($token))->assertOk()->json('data'))
            ->firstWhere('po_id', $poId);
    }

    public function test_the_design_totals_come_from_the_sheet(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);

        $poId = $this->order($merch);
        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'CREATED'], $this->as($merch))->assertOk();
        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'SENT_TO_DESIGN'], $this->as($merch))->assertOk();
        $this->submitConsumptionSheet($poId, $design);

        // 0.45 kg a piece, 5% wastage, a thousand pieces.
        $row = $this->listed($poId, $merch);
        $this->assertEqualsWithDelta(472.5, $row['total_yarn_kg'], 0.01);
        $this->assertSame('Submitted', $row['consumption_sheet']['status']);
    }

    public function test_yarn_and_store_keep_their_columns_and_the_po_list_shows_them(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);
        ['token' => $store] = $this->signIn('store@linkin.ai', companyId: 1);

        $poId = $this->order($merch);

        // Yarn finds it among all open orders and writes its block.
        $board = $this->getJson('/api/v1/departments/yarn/orders?scope=all', $this->as($yarn))->assertOk()->json('data');
        $this->assertNotNull(collect($board['orders'])->firstWhere('po_id', $poId));
        $this->assertTrue($board['can_update']);

        $this->patchJson("/api/v1/orders/{$poId}/progress/yarn", [
            'supplier' => 'Zhejiang Spinning',
            'eta' => '2026-11-20',
            'inspection_status' => 'Accepted',
            'inspection_date' => '2026-11-22',
            'received_qty' => 480,
            'issued_qty' => 300,
        ], $this->as($yarn))->assertOk();

        // The store may not write Yarn's block, only its own.
        $this->patchJson("/api/v1/orders/{$poId}/progress/yarn", ['supplier' => 'X'], $this->as($store))->assertForbidden();
        $this->patchJson("/api/v1/orders/{$poId}/progress/store", [
            'supplier' => 'YKK', 'received_qty' => 1200, 'issued_qty' => 200, 'inspection_status' => 'Approved',
        ], $this->as($store))->assertOk();

        // More issued than received is refused.
        $this->patchJson("/api/v1/orders/{$poId}/progress/store", ['issued_qty' => 5000], $this->as($store))->assertStatus(422);

        $materials = $this->listed($poId, $merch)['materials'];
        $this->assertSame('Zhejiang Spinning', $materials['yarn']['supplier']);
        $this->assertSame('2026-11-20', $materials['yarn']['eta']);
        $this->assertSame('Accepted', $materials['yarn']['inspection_status']);
        $this->assertEqualsWithDelta(180, $materials['yarn']['stock_balance'], 0.001);
        $this->assertSame('YKK', $materials['accessories']['supplier']);
        $this->assertEqualsWithDelta(1000, $materials['accessories']['stock_balance'], 0.001);

        // And the merchandiser heard.
        $titles = collect($this->getJson('/api/v1/notifications', $this->as($merch))->json('data'))
            ->where('entity_id', $poId)->pluck('title')->all();
        $this->assertContains('Yarn updated', $titles);
        $this->assertContains('Store updated', $titles);
    }

    public function test_an_order_with_no_sheet_can_go_on_to_yarn(): void
    {
        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $poId = $this->order($admin);
        // Brought in from the schedule already past Design: no sheet.
        DB::table('purchase_orders')->where('po_id', $poId)->update([
            'status_id' => DB::table('po_statuses')->where('status_code', 'DESIGN_COMPLETED')->value('status_id'),
        ]);

        $row = $this->listed($poId, $admin);
        $this->assertNull($row['consumption_sheet']);

        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'SENT_TO_YARN'], $this->as($admin))->assertOk();

        $board = $this->getJson('/api/v1/departments/yarn/orders', $this->as($yarn))->assertOk()->json('data');
        $mine = collect($board['orders'])->firstWhere('po_id', $poId);
        $this->assertNotNull($mine, 'It waits with Yarn.');
        $this->assertContains('YARN_PROCESSING', array_column($mine['next_moves'], 'status_code'));
    }

    public function test_the_design_block_is_designs(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);

        $poId = $this->order($merch);

        $this->patchJson("/api/v1/orders/{$poId}/progress/design", ['total_yarn_kg' => 1.5], $this->as($merch))->assertForbidden();
        $this->patchJson("/api/v1/orders/{$poId}/progress/design", [
            'total_yarn_kg' => 650, 'total_fabric_kg' => 0, 'total_accessories_qty' => 4000,
        ], $this->as($design))->assertOk();

        $row = $this->listed($poId, $merch);
        $this->assertEqualsWithDelta(650, $row['total_yarn_kg'], 0.001);
        $this->assertEqualsWithDelta(4000, $row['total_accessories_qty'], 0.001);
    }
}
