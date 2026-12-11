<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The GM's sheet and the order form are one record.
 *
 * These are edits by those who keep the schedule, which reach the sheet as
 * they are made. What anybody else changes waits for the GM — see
 * ScheduleApprovalTest.
 *
 * Every row of a month sheet is an order. What the GM types on the sheet has
 * to read the same on the order form, the order list and everywhere else the
 * order is shown; what is changed on the form has to be on the sheet the next
 * time it opens. And a column of the sheet means for the rest
 * of the order what the import has always taken it to mean — IN-HOUSE is yarn
 * in the building, CLOSE is a finished order.
 */
class ScheduleOrderSyncTest extends TestCase
{
    private function freshMonth(string $month): string
    {
        DB::table('purchase_orders')->where('schedule_month', $month)->delete();

        return $month;
    }

    private function makeScheduleRow(string $month, int $line = 5): int
    {
        $styleId = $this->makeStyle();
        $buyerId = DB::table('styles')->where('style_id', $styleId)->value('buyer_id');
        $code = $this->unique();

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'SYN-'.$code,
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id'),
            'order_qty' => 3000,
            'confirmed_qty' => 3000,
            'costing_minutes' => 50,
            'order_date' => $month,
            'delivery_date' => date('Y-m-d', strtotime($month.' +3 months')),
            'schedule_month' => $month,
            'source_ref' => strtoupper(date('F Y', strtotime($month))).' row '.$line,
            'schedule_line' => $line,
            'schedule_buyer_label' => 'TEST BRAND- '.$code,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function sheet(string $token, int $poId, array $changes): array
    {
        return $this->patchJson('/api/v1/master-schedule/rows', ['rows' => [['po_id' => $poId, 'changes' => $changes]]], $this->as($token))
            ->assertOk()
            ->json('data.results.0');
    }

    /**
     * The administrator: like the GM they keep the schedule, and unlike the GM
     * they also work on the order form.
     */
    private function keeper(): string
    {
        return $this->signIn('admin@linkin.ai', companyId: 1)['token'];
    }

    private function order(int $poId): object
    {
        return DB::table('purchase_orders')->where('po_id', $poId)->first();
    }

    public function test_the_yarn_columns_say_whether_the_yarn_is_in_the_building_and_when_it_is_due(): void
    {
        ['token' => $token] = $this->signIn('gm@linkin.ai', companyId: 1);
        $poId = $this->makeScheduleRow($this->freshMonth('2037-08-01'));

        $this->sheet($token, $poId, ['yarn_local_status' => 'ORDERED ETA 15TH SEP', 'yarn_import_status' => null]);
        $this->assertSame('2037-09-15', $this->order($poId)->yarn_eta);
        $this->assertSame(0, (int) $this->order($poId)->yarn_in_house);

        $this->sheet($token, $poId, ['yarn_local_status' => 'IN-HOUSE']);
        $this->assertSame(1, (int) $this->order($poId)->yarn_in_house);
    }

    public function test_quantity_and_inspection_date_carry_to_the_confirmed_quantity_and_the_delivery_date(): void
    {
        ['token' => $token] = $this->signIn('gm@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2037-09-01');
        $poId = $this->makeScheduleRow($month);
        DB::table('purchase_orders')->where('po_id', $poId)->update(['delivery_date' => null]);

        $this->sheet($token, $poId, ['order_qty' => 4200, 'inspection_date' => '2037-09-20']);

        $order = $this->order($poId);
        $this->assertEquals(4200, $order->confirmed_qty);
        $this->assertSame('2037-09-20', $order->delivery_date);

        // A delivery date somebody set themselves is theirs.
        DB::table('purchase_orders')->where('po_id', $poId)->update(['delivery_date' => '2037-10-30']);
        $this->sheet($token, $poId, ['inspection_date' => '2037-09-25']);
        $this->assertSame('2037-10-30', $this->order($poId)->delivery_date);
    }

    public function test_prod_status_moves_the_order_forward_and_never_back(): void
    {
        ['token' => $token] = $this->signIn('gm@linkin.ai', companyId: 1);
        $poId = $this->makeScheduleRow($this->freshMonth('2037-10-01'));
        $code = fn () => DB::table('po_statuses')->where('status_id', $this->order($poId)->status_id)->value('status_code');

        $this->sheet($token, $poId, ['production_status_note' => 'RUNNING BW']);
        $this->assertSame('KNITTING_IN_PROGRESS', $code());

        $this->sheet($token, $poId, ['production_status_note' => 'NOT RCVD']);
        $this->assertSame('KNITTING_IN_PROGRESS', $code(), 'The sheet never moves an order back.');
    }

    public function test_a_closed_order_can_still_be_corrected_on_the_form(): void
    {
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $poId = $this->makeScheduleRow($this->freshMonth('2038-03-01'));

        $this->sheet($gm, $poId, ['production_status_note' => 'CLOSE']);
        $this->assertSame('COMPLETED', DB::table('po_statuses')->where('status_id', $this->order($poId)->status_id)->value('status_code'));

        $this->putJson("/api/v1/orders/{$poId}", ['costing_minutes' => 59, 'remarks' => 'shipped short'], $this->as($this->keeper()))->assertOk();

        $this->assertEquals(59, $this->order($poId)->costing_minutes);
        $this->assertSame('shipped short', $this->order($poId)->remarks);
    }

    public function test_style_details_on_the_sheet_is_the_item_name_on_the_order_and_back_again(): void
    {
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2037-11-01');
        $poId = $this->makeScheduleRow($month);

        $this->sheet($gm, $poId, ['style_details' => 'BUTTON CARDIGAN']);
        $this->assertSame('BUTTON CARDIGAN', $this->order($poId)->item_name_code);

        $this->putJson("/api/v1/orders/{$poId}", ['item_name_code' => 'ZIP CARDIGAN'], $this->as($this->keeper()))->assertOk();

        $row = collect($this->getJson('/api/v1/master-schedule/month/2037-11', $this->as($gm))->json('data.rows'))->firstWhere('po_id', $poId);
        $this->assertSame('ZIP CARDIGAN', $row['style_details']);
    }

    public function test_the_order_form_writes_the_schedule_columns_the_sheet_shows(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2037-12-01');
        $poId = $this->makeScheduleRow($month);

        $this->putJson("/api/v1/orders/{$poId}", [
            'inspection_date' => '2037-12-18',
            'yarn_import_status' => 'IN-HOUSE',
            'trims_eta' => '20TH DEC',
            'production_status_note' => 'RUNNING BW',
            'certificate' => 'OCS',
            'gauge' => '12',
            'schedule_yarn_composition' => '100% COTTON 2/32',
            'schedule_highlight' => 'amendment',
            'schedule_awareness' => 'Yes',
        ], $this->as($this->keeper()))->assertOk();

        $row = collect($this->getJson('/api/v1/master-schedule/month/2037-12', $this->as($gm))->json('data.rows'))->firstWhere('po_id', $poId);

        $this->assertSame('2037-12-18', $row['inspection_date']);
        $this->assertSame('IN-HOUSE', $row['yarn_import_status']);
        $this->assertSame('20TH DEC', $row['trims_eta']);
        $this->assertSame('RUNNING BW', $row['production_status_note']);
        $this->assertSame('OCS', $row['certificate']);
        $this->assertSame('12', $row['gauge']);
        $this->assertSame('100% COTTON 2/32', $row['yarn_composition']);
        $this->assertSame('amendment', $row['highlight']);
        $this->assertTrue($row['awareness']);

        // And the order list shows the same, from the same record.
        $listed = collect($this->getJson('/api/v1/orders?search='.urlencode($this->order($poId)->po_number), $this->as($this->keeper()))->json('data'))
            ->firstWhere('po_id', $poId);
        $this->assertSame('2037-12-18', $listed['schedule']['inspection_date']);
        $this->assertSame('RUNNING BW', $listed['schedule']['production_status_note']);

        // And where on the month's sheet it sits, so the list can keep the sheet's order.
        $this->assertSame('2037-12-01', $listed['schedule']['month']);
        $this->assertSame(5, $listed['schedule']['line']);
    }

    public function test_an_order_raised_on_the_form_is_on_its_month_sheet_and_one_started_on_the_sheet_is_on_the_order_list(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $this->freshMonth('2038-01-01');
        $styleId = $this->makeStyle();
        $buyerId = DB::table('styles')->where('style_id', $styleId)->value('buyer_id');

        $raised = $this->postJson('/api/v1/orders', [
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_qty' => 1200,
            'order_date' => '2038-01-10',
        ], $this->as($merch))->assertCreated()->json('data.po_id');
        // Sent from the PO list, as a merchandiser does.
        $this->postJson('/api/v1/orders/send-to-schedule', ['po_ids' => [$raised]], $this->as($merch))->assertOk();

        $months = collect($this->getJson('/api/v1/master-schedule/workbook?rows_only=1', $this->as($gm))->json('data.months'))->keyBy('key');
        $this->assertContains($raised, array_column($months['2038-01']['rows'], 'po_id'));

        // Started on the sheet: numbered after its style once it has one.
        $started = $this->postJson('/api/v1/master-schedule/month/2038-01/rows', ['position' => 1], $this->as($gm))->json('data.row.po_id');
        $styleNo = 'SHEET-'.$this->unique();
        $this->sheet($gm, $started, ['style_no' => $styleNo, 'order_qty' => 900]);

        $this->assertSame($styleNo, $this->order($started)->po_number);

        $listed = collect($this->getJson('/api/v1/orders?search='.urlencode($styleNo), $this->as($this->keeper()))->json('data'))->pluck('po_id');
        $this->assertContains($started, $listed->all());
    }

    public function test_byr_name_brand_and_factory_on_the_form_are_the_sheets_own(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2038-02-01');
        $poId = $this->makeScheduleRow($month);

        $buyerId = $this->makeBuyer();
        $brand = 'BRAND '.$this->unique();
        DB::table('buyer_brands')->insert(['buyer_id' => $buyerId, 'brand_code' => 'B'.$this->unique(), 'brand_name' => $brand, 'created_at' => now(), 'updated_at' => now()]);

        // BYR NAME as the sheet writes it: a known brand settles the buyer.
        $this->putJson("/api/v1/orders/{$poId}", ['schedule_buyer_label' => $brand.'- NAG LITON'], $this->as($this->keeper()))->assertOk();

        $order = $this->order($poId);
        $this->assertSame($buyerId, (int) $order->buyer_id);
        $this->assertSame('NAG LITON', $order->merchandiser_name);

        $row = collect($this->getJson('/api/v1/master-schedule/month/2038-02', $this->as($gm))->json('data.rows'))->firstWhere('po_id', $poId);
        $this->assertSame($brand.'- NAG LITON', $row['buyer_name']);

        // Sending the same BYR NAME back with a different buyer chosen from the
        // list keeps the buyer that was chosen.
        $other = $this->makeBuyer();
        $this->putJson("/api/v1/orders/{$poId}", ['buyer_id' => $other, 'schedule_buyer_label' => $brand.'- NAG LITON'], $this->as($this->keeper()))->assertOk();
        $this->assertSame($other, (int) $this->order($poId)->buyer_id);

        // The order list shows the minutes the sheet shows.
        $listed = $this->getJson("/api/v1/orders/{$poId}", $this->as($merch))->json('data');
        $this->assertEquals(3000 * 50, $listed['schedule']['total_minutes']);

        // DSIL on the form is DSIL ORD'S on the sheet: the order moves company.
        $this->putJson("/api/v1/orders/{$poId}", ['factory' => 'DSIL'], $this->as($this->keeper()))->assertOk();
        $this->assertSame(2, (int) $this->order($poId)->company_id);

        $row = collect($this->getJson('/api/v1/master-schedule/month/2038-02', $this->as($gm))->json('data.rows'))->firstWhere('po_id', $poId);
        $this->assertSame('DSIL', $row['dsil_order']);
    }
}
