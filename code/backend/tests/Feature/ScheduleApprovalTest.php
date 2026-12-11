<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * What reaches the master schedule, the GM decides.
 *
 * A merchandiser's change to anything the sheet shows waits — the order reads
 * as it did, everywhere — until the GM approves it as asked, corrects it, or
 * turns it down. What is not on the sheet is saved as usual.
 */
class ScheduleApprovalTest extends TestCase
{
    private function sheetOrder(string $month): int
    {
        DB::table('purchase_orders')->where('schedule_month', $month)->delete();
        $styleId = $this->makeStyle();

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'APR-'.$this->unique(),
            'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'),
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id'),
            'order_qty' => 3000,
            'confirmed_qty' => 3000,
            'order_date' => $month,
            'schedule_month' => $month,
            'schedule_line' => 1,
            'remarks' => 'as booked',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function order(int $poId): object
    {
        return DB::table('purchase_orders')->where('po_id', $poId)->first();
    }

    /** @return array<string, array> the waiting changes for this order, by column */
    private function waiting(string $token, int $poId): array
    {
        return collect($this->getJson('/api/v1/master-schedule/changes', $this->as($token))->assertOk()->json('data.changes'))
            ->where('po_id', $poId)
            ->keyBy(fn ($change) => $change['column'] ?? 'new_row')
            ->all();
    }

    public function test_a_merchandisers_change_to_the_sheet_waits_and_the_rest_is_saved(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $poId = $this->sheetOrder('2039-01-01');

        $saved = $this->putJson("/api/v1/orders/{$poId}", [
            'order_qty' => 4200,
            'remarks' => 'buyer added a colour',
            'delivery_date' => '2039-04-30',
        ], $this->as($merch))->assertOk()->json('data');

        // Not on the order yet: not here, not on the sheet, not anywhere.
        $this->assertEquals(3000, $this->order($poId)->order_qty);
        $this->assertSame('as booked', $this->order($poId)->remarks);
        // The delivery date is not on the sheet, and is saved.
        $this->assertSame('2039-04-30', $this->order($poId)->delivery_date);

        $this->assertEqualsCanonicalizing(['order_qty', 'remarks'], array_column($saved['held_for_approval'], 'column'));
        $this->assertCount(2, $saved['schedule_pending']);

        // Everybody who reads the schedule sees what is waiting, and who asked.
        $waiting = $this->waiting($merch, $poId);
        $this->assertSame('3000', $waiting['order_qty']['old_value']);
        $this->assertSame('4200', $waiting['order_qty']['new_value']);
        $this->assertSame('ORDER QTY', $waiting['order_qty']['head']);
        $this->assertSame('2039-01', $waiting['order_qty']['month']);
        $this->assertNotNull($waiting['remarks']['requested_by']);

        // And nobody but the GM and the administrator decides.
        $this->postJson("/api/v1/master-schedule/changes/{$waiting['order_qty']['request_id']}/approve", [], $this->as($merch))
            ->assertForbidden();
    }

    public function test_the_gm_approves_as_asked_corrects_or_turns_down(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $poId = $this->sheetOrder('2039-02-01');

        $this->putJson("/api/v1/orders/{$poId}", [
            'order_qty' => 4200,
            'remarks' => 'buyer added a colour',
            'inspection_date' => '2039-03-15',
        ], $this->as($merch))->assertOk();

        $waiting = $this->waiting($gm, $poId);

        // As asked: the order takes it, and what follows from it follows.
        $row = $this->postJson("/api/v1/master-schedule/changes/{$waiting['order_qty']['request_id']}/approve", [], $this->as($gm))
            ->assertOk()->json('data.row');
        $this->assertEquals(4200, $row['order_qty']);
        $this->assertEquals(4200, $this->order($poId)->confirmed_qty);

        // Corrected: what the GM typed is what goes on.
        $this->postJson("/api/v1/master-schedule/changes/{$waiting['remarks']['request_id']}/approve", [
            'edited' => true,
            'value' => 'buyer added navy',
        ], $this->as($gm))->assertOk();
        $this->assertSame('buyer added navy', $this->order($poId)->remarks);

        // Turned down: the order keeps what it said.
        $this->postJson("/api/v1/master-schedule/changes/{$waiting['inspection_date']['request_id']}/reject", [], $this->as($gm))
            ->assertOk();
        $this->assertNull($this->order($poId)->inspection_date);

        $this->assertSame([], $this->waiting($gm, $poId));

        // A change is decided once.
        $this->postJson("/api/v1/master-schedule/changes/{$waiting['remarks']['request_id']}/approve", [], $this->as($gm))
            ->assertStatus(409);
    }

