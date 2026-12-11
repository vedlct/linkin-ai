<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * Each department moves an order on from its own step.
 *
 * The workflow names who makes each move: Design completes the consumption,
 * Yarn and Store mark their materials ready. The move used to sit inside the
 * merchandise module, so a design user was refused before the workflow was even
 * asked — and merchandising ended up making every department's moves. Found by
 * walking a real order from the master schedule through the whole workflow.
 */
class DepartmentMoveTest extends TestCase
{
    private string $merch;

    private int $orderId;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->merch] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->orderId = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 1200,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $this->as($this->merch))->assertCreated()->json('data.po_id');

        $this->move($this->merch, 'CREATED')->assertOk();
        $this->move($this->merch, 'SENT_TO_DESIGN')->assertOk();
    }

    private function move(string $token, string $to)
    {
        return $this->postJson("/api/v1/orders/{$this->orderId}/advance", ['to_status' => $to], $this->as($token));
    }

    public function test_design_finds_the_order_waiting_and_makes_its_own_move(): void
    {
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);

        $waiting = collect($this->getJson('/api/v1/orders/waiting-for-me?per_page=200', $this->as($design))
            ->assertOk()->json('data'));
        $row = $waiting->firstWhere('po_id', $this->orderId);

        $this->assertNotNull($row, 'An order sent to Design is waiting for Design.');
        $this->assertSame(['DESIGN_COMPLETED'], array_column($row['next_moves'], 'status_code'));

        // Design is done when the sheet is, not before.
        $this->move($design, 'DESIGN_COMPLETED')->assertStatus(422)->assertJsonPath('error.code', 'sheet_not_submitted');

        $this->submitConsumptionSheet($this->orderId, $design);
        $this->assertSame('DESIGN_COMPLETED', $this->statusCodeOf($this->orderId));
    }

    public function test_a_department_cannot_make_another_departments_move(): void
    {
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $this->move($yarn, 'DESIGN_COMPLETED')
            ->assertForbidden()
            ->assertJsonPath('error.code', 'not_your_step');
    }

    public function test_yarn_moves_its_step_once_merchandising_hands_it_over(): void
    {
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $this->submitConsumptionSheet($this->orderId, $design);
        // Yarn waits for the approved sheet; approving it hands the order over.
        $this->move($this->merch, 'SENT_TO_YARN')->assertStatus(422)->assertJsonPath('error.code', 'sheet_not_approved');
        $this->approveConsumptionSheet($this->orderId, $this->merch);
        $this->assertSame('SENT_TO_YARN', $this->statusCodeOf($this->orderId));

        $this->move($yarn, 'YARN_PROCESSING')->assertOk();
        $this->move($yarn, 'YARN_READY')->assertOk();
    }

    public function test_a_role_with_no_part_in_the_workflow_is_refused(): void
    {
        ['token' => $qc] = $this->signIn('qc@linkin.ai', companyId: 1);

        $this->move($qc, 'DESIGN_COMPLETED')->assertForbidden();
        $this->getJson('/api/v1/orders/waiting-for-me', $this->as($qc))
            ->assertOk()
            ->assertJsonCount(0, 'data');
    }

    public function test_merchandising_can_still_move_any_step_the_workflow_allows(): void
    {
        // The procedure still refuses a design step to merchandising: the
        // controller lets merchandising ask, the database answers.
        $this->move($this->merch, 'DESIGN_COMPLETED')->assertStatus(422);
    }
}
