<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Sending an order straight to a department from the PO list.
 *
 * Asked for so that no button waits on another: the merchandiser can put an
 * order wherever the work is, and the move is still recorded and announced.
 */
class OrderSendToTest extends TestCase
{
    private string $token;

    private int $poId;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->poId = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 500,
        ], $this->as($this->token))->assertCreated()->json('data.po_id');
    }

    public function test_an_order_goes_straight_to_any_department_and_the_move_is_kept(): void
    {
        // From the start of the line to Knitting with nothing in between.
        $this->sendTo('SENT_TO_KNITTING')->assertOk();
        $this->assertSame('SENT_TO_KNITTING', $this->statusCodeOf($this->poId));

        // And back to Yarn — re-planned.
        $this->sendTo('SENT_TO_YARN')->assertOk();
        $this->assertSame('SENT_TO_YARN', $this->statusCodeOf($this->poId));

        $this->assertSame(
            2,
            DB::table('po_workflow_history')->where('po_id', $this->poId)
                ->whereIn('to_status_id', DB::table('po_statuses')->whereIn('status_code', ['SENT_TO_KNITTING', 'SENT_TO_YARN'])->pluck('status_id'))
                ->whereNotNull('changed_by')->count(),
            'Every send is a status change, and the history keeps who made it.'
        );
    }

    public function test_sending_it_where_it_already_is_says_so(): void
    {
        $this->sendTo('SENT_TO_STORE')->assertOk();

        $this->assertRefused($this->sendTo('SENT_TO_STORE'), 'already_there', 'A move has to move the order.');
    }

    public function test_only_the_departments_are_destinations(): void
    {
        $this->sendTo('COMPLETED')->assertStatus(422);
    }

    private function sendTo(string $status)
    {
        return $this->postJson("/api/v1/orders/{$this->poId}/send-to", ['to_status' => $status], $this->as($this->token));
    }
}
