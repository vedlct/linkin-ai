<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * On My PO a merchandiser types on their own orders; what they typed stays
 * theirs until they pick the rows and send them, and then waits for the GM.
 */
class MyPoDraftTest extends TestCase
{
    private function order(string $merchandiser, string $month = '2041-01-01'): int
    {
        $styleId = $this->makeStyle();

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'DR-'.$this->unique(),
            'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'),
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id'),
            'order_qty' => 1000,
            'confirmed_qty' => 1000,
            'order_date' => $month,
            'schedule_month' => $month,
            'merchandiser_name' => $merchandiser,
            'remarks' => 'as booked',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    protected function setUp(): void
    {
        parent::setUp();

        // The test database is not emptied between tests: start with no drafts.
        DB::table('my_po_drafts')->delete();
    }

    private function drafts(string $token): array
    {
        return $this->getJson('/api/v1/my-orders/schedule', $this->as($token))->assertOk()->json('data.drafts');
    }

    public function test_typed_cells_stay_drafts_until_sent_and_then_wait_for_the_gm(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $name = strtoupper((string) DB::table('users')->where('email', 'merch@linkin.ai')->value('full_name'));
        $poId = $this->order($name);
        $other = $this->order('SOMEBODY ELSE');

        $this->putJson('/api/v1/my-orders/drafts', ['cells' => [
            ['po_id' => $poId, 'column' => 'order_qty', 'value' => 1200],
            ['po_id' => $poId, 'column' => 'remarks', 'value' => 'navy added'],
            ['po_id' => $poId, 'column' => 'inspection_date', 'value' => '2041-02-20'],
            // Somebody else's order is not theirs to draft on.
            ['po_id' => $other, 'column' => 'remarks', 'value' => 'not mine'],
        ]], $this->as($merch))->assertOk()->assertJsonPath('data.kept', 3);

        // Drafts are theirs alone: the order and the GM's sheet have not moved.
        $this->assertEquals(1000, DB::table('purchase_orders')->where('po_id', $poId)->value('order_qty'));
        $this->assertCount(3, $this->drafts($merch));
        $this->assertCount(0, collect($this->getJson('/api/v1/master-schedule/changes', $this->as($gm))->json('data.changes'))->where('po_id', $poId));

        // Put back as it was, a cell is no longer an edit.
        $this->putJson('/api/v1/my-orders/drafts', ['cells' => [
            ['po_id' => $poId, 'column' => 'inspection_date', 'value' => null],
        ]], $this->as($merch))->assertOk();
        $this->assertCount(2, $this->drafts($merch));

        // Sent: each edit waits for the GM, and the drafts are gone.
        $this->postJson('/api/v1/my-orders/send', ['po_ids' => [$poId, $other]], $this->as($merch))
            ->assertOk()->assertJsonPath('data.rows', 1)->assertJsonPath('data.changes', 2);
        $this->assertSame([], $this->drafts($merch));

        $waiting = collect($this->getJson('/api/v1/master-schedule/changes', $this->as($gm))->json('data.changes'))
            ->where('po_id', $poId)->keyBy('column');
        $this->assertSame('1000', $waiting['order_qty']['old_value']);
        $this->assertSame('1200', $waiting['order_qty']['new_value']);

        // Approved, it goes on as the sheet writes it — and what follows from it follows.
        $this->postJson("/api/v1/master-schedule/changes/{$waiting['order_qty']['request_id']}/approve", [], $this->as($gm))->assertOk();
        $this->assertEquals(1200, DB::table('purchase_orders')->where('po_id', $poId)->value('order_qty'));
        $this->assertEquals(1200, DB::table('purchase_orders')->where('po_id', $poId)->value('confirmed_qty'));

        $this->postJson("/api/v1/master-schedule/changes/{$waiting['remarks']['request_id']}/approve", [], $this->as($gm))->assertOk();
        $this->assertSame('navy added', DB::table('purchase_orders')->where('po_id', $poId)->value('remarks'));
    }

    public function test_only_the_cells_picked_are_sent_and_the_rest_stay_drafts(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $name = strtoupper((string) DB::table('users')->where('email', 'merch@linkin.ai')->value('full_name'));
        $poId = $this->order($name, '2041-04-01');

        $this->putJson('/api/v1/my-orders/drafts', ['cells' => [
            ['po_id' => $poId, 'column' => 'order_qty', 'value' => 1300],
            ['po_id' => $poId, 'column' => 'remarks', 'value' => 'not yet'],
        ]], $this->as($merch))->assertOk();

        $this->postJson('/api/v1/my-orders/send', ['cells' => [['po_id' => $poId, 'column' => 'order_qty']]], $this->as($merch))
            ->assertOk()->assertJsonPath('data.changes', 1);

        $waiting = collect($this->getJson('/api/v1/master-schedule/changes', $this->as($gm))->json('data.changes'))->where('po_id', $poId);
        $this->assertSame(['order_qty'], $waiting->pluck('column')->values()->all());

        // The remark they did not pick is still theirs, not sent.
        $left = collect($this->drafts($merch))->where('po_id', $poId);
        $this->assertSame(['remarks'], $left->pluck('column')->values()->all());
    }

