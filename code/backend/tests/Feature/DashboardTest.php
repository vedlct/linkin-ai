<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * The screen everybody lands on.
 *
 * It used to be made up: a fixed list of figures in the browser bundle, five
 * invented activity sentences, a mock order table, and a count of the forms the
 * viewer had typed into their own localStorage. A front door that reports on
 * nothing is worse than no front door, because people believe it.
 */
class DashboardTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    public function test_everybody_has_a_dashboard_whatever_modules_they_hold(): void
    {
        // A quality inspector holds neither merchandising nor reports, and
        // still has a front page. Every figure on it is a count rather than a
        // record, which is what makes that safe.
        ['token' => $qcToken] = $this->signIn('qc@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/dashboard', $this->as($qcToken))
            ->assertOk()
            ->assertJsonStructure(['data' => ['metrics', 'activity', 'orders']]);
    }

    public function test_a_signed_out_visitor_gets_nothing(): void
    {
        $this->getJson('/api/v1/dashboard')->assertUnauthorized();
    }

    public function test_the_figures_are_numbers_rather_than_decimal_strings(): void
    {
        $metrics = $this->dashboard()['metrics'];

        $this->assertIsInt($metrics['active_orders']);
        $this->assertIsNotString(
            $metrics['total_confirmed_qty'],
            'A dashboard colours a figure by comparing it with zero, and "0.00" is not zero '
            .'to a comparison.'
        );
        $this->assertIsNotString($metrics['budget_remaining_usd']);
    }

    public function test_the_figures_are_the_same_ones_the_management_report_reads(): void
    {
        $fromDashboard = $this->dashboard()['metrics']['active_orders'];

        // The report is management's, and a merchandiser does not hold that
        // module — which is the point. Two people with different access read
        // the same figure because it comes from one view.
        ['token' => $management] = $this->signIn('management@linkin.ai', companyId: 1);

        $fromReport = $this->getJson('/api/v1/reports/dashboard', $this->as($management))
            ->assertOk()->json('data.active_orders');

        $this->assertSame(
            (int) $fromReport,
            $fromDashboard,
            'The number on the front page and the number in the report are one number, '
            .'because they are one view.'
        );
    }

    public function test_the_activity_stream_is_what_actually_happened(): void
    {
        $order = $this->anOrder();

        $this->postJson("/api/v1/orders/{$order['po_id']}/advance", [
            'to_status' => 'CREATED',
            'remarks' => 'Checked against the buyer sheet.',
        ], $this->as($this->token))->assertOk();

        $activity = collect($this->dashboard()['activity']);
        $mine = $activity->firstWhere('po_number', $order['po_number']);

        $this->assertNotNull($mine, 'A move just made belongs at the top of the stream.');
        $this->assertSame('Created', $mine['to_status']);
        $this->assertSame('Merchandising User', $mine['changed_by']);
        $this->assertSame('Checked against the buyer sheet.', $mine['remarks']);
    }

    public function test_the_first_move_comes_from_nowhere(): void
    {
        $order = $this->anOrder();

        $first = collect($this->dashboard()['activity'])
            ->where('po_number', $order['po_number'])
            ->last();

        $this->assertNotNull($first);
        $this->assertNull(
            $first['from_status'],
            'An order does not come from anywhere. Inventing a previous status would put a '
            .'move in the record that nobody made.'
        );
    }

    public function test_one_companys_dashboard_does_not_narrate_the_others_day(): void
    {
        $order = $this->anOrder();

        ['token' => $other] = $this->signIn('merch@linkin.ai', companyId: 2);
        $theirs = $this->getJson('/api/v1/dashboard', $this->as($other))->assertOk()->json('data');

        $this->assertNotContains(
            $order['po_number'],
            collect($theirs['activity'])->pluck('po_number'),
            'The history table has no company of its own; the boundary comes from joining '
            .'through the orders.'
        );
        $this->assertNotContains(
            $order['po_number'],
            collect($theirs['orders'])->pluck('po_number')
        );
    }

    public function test_the_order_table_holds_the_orders_that_exist(): void
    {
        $order = $this->anOrder();

        $rows = collect($this->dashboard()['orders']);

        $this->assertLessThanOrEqual(10, $rows->count());
        $this->assertContains(
            $order['po_number'],
            $rows->pluck('po_number'),
            'The newest order belongs on a table of the newest orders.'
        );
    }

    /**
     * @return array<string, mixed>
     */
    private function dashboard(): array
    {
        return $this->getJson('/api/v1/dashboard', $this->as($this->token))
            ->assertOk()->json('data');
    }

    /**
     * @return array<string, mixed>
     */
    private function anOrder(): array
    {
        $buyerId = $this->makeBuyer();

        return $this->postJson('/api/v1/orders', [
            'buyer_id' => $buyerId,
            'style_id' => $this->makeStyle($buyerId),
            'order_type' => 'BULK',
            'order_qty' => 1000,
            'unit_price' => 10,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $this->as($this->token))->assertCreated()->json('data');
    }
}
