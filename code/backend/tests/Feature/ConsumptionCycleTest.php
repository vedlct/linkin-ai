<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Asking Design for a consumption, and everything that follows from it.
 *
 * "Request Consumption" on the PO list used to move the order and nothing more:
 * Design saw it waiting and had no sheet to answer on. Now the order brings
 * its sheet with it, each side hears when the work reaches them, and the
 * sheet's answer is what moves the order on — submitted, Design is done;
 * approved, it goes to Yarn.
 */
class ConsumptionCycleTest extends TestCase
{
    private function notesFor(string $token, int $poId): array
    {
        return collect($this->getJson('/api/v1/notifications', $this->as($token))->assertOk()->json('data'))
            ->where('entity_id', $poId)->pluck('title')->values()->all();
    }

    public function test_an_order_sent_to_design_brings_its_sheet_and_the_answer_moves_it_to_yarn(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $poId = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 1000,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $this->as($merch))->assertCreated()->json('data.po_id');

        // Request Consumption, as the PO list does it.
        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'CREATED'], $this->as($merch))->assertOk();
        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'SENT_TO_DESIGN'], $this->as($merch))->assertOk();

        // Design has a sheet to answer on, and has been told.
        $sheet = collect($this->getJson('/api/v1/design-requests?queue=design', $this->as($design))->assertOk()->json('data'))
            ->firstWhere('po_id', $poId);
        $this->assertNotNull($sheet, 'The order is in Design\'s queue with a sheet.');
        $this->assertContains('Consumption sheet needed', $this->notesFor($design, $poId));

        // Design answers, with the yarn count: the order has done Design, and
        // the merchandiser is told.
        $this->submitConsumptionSheet($poId, $design);
        $this->assertSame('DESIGN_COMPLETED', $this->statusCodeOf($poId));
        $this->assertContains('Consumption sheet ready to approve', $this->notesFor($merch, $poId));

        $line = $this->getJson("/api/v1/design-requests/{$sheet['id']}", $this->as($merch))->assertOk()->json('data.lines.0');
        $this->assertSame('2/32 Nm', $line['yarn_count']);
        $this->assertNotNull($line['size'], 'The size reads back by its label.');

        // And the lists read with it, for both sides.
        $this->getJson('/api/v1/design-requests', $this->as($design))->assertOk();
        $this->getJson('/api/v1/design-requests?queue=merchandising', $this->as($merch))->assertOk();

        // Approved: the order is with Yarn, who are told.
        $this->approveConsumptionSheet($poId, $merch);
        $this->assertSame('SENT_TO_YARN', $this->statusCodeOf($poId));
        $this->assertContains('Order sent to Yarn', $this->notesFor($yarn, $poId));
        $this->assertContains('Consumption sheet approved', $this->notesFor($design, $poId));
    }

    public function test_every_department_finds_the_order_waiting_moves_it_on_and_the_next_one_hears(): void
    {
        $tokens = [];
        foreach (['merch', 'design', 'yarn', 'store', 'knitting', 'linking', 'finishing'] as $who) {
            $tokens[$who] = $this->signIn("{$who}@linkin.ai", companyId: 1)['token'];
        }

        $poId = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 800,
            'delivery_date' => now()->addMonths(3)->toDateString(),
        ], $this->as($tokens['merch']))->assertCreated()->json('data.po_id');

        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'CREATED'], $this->as($tokens['merch']))->assertOk();
        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'SENT_TO_DESIGN'], $this->as($tokens['merch']))->assertOk();
        $this->submitConsumptionSheet($poId, $tokens['design']);
        $this->approveConsumptionSheet($poId, $tokens['merch']);

        // Each department takes the order from its own waiting list.
        $steps = [
            ['yarn', 'YARN_PROCESSING'], ['yarn', 'YARN_READY'], ['yarn', 'SENT_TO_STORE'],
            ['store', 'STORE_PROCESSING'], ['store', 'STORE_READY'],
            ['knitting', 'SENT_TO_KNITTING'], ['knitting', 'KNITTING_IN_PROGRESS'], ['knitting', 'KNITTING_COMPLETED'], ['knitting', 'SENT_TO_LINKING'],
            ['linking', 'LINKING_IN_PROGRESS'], ['linking', 'LINKING_COMPLETED'], ['linking', 'SENT_TO_FINISHING'],
            ['finishing', 'FINISHING_IN_PROGRESS'], ['finishing', 'READY_TO_SHIP'],
        ];

        foreach ($steps as [$who, $to]) {
            $row = collect($this->getJson('/api/v1/orders/waiting-for-me?per_page=200', $this->as($tokens[$who]))->assertOk()->json('data'))
                ->firstWhere('po_id', $poId);
            $this->assertNotNull($row, "The order waits for {$who} before {$to}.");
            $this->assertContains($to, array_column($row['next_moves'], 'status_code'), "{$who} is offered {$to}.");

            $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => $to], $this->as($tokens[$who]))->assertOk();
        }

        // Each hand-over reached the department it handed to, and the end came
        // back to the merchandiser.
        $this->assertContains('Order sent to Store', $this->notesFor($tokens['store'], $poId));
        $this->assertContains('Order sent to Knitting', $this->notesFor($tokens['knitting'], $poId));
        $this->assertContains('Order sent to Linking', $this->notesFor($tokens['linking'], $poId));
        $this->assertContains('Order sent to Finishing', $this->notesFor($tokens['finishing'], $poId));
        $this->assertContains('Ready to ship', $this->notesFor($tokens['merch'], $poId));
    }

    public function test_a_sheet_sent_back_tells_design_why(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);

        $poId = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 500,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $this->as($merch))->assertCreated()->json('data.po_id');

        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'CREATED'], $this->as($merch))->assertOk();
        $this->postJson("/api/v1/orders/{$poId}/advance", ['to_status' => 'SENT_TO_DESIGN'], $this->as($merch))->assertOk();
        $this->submitConsumptionSheet($poId, $design);

        $requestId = DB::table('design_consumption_requests')->where('po_id', $poId)->where('is_current', 1)->value('request_id');
        $this->postJson("/api/v1/design-requests/{$requestId}/reject", ['reason' => 'Sleeve consumption looks low'], $this->as($merch))->assertOk();

        $told = collect($this->getJson('/api/v1/notifications', $this->as($design))->json('data'))
            ->where('entity_id', $poId)->firstWhere('title', 'Consumption sheet sent back');
        $this->assertStringContainsString('Sleeve consumption looks low', $told['message']);
    }
}