    public function test_the_approvers_are_told_and_so_is_whoever_asked(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);
        $poId = $this->sheetOrder('2039-06-01');

        $this->putJson("/api/v1/orders/{$poId}", ['order_qty' => 4200, 'remarks' => 'navy added'], $this->as($merch))->assertOk();
        $request = $this->waiting($gm, $poId)['order_qty']['request_id'];

        // One alert per save, to both who approve, opening the sheet on the change.
        foreach ([$gm, $admin] as $approver) {
            $told = collect($this->getJson('/api/v1/notifications', $this->as($approver))->assertOk()->json('data'))
                ->where('entity_id', $poId)->where('category', 'schedule');
            $this->assertCount(1, $told);
            $this->assertStringContainsString('ORDER QTY, REMARKS', $told->first()['message']);
            $this->assertStringContainsString('change=', $told->first()['link_url']);
        }

        $this->postJson("/api/v1/master-schedule/changes/{$request}/approve", [], $this->as($gm))->assertOk();

        $answer = collect($this->getJson('/api/v1/notifications', $this->as($merch))->assertOk()->json('data'))
            ->where('entity_id', $poId)->where('category', 'schedule')->first();
        $this->assertSame('Change approved', $answer['title']);
        $this->assertStringContainsString('ORDER QTY', $answer['message']);
        // Named by who decided, and recorded against them.
        $this->assertStringContainsString('approved by GM Boss', $answer['message']);
        $this->assertNotNull(DB::table('schedule_change_requests')->where('request_id', $request)->value('decided_by'));
    }

    public function test_asking_again_replaces_what_was_waiting_on_the_same_cell(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $poId = $this->sheetOrder('2039-03-01');

        $this->putJson("/api/v1/orders/{$poId}", ['order_qty' => 4200], $this->as($merch))->assertOk();
        $this->putJson("/api/v1/orders/{$poId}", ['order_qty' => 4500], $this->as($merch))->assertOk();

        $waiting = $this->waiting($merch, $poId);
        $this->assertCount(1, $waiting);
        $this->assertSame('4500', $waiting['order_qty']['new_value']);
    }

    public function test_an_order_raised_by_a_merchandiser_waits_on_its_sheet_and_comes_off_when_turned_down(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        DB::table('purchase_orders')->where('order_date', 'like', '2039-04%')->delete();
        $styleId = $this->makeStyle();

        $poId = $this->postJson('/api/v1/orders', [
            'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'),
            'style_id' => $styleId,
            'order_qty' => 1200,
            'order_date' => '2039-04-10',
        ], $this->as($merch))->assertCreated()->json('data.po_id');

        $onSheet = fn () => collect($this->getJson('/api/v1/master-schedule/workbook?rows_only=1', $this->as($gm))->json('data.months'))
            ->flatMap(fn ($month) => array_column($month['rows'], 'po_id'))
            ->contains($poId);

        $this->assertFalse($onSheet(), 'On the merchandiser\u{2019}s list only, until they send it.');
        $this->postJson('/api/v1/orders/send-to-schedule', ['po_ids' => [$poId]], $this->as($merch))->assertOk();
        $this->assertTrue($onSheet(), 'Sent, it is on its sheet, highlighted as waiting.');
        $waiting = $this->waiting($gm, $poId);
        $this->assertSame('new_row', $waiting['new_row']['kind']);

        $this->postJson("/api/v1/master-schedule/changes/{$waiting['new_row']['request_id']}/reject", [], $this->as($gm))->assertOk();

        $this->assertFalse($onSheet(), 'Turned down, it comes off the sheet.');
        $this->getJson("/api/v1/orders/{$poId}", $this->as($merch))->assertOk();
    }

    public function test_the_administrators_changes_go_straight_on(): void
    {
        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);
        $poId = $this->sheetOrder('2039-05-01');

        $saved = $this->putJson("/api/v1/orders/{$poId}", ['order_qty' => 4200], $this->as($admin))->assertOk()->json('data');

        $this->assertEquals(4200, $this->order($poId)->order_qty);
        $this->assertSame([], $saved['held_for_approval']);
    }
}
