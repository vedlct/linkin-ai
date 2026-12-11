<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PurchaseOrderTest extends TestCase
{
    private string $token;

    private int $buyerId;

    private int $styleId;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->buyerId = $this->makeBuyer();
        $this->styleId = $this->makeStyle($this->buyerId);
    }

    public function test_an_order_gets_its_number_from_the_company_series(): void
    {
        $first = $this->createOrder();
        $second = $this->createOrder();

        $this->assertNotSame(
            $first['po_number'],
            $second['po_number'],
            'Two orders must never be handed the same number.'
        );
    }

    public function test_byr_name_settles_the_buyer_and_the_style_number_makes_the_style(): void
    {
        $name = \Illuminate\Support\Facades\DB::table('buyers')->where('buyer_id', $this->buyerId)->value('buyer_name');
        $number = 'BYR-'.$this->unique();

        $response = $this->postJson('/api/v1/orders', [
            'schedule_buyer_label' => strtoupper($name).'- SOMEONE',
            'order_qty' => 500,
            'extras' => ['style_no' => $number],
        ], $this->as($this->token))->assertCreated();

        $this->assertSame($this->buyerId, (int) $response->json('data.buyer_id'), 'The order form no longer asks for the buyer: BYR NAME names it.');
        $this->assertSame($number, \Illuminate\Support\Facades\DB::table('styles')->where('style_id', $response->json('data.style_id'))->value('style_no'),
            'A style number never ordered before becomes a style, or the sheet STY column would be blank.');

        $this->postJson('/api/v1/orders', ['schedule_buyer_label' => 'NOBODY WE KNOW- X', 'order_qty' => 10], $this->as($this->token))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'unknown_buyer');
    }

    public function test_an_order_starts_in_the_first_status_of_the_first_stage(): void
    {
        $order = $this->createOrder();

        $expected = DB::table('po_statuses as s')
            ->join('po_stages as g', 'g.stage_id', '=', 's.stage_id')
            ->orderBy('g.sequence_order')->orderBy('s.sequence_order')
            ->value('s.status_code');

        $this->assertSame($expected, $order['status']['code']);
    }

    public function test_a_buyer_supplied_number_is_kept(): void
    {
        $number = 'BUYER-'.$this->unique();

        $order = $this->createOrder(['po_number' => $number]);

        $this->assertSame($number, $order['po_number']);
    }

    public function test_the_same_number_cannot_be_used_twice_in_a_company(): void
    {
        $number = 'DUP-'.$this->unique();

        $this->createOrder(['po_number' => $number]);

        $this->assertRefused(
            $this->postJson('/api/v1/orders', [
                'po_number' => $number,
                'buyer_id' => $this->buyerId,
                'style_id' => $this->styleId,
                'order_qty' => 10,
            ], $this->as($this->token)),
            'duplicate_order_number',
            'Two orders sharing a number would make every later reference ambiguous.'
        );
    }

    public function test_the_header_quantity_is_rolled_up_from_the_colour_and_size_lines(): void
    {
        $colourId = DB::table('colours')->value('colour_id');
        $sizes = DB::table('sizes')->limit(2)->pluck('size_id');

        $order = $this->createOrder([
            'items' => [
                ['colour_id' => $colourId, 'size_id' => $sizes[0], 'order_qty' => 600],
                ['colour_id' => $colourId, 'size_id' => $sizes[1], 'order_qty' => 400],
            ],
        ]);

        $this->assertEqualsWithDelta(
            1000,
            (float) $order['order_qty'],
            0.01,
            'The header total must follow from the breakdown, not be typed separately.'
        );
    }

    public function test_a_computed_column_cannot_be_written(): void
    {
        // order_value is the confirmed quantity times the price — what the
        // buyer actually committed to, not what was first indicated.
        $order = $this->createOrder([
            'order_qty' => 500,
            'confirmed_qty' => 500,
            'unit_price' => 12.5,
        ]);

        $this->assertEqualsWithDelta(6250, (float) $order['order_value'], 0.01);

        $response = $this->putJson("/api/v1/orders/{$order['po_id']}", [
            'order_value' => 999999,
        ], $this->as($this->token));

        $response->assertOk();
        $this->assertEqualsWithDelta(
            6250,
            (float) $response->json('data.order_value'),
            0.01,
            'A value the database computes must not be overwritable through the API.'
        );
    }

    public function test_an_order_can_be_edited_while_it_is_still_open(): void
    {
        $order = $this->createOrder();

        $response = $this->putJson("/api/v1/orders/{$order['po_id']}", [
            'remarks' => 'Buyer moved the delivery date.',
            'delivery_date' => now()->addMonths(3)->toDateString(),
        ], $this->as($this->token));

        // Not sent to the master schedule yet, so nothing waits for the GM:
        // the merchandiser's own order, changed as they like.
        $response->assertOk()
            ->assertJsonPath('data.delivery_date', now()->addMonths(3)->toDateString())
            ->assertJsonPath('data.remarks', 'Buyer moved the delivery date.')
            ->assertJsonPath('data.schedule_state', 'not_sent');
        $this->assertSame([], $response->json('data.held_for_approval') ?? []);
    }

    public function test_an_order_that_has_started_work_cannot_be_withdrawn(): void
    {
        $order = $this->createOrder();

        // Draft -> Created -> Sent to Design: the workflow does not allow
        // jumping straight to design.
        $this->advance($order['po_id'], 'CREATED');
        $this->advance($order['po_id'], 'SENT_TO_DESIGN');

        $this->assertRefused(
            $this->deleteJson("/api/v1/orders/{$order['po_id']}", [], $this->as($this->token)),
            'order_in_progress',
            'Design is already working on it; withdrawing would strand their work.'
        );
    }

    public function test_a_withdrawn_order_is_archived_not_erased(): void
    {
        $order = $this->createOrder();

        $this->deleteJson("/api/v1/orders/{$order['po_id']}", [
            'reason' => 'Buyer cancelled before work started.',
        ], $this->as($this->token))->assertOk();

        $row = DB::table('purchase_orders')->where('po_id', $order['po_id'])->first();

        $this->assertNotNull($row, 'The row must survive so anything pointing at it still resolves.');
        $this->assertNotNull($row->deleted_at, 'It must be archived.');
        $this->assertStringContainsString('Buyer cancelled', $row->remarks);

        $this->getJson("/api/v1/orders/{$order['po_id']}", $this->as($this->token))
            ->assertStatus(404);
    }

    public function test_the_detail_carries_the_moves_the_order_has_made(): void
    {
        $order = $this->createOrder();

        $this->advance($order['po_id'], 'CREATED');
        $this->advance($order['po_id'], 'SENT_TO_DESIGN', 'Tech pack complete.');

        $history = $this->getJson("/api/v1/orders/{$order['po_id']}", $this->as($this->token))
            ->assertOk()
            ->json('data.workflow_history');

        $this->assertNotEmpty($history);
        $this->assertSame('Sent to Design', end($history)['status']);
        $this->assertSame('Merchandising User', end($history)['changed_by']);
    }

    public function test_a_read_only_role_cannot_create_an_order(): void
    {
        ['token' => $management] = $this->signIn('management@linkin.ai', companyId: 1);

        $this->assertRefused(
            $this->postJson('/api/v1/orders', [
                'buyer_id' => $this->buyerId,
                'order_qty' => 10,
            ], $this->as($management)),
            'read_only',
            'Management reads; it does not raise orders.'
        );
    }

    public function test_search_finds_an_order_by_its_number(): void
    {
        $order = $this->createOrder();

        $found = $this->getJson(
            '/api/v1/orders?search='.urlencode($order['po_number']),
            $this->as($this->token)
        )->assertOk()->json('data');

        $this->assertContains($order['po_number'], array_column($found, 'po_number'));
    }

    // ------------------------------------ the merchandiser's own dashboard
    //
    // The screen used to count the orders Redux happened to be holding. That is
    // the page it was handed, not the book, and the numbers it printed were
    // whatever had been fetched.

    public function test_the_summary_counts_the_whole_book_not_one_page(): void
    {
        $before = $this->summary()['open_orders'];

        $this->createOrder();
        $this->createOrder();

        $this->assertSame(
            $before + 2,
            $this->summary()['open_orders'],
            'The count is the database\'s, so it does not change with the page size.'
        );
    }

    public function test_a_completed_order_is_not_an_open_one(): void
    {
        $order = $this->createOrder();
        $before = $this->summary()['open_orders'];

        // Set rather than advanced. Walking the workflow to the end needs four
        // different roles — a merchandiser is refused DESIGN_COMPLETED, which
        // is Design's move and is tested where it belongs. What is under test
        // here is that the summary reads is_terminal at all.
        DB::table('purchase_orders')->where('po_id', $order['po_id'])->update([
            'status_id' => DB::table('po_statuses')->where('status_code', 'COMPLETED')->value('status_id'),
        ]);

        $this->assertSame(
            $before - 1,
            $this->summary()['open_orders'],
            'An order that has finished is not still on somebody\'s desk.'
        );
    }

    public function test_the_pipeline_says_who_is_holding_the_order(): void
    {
        $order = $this->createOrder();
        $this->advance($order['po_id'], 'CREATED');
        $this->advance($order['po_id'], 'SENT_TO_DESIGN');

        $design = collect($this->summary()['pipeline'])->firstWhere('stage', 'Design');

        $this->assertNotNull($design, 'An order sitting in Design belongs in the Design row.');
        $this->assertSame('design', $design['owner_key']);
        $this->assertTrue(
            $design['waiting_on_somebody_else'],
            'Merchandising raised it, but it is not merchandising\'s move — that is the '
            .'whole point of the row.'
        );
    }

    public function test_an_order_whose_date_has_passed_is_counted_as_late(): void
    {
        $before = $this->summary()['past_their_date'];

        $order = $this->createOrder();
        DB::table('purchase_orders')
            ->where('po_id', $order['po_id'])
            ->update(['ccd' => now()->subWeek()->toDateString()]);

        $this->assertSame($before + 1, $this->summary()['past_their_date']);
    }

    public function test_an_order_with_no_ccd_is_judged_by_its_delivery_date(): void
    {
        $before = $this->summary()['past_their_date'];

        $order = $this->createOrder();
        // The order date moves with it: chk_po_dates will not have a delivery
        // date falling before the order was placed, and an order whose delivery
        // has passed was placed earlier still.
        DB::table('purchase_orders')->where('po_id', $order['po_id'])->update([
            'ccd' => null,
            'order_date' => now()->subMonths(3)->toDateString(),
            'delivery_date' => now()->subWeek()->toDateString(),
        ]);

        $this->assertSame(
            $before + 1,
            $this->summary()['past_their_date'],
            'An order should not escape the late count for want of a CCD.'
        );
    }

    public function test_the_month_list_carries_only_orders_due_this_month(): void
    {
        $order = $this->createOrder([
            'delivery_date' => now()->addYear()->toDateString(),
        ]);
        DB::table('purchase_orders')
            ->where('po_id', $order['po_id'])
            ->update(['ccd' => now()->addYear()->toDateString()]);

        $numbers = collect($this->summary()['due_this_month_orders'])->pluck('po_number');

        $this->assertNotContains(
            $order['po_number'],
            $numbers,
            'The old screen padded a short list with unrelated orders. A heading that says '
            .'"due this month" over an order due next year is worse than an empty table.'
        );
    }

    public function test_a_company_only_sees_its_own_orders_in_the_summary(): void
    {
        $mine = $this->summary()['open_orders'];

        ['token' => $other] = $this->signIn('merch@linkin.ai', companyId: 2);
        $theirs = $this->getJson('/api/v1/orders/summary', $this->as($other))
            ->assertOk()->json('data.open_orders');

        $everything = DB::table('purchase_orders')
            ->join('po_statuses as st', 'st.status_id', '=', 'purchase_orders.status_id')
            ->whereNull('purchase_orders.deleted_at')
            ->where('st.is_terminal', 0)
            ->count();

        $this->assertSame(
            $everything,
            $mine + $theirs,
            'Two companies, each counting only its own. The aggregate is joined and could '
            .'have lost the scope to an alias.'
        );
    }

    /**
     * @return array<string, mixed>
     */
    private function summary(): array
    {
        return $this->getJson('/api/v1/orders/summary', $this->as($this->token))
            ->assertOk()->json('data');
    }

    private function advance(int $orderId, string $toStatus, ?string $remarks = null): void
    {
        $this->postJson("/api/v1/orders/{$orderId}/advance", array_filter([
            'to_status' => $toStatus,
            'remarks' => $remarks,
        ]), $this->as($this->token))->assertOk();
    }

    /**
     * @return array<string, mixed>
     */
    public function test_ticked_orders_go_onto_the_master_schedule_and_wait_for_the_gm(): void
    {
        $order = $this->createOrder(['delivery_date' => now()->addMonths(3)->toDateString()]);
        // A merchandiser's new order stays on their list, off the GM's sheet, until sent.
        $this->assertSame('not_sent', $order['schedule_state']);
        $this->assertSame(0, \Illuminate\Support\Facades\DB::table('schedule_change_requests')->where('po_id', $order['po_id'])->count());
        \Illuminate\Support\Facades\DB::table('purchase_orders')->where('po_id', $order['po_id'])->update(['schedule_month' => null]);
        $told = fn () => \Illuminate\Support\Facades\DB::table('notifications')->where('entity_id', $order['po_id'])->where('category', 'schedule')->count();

        $sent = $this->postJson('/api/v1/orders/send-to-schedule', ['po_ids' => [$order['po_id']]], $this->as($this->token))->assertOk();

        $this->assertCount(1, $sent->json('data.placed'));
        $this->assertTrue($sent->json('data.approval'), 'An order a merchandiser sends waits for the GM.');
        $row = \Illuminate\Support\Facades\DB::table('purchase_orders')->where('po_id', $order['po_id'])->first();
        $this->assertSame(0, (int) $row->schedule_hidden);
        $this->assertSame(now()->addMonths(3)->startOfMonth()->toDateString(), substr((string) $row->schedule_month, 0, 10), 'Its month is the one it is delivered in.');
        $this->assertSame(1, \Illuminate\Support\Facades\DB::table('schedule_change_requests')->where('po_id', $order['po_id'])->where('kind', 'new_row')->where('status', 'pending')->count());

        $this->assertGreaterThan(0, $told(), 'The GM and the administrator are told.');
        $first = $told();
        $this->assertSame('waiting', $this->getJson("/api/v1/orders/{$order['po_id']}", $this->as($this->token))->json('data.schedule_state'));

        $again = $this->postJson('/api/v1/orders/send-to-schedule', ['po_ids' => [$order['po_id']]], $this->as($this->token))->assertOk();
        $this->assertSame(1, $again->json('data.reminded'), 'Sent again while waiting, the approvers are reminded.');
        $this->assertSame(1, \Illuminate\Support\Facades\DB::table('schedule_change_requests')->where('po_id', $order['po_id'])->where('kind', 'new_row')->where('status', 'pending')->count(), 'Not asked for twice.');
        $this->assertGreaterThan($first, $told());
    }

    private function createOrder(array $overrides = []): array
    {
        return $this->postJson('/api/v1/orders', array_merge([
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'order_type' => 'BULK',
            'order_qty' => 1000,
            'unit_price' => 10,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $overrides), $this->as($this->token))->assertCreated()->json('data');
    }
}
