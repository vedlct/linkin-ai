<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The row colours of the master schedule.
 *
 * A merchandiser's order goes up YELLOW when they send it, and they may turn
 * it BLUE; management, the GM and the administrator use every colour and the
 * red lettering. Whoever changes a colour, the people it concerns are told.
 */
class ScheduleColourTest extends TestCase
{
    private function sheetOrder(string $month, ?int $createdBy = null): int
    {
        DB::table('purchase_orders')->where('schedule_month', $month)->delete();
        $styleId = $this->makeStyle();

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'CLR-'.$this->unique(),
            'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'),
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id'),
            'order_qty' => 3000,
            'confirmed_qty' => 3000,
            'order_date' => $month,
            'schedule_month' => $month,
            'schedule_line' => 1,
            'created_by' => $createdBy,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /** @return \Illuminate\Support\Collection<int, array> */
    private function told(string $token, int $poId)
    {
        return collect($this->getJson('/api/v1/notifications', $this->as($token))->assertOk()->json('data'))
            ->where('entity_id', $poId)->where('category', 'schedule')->values();
    }

    public function test_a_sent_order_goes_up_yellow_and_the_merchandiser_may_turn_it_blue_and_nothing_else(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $styleId = $this->makeStyle();

        $poId = $this->postJson('/api/v1/orders', [
            'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'),
            'style_id' => $styleId,
            'order_qty' => 1200,
            'order_date' => '2040-02-10',
        ], $this->as($merch))->assertCreated()->json('data.po_id');

        $this->postJson('/api/v1/orders/send-to-schedule', ['po_ids' => [$poId]], $this->as($merch))->assertOk();
        $this->assertSame('new-insert', DB::table('purchase_orders')->where('po_id', $poId)->value('schedule_highlight'), 'Sent, it is YELLOW.');

        // Blue, for a correction: straight on, not waiting, and the GM is told.
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_highlight' => 'amendment'], $this->as($merch))->assertOk();
        $this->assertSame('amendment', DB::table('purchase_orders')->where('po_id', $poId)->value('schedule_highlight'));
        $this->assertStringContainsString('BLUE', $this->told($gm, $poId)->firstWhere('title', 'Row colour: BLUE')['message']);

        // The same from the order form.
        $this->putJson("/api/v1/orders/{$poId}", ['schedule_highlight' => 'new-insert'], $this->as($merch))->assertOk();
        $this->assertSame('new-insert', DB::table('purchase_orders')->where('po_id', $poId)->value('schedule_highlight'));

        // Green, red and the red lettering are not theirs.
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_highlight' => 'follow-up'], $this->as($merch))->assertForbidden();
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_highlight' => 'cancelled'], $this->as($merch))->assertForbidden();
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_awareness' => true], $this->as($merch))->assertForbidden();
        $this->putJson("/api/v1/orders/{$poId}", ['schedule_highlight' => 'follow-up'], $this->as($merch))->assertForbidden();
        $this->assertSame('new-insert', DB::table('purchase_orders')->where('po_id', $poId)->value('schedule_highlight'));
    }

    public function test_management_uses_every_colour_and_the_merchandiser_and_departments_are_told(): void
    {
        ['token' => $management] = $this->signIn('management@linkin.ai', companyId: 1);
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);
        $merchId = (int) DB::table('users')->where('email', 'merch@linkin.ai')->value('user_id');
        $poId = $this->sheetOrder('2040-03-01', $merchId);

        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_highlight' => 'follow-up'], $this->as($management))->assertOk();
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_awareness' => true], $this->as($management))->assertOk();

        $order = DB::table('purchase_orders')->where('po_id', $poId)->first();
        $this->assertSame('follow-up', $order->schedule_highlight);
        $this->assertSame(1, (int) $order->schedule_awareness);

        foreach (['merchandiser' => $merch, 'design' => $design, 'yarn' => $yarn] as $who => $token) {
            $told = $this->told($token, $poId);
            $this->assertNotNull($told->firstWhere('title', 'Row colour: GREEN'), "The {$who} is told of the green.");
            $this->assertTrue($told->contains(fn ($note) => str_contains($note['message'], 'red lettering')), "The {$who} is told of the red lettering.");
        }

        // Red cancels the order, as it does on the sheet.
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_highlight' => 'cancelled'], $this->as($management))->assertOk();
        $this->assertSame(1, (int) DB::table('purchase_orders')->where('po_id', $poId)->value('is_cancelled'));

        // Somebody with no part in the colours cannot paint.
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}/colour", ['schedule_highlight' => 'follow-up'], $this->as($design))->assertForbidden();
    }
}