    public function test_a_row_deleted_on_my_po_stays_deleted_and_asks_the_gm_to_take_the_order_off(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $name = strtoupper((string) DB::table('users')->where('email', 'merch@linkin.ai')->value('full_name'));
        $poId = $this->order($name, '2041-05-01');

        // Deleted, then put back: nothing kept.
        $this->putJson('/api/v1/my-orders/drafts', ['cells' => [['po_id' => $poId, 'column' => '__remove', 'value' => '1']]], $this->as($merch))->assertOk();
        $this->assertSame(['__remove'], collect($this->drafts($merch))->where('po_id', $poId)->pluck('column')->values()->all());
        $this->putJson('/api/v1/my-orders/drafts', ['cells' => [['po_id' => $poId, 'column' => '__remove', 'value' => null]]], $this->as($merch))->assertOk();
        $this->assertCount(0, collect($this->drafts($merch))->where('po_id', $poId));

        // Deleted and sent: the GM is asked.
        $this->putJson('/api/v1/my-orders/drafts', ['cells' => [['po_id' => $poId, 'column' => '__remove', 'value' => '1']]], $this->as($merch))->assertOk();
        $this->postJson('/api/v1/my-orders/send', ['cells' => [['po_id' => $poId, 'column' => '__remove']]], $this->as($merch))
            ->assertOk()->assertJsonPath('data.removals', 1);

        $asked = collect($this->getJson('/api/v1/master-schedule/changes', $this->as($gm))->json('data.changes'))->firstWhere('po_id', $poId);
        $this->assertSame('remove_row', $asked['kind']);
        $this->assertSame('Delete order', $asked['head']);
        $this->assertNotNull(DB::table('purchase_orders')->where('po_id', $poId)->value('po_id'));

        // Approved: off the schedule, archived rather than erased, and they are told.
        $this->postJson("/api/v1/master-schedule/changes/{$asked['request_id']}/approve", [], $this->as($gm))->assertOk();
        $this->assertNotNull(DB::table('purchase_orders')->where('po_id', $poId)->value('deleted_at'));

        $told = collect($this->getJson('/api/v1/notifications', $this->as($merch))->json('data'))->where('entity_id', $poId)->first();
        $this->assertStringContainsString('off the master schedule', $told['message']);
    }

    public function test_a_new_row_typed_on_my_po_is_kept_and_raised_as_an_order_when_sent(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $style = 'NEWROW-'.$this->unique();

        $this->putJson('/api/v1/my-orders/new-rows', ['rows' => [[
            'key' => '2041-03:1',
            'month' => '2041-03',
            'cells' => ['style_no' => $style, 'order_qty' => 500, 'remarks' => 'first booking', 'sl' => 99],
        ]]], $this->as($merch))->assertOk();

        // Kept, not an order yet.
        $mine = $this->getJson('/api/v1/my-orders/schedule', $this->as($merch))->json('data');
        $this->assertCount(1, $mine['new_rows']);
        $this->assertSame('2041-03', $mine['new_rows'][0]['month']);
        $this->assertSame($style, $mine['new_rows'][0]['cells']['style_no']);
        $this->assertArrayNotHasKey('sl', $mine['new_rows'][0]['cells']);
        $this->assertFalse(DB::table('styles')->where('style_no', $style)->exists());

        $this->postJson('/api/v1/my-orders/send', ['po_ids' => [], 'new_rows' => ['2041-03:1']], $this->as($merch))
            ->assertOk()->assertJsonPath('data.raised', 1);

        // An order now, on its month, theirs, and waiting for the GM.
        $order = DB::table('purchase_orders as po')
            ->join('styles as s', 's.style_id', '=', 'po.style_id')
            ->where('s.style_no', $style)
            ->first(['po.po_id', 'po.order_qty', 'po.schedule_month', 'po.remarks', 'po.po_number']);
        $this->assertNotNull($order);
        $this->assertEquals(500, $order->order_qty);
        $this->assertSame('2041-03-01', $order->schedule_month);
        $this->assertSame($style, $order->po_number);

        $waiting = collect($this->getJson('/api/v1/master-schedule/changes', $this->as($gm))->json('data.changes'))
            ->where('po_id', $order->po_id);
        $this->assertSame('new_row', $waiting->first()['kind']);

        $mine = $this->getJson('/api/v1/my-orders/schedule', $this->as($merch))->json('data');
        $this->assertSame([], $mine['new_rows']);
        $this->assertContains($order->po_id, collect($mine['months'])->flatMap(fn ($m) => array_column($m['rows'], 'po_id'))->all());
    }

    public function test_a_cell_the_schedule_cannot_take_is_said_so_and_kept(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $name = strtoupper((string) DB::table('users')->where('email', 'merch@linkin.ai')->value('full_name'));
        $poId = $this->order($name, '2041-02-01');

        $this->putJson('/api/v1/my-orders/drafts', ['cells' => [
            ['po_id' => $poId, 'column' => 'order_qty', 'value' => 'about a thousand'],
        ]], $this->as($merch))->assertOk();

        $sent = $this->postJson('/api/v1/my-orders/send', ['po_ids' => [$poId]], $this->as($merch))->assertOk()->json('data');

        $this->assertSame(0, $sent['changes']);
        $this->assertCount(1, $sent['refused']);
        $this->assertCount(1, $this->drafts($merch));
    }
}
