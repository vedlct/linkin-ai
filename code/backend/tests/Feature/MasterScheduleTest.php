<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The master schedule, served as the workbook.
 *
 * The client has planned its year in one spreadsheet for as long as anybody
 * remembers, and the colour of a row is not decoration — each month sheet
 * prints the key above its rows, and the planners read the colour before they
 * read the figures. So the tests here are mostly about the colour: that the
 * six meanings survive, that the two the record can work out are worked out,
 * and that a colour a person chose is never quietly overruled.
 */
class MasterScheduleTest extends TestCase
{

    /**
     * One row on a month sheet of its own.
     *
     * Built here rather than borrowed from whatever the import left behind:
     * these tests are about how a row on the schedule behaves, and a row
     * another test has since cancelled or removed would make them say so for
     * the wrong reason.
     */

    /**
     * A month with nothing on it.
     *
     * The suite does not roll back between tests, so a month is shared with
     * whatever earlier tests put there. Any test that asserts about position —
     * what is first, what follows what — has to start from an empty sheet or it
     * is really asserting about the order the suite happened to run in.
     */
    private function freshMonth(string $month): string
    {
        DB::table('purchase_orders')->where('schedule_month', $month)->delete();

        return $month;
    }

    private function makeScheduleRow(string $month = '2034-08-01', int $line = 5): int
    {
        $styleId = $this->makeStyle();
        $buyerId = DB::table('styles')->where('style_id', $styleId)->value('buyer_id');
        $code = $this->unique();

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'SCH-'.$code,
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id')
                ?? DB::table('po_statuses')->min('status_id'),
            'order_qty' => 3000,
            'costing_minutes' => 50,
            'order_date' => $month,
            // After the order date, whichever month this row is on: the
            // database checks that the one follows the other.
            'delivery_date' => date('Y-m-d', strtotime($month.' +3 months')),
            'schedule_month' => $month,
            'source_ref' => strtoupper(date('F Y', strtotime($month))).' row '.$line,
            // Where the row sits on the sheet, which is what the screen
            // orders by and what the SL column shows.
            'schedule_line' => $line,
            'schedule_buyer_label' => 'TEST BRAND- '.$code,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_the_colour_key_is_the_one_printed_on_the_sheet(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $body = $this->getJson('/api/v1/master-schedule/tabs', $this->as($token))
            ->assertOk()
            ->json('data');

        $meanings = collect($body['key'])->pluck('meaning', 'highlight');

        $this->assertSame('Follow up needed', $meanings['follow-up']);
        $this->assertSame('Pre-booking', $meanings['pre-booking']);
        $this->assertSame('New insert', $meanings['new-insert']);
        $this->assertSame('Amendment + comments', $meanings['amendment']);
        $this->assertSame('Cancelled', $meanings['cancelled']);
        $this->assertSame('Awareness', $meanings['awareness']);

        // The colours themselves, as Excel fills them.
        $fills = collect($body['key'])->pluck('fill_hex', 'highlight');
        $this->assertSame('#92D050', $fills['follow-up']);
        $this->assertSame('#FFFF00', $fills['new-insert']);
        $this->assertSame('#FF0000', $fills['cancelled']);
        $this->assertSame('#BDD7EE', $fills['amendment']);

        $this->assertStringContainsString('GREEN- FOLLOW UP NEEDED', $body['legend']);
    }

    public function test_the_columns_are_the_sheets_own_headings_in_its_own_order(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $columns = $this->getJson('/api/v1/master-schedule/tabs', $this->as($token))
            ->assertOk()
            ->json('data.columns');

        $heads = array_column($columns, 'head');

        // Abbreviated exactly as the client writes them. Spelling them out
        // would make this a different document from the one in their hands.
        $this->assertSame('SL', $heads[0]);
        $this->assertSame('BYR NAME', $heads[1]);
        $this->assertSame('STY/ART/ORD#', $heads[2]);
        $this->assertSame('GG', $heads[3]);
        $this->assertSame('ORDER QTY', $heads[4]);
        $this->assertSame('PRPSED INSP DT', $heads[5]);
        $this->assertContains('TTL MIN- ORD/STYLE', $heads);
    }

    public function test_a_month_comes_back_in_the_sheets_own_row_order(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        // Three rows, deliberately inserted out of the order the sheet has
        // them in, so that coming back in the sheet's order means something.
        $this->freshMonth('2034-08-01');

        $this->makeScheduleRow(line: 40);
        $this->makeScheduleRow(line: 9);
        $this->makeScheduleRow(line: 21);

        $key = '2034-08';

        $rows = $this->getJson("/api/v1/master-schedule/month/{$key}", $this->as($token))
            ->assertOk()
            ->json('data.rows');

        $this->assertNotEmpty($rows);

        // The serial column counts from one, and the rows follow the line they
        // occupied on the sheet rather than the order the database stored them.
        $this->assertSame(1, $rows[0]['sl']);

        // Only this test's own three rows: the month is shared with whatever
        // other tests have put on it, and their order is their business.
        $mine = array_values(array_filter(
            array_map(fn ($row) => (int) substr(strrchr($row['source_ref'] ?? ' row 0', ' '), 1), $rows),
            fn ($line) => in_array($line, [9, 21, 40], true)
        ));

        $this->assertSame([9, 21, 40], $mine, 'The sheet is out of order.');
    }

    public function test_a_cancelled_order_is_red_without_anybody_colouring_it(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow();

        DB::table('purchase_orders')->where('po_id', $poId)->update(['is_cancelled' => 1]);

        $row = collect($this->getJson('/api/v1/master-schedule/month/2034-08', $this->as($token))
            ->assertOk()->json('data.rows'))
            ->firstWhere('po_id', $poId);

        $this->assertSame('cancelled', $row['highlight']);
        $this->assertFalse($row['highlight_is_manual'], 'The system worked it out; nobody chose it.');
    }

    public function test_a_colour_somebody_chose_is_kept_until_they_clear_it(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow();
        $key = '2034-08';

        $row = fn () => collect($this->getJson("/api/v1/master-schedule/month/{$key}", $this->as($token))
            ->assertOk()->json('data.rows'))
            ->firstWhere('po_id', $poId);

        // A planner says it is an amendment, because they know why.
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}", ['schedule_highlight' => 'amendment'], $this->as($token))
            ->assertOk();

        $this->assertSame('amendment', $row()['highlight']);
        $this->assertTrue($row()['highlight_is_manual']);

        // Cancelled on another screen: red is the fact, whatever the row was.
        DB::table('purchase_orders')->where('po_id', $poId)->update(['is_cancelled' => 1]);
        $this->assertSame('cancelled', $row()['highlight']);

        // Brought back, the planner's mark is still there.
        DB::table('purchase_orders')->where('po_id', $poId)->update(['is_cancelled' => 0]);
        $this->assertSame('amendment', $row()['highlight']);

        $this->patchJson("/api/v1/master-schedule/rows/{$poId}", ['schedule_highlight' => null], $this->as($token))
            ->assertOk();

        $this->assertNull($row()['highlight']);
        $this->assertFalse($row()['highlight_is_manual']);
    }

    public function test_a_cell_changed_here_is_written_to_the_order_itself(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow();

        $this->patchJson(
            "/api/v1/master-schedule/rows/{$poId}",
            ['production_status_note' => 'RUNNING BW', 'lead_time_local_days' => 21],
            $this->as($token)
        )->assertOk();

        // Not to a copy of it kept for the schedule screen.
        $this->assertDatabaseHas('purchase_orders', [
            'po_id' => $poId,
            'production_status_note' => 'RUNNING BW',
            'lead_time_local_days' => 21,
        ]);
    }

    public function test_it_refuses_a_tab_that_is_not_a_month(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/master-schedule/month/september', $this->as($token))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'not_a_month');
    }

public function test_the_three_worked_sheets_come_back_as_grids(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        foreach (['comparison', 'booking-summary', 'capacity'] as $key) {
            $sheet = $this->getJson("/api/v1/master-schedule/sheet/{$key}", $this->as($token));

            // An installation that has not had the workbook read into it says
            // so plainly rather than drawing an empty grid.
            if ($sheet->status() === 404) {
                $this->assertSame('sheet_not_loaded', $sheet->json('error.code'));

                continue;
            }

            $body = $sheet->assertOk()->json('data');

            $this->assertGreaterThan(0, $body['rows']);
            $this->assertGreaterThan(0, $body['cols']);
            $this->assertNotEmpty($body['cells']);
            // Without the merges these sheets read as nonsense, so they travel
            // with the cells rather than being worked out on the screen.
            $this->assertIsArray($body['merges']);
        }
    }

    public function test_a_tab_nobody_has_is_not_found(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/master-schedule/sheet/whatever', $this->as($token))
            ->assertNotFound()
            ->assertJsonPath('error.code', 'no_such_sheet');
    }

    public function test_every_column_writes_to_whatever_actually_holds_it(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow();
        $styleId = DB::table('purchase_orders')->where('po_id', $poId)->value('style_id');
        // Style numbers are unique across the catalogue, so this cannot be a
        // literal any other run of this test might already be holding.
        $wanted = 'CHANGED-'.$this->unique();

        $this->patchJson("/api/v1/master-schedule/rows/{$poId}", [
            'buyer_name' => 'TEST BRAND- SOMEBODY',
            'gauge' => '12',
            'style_no' => $wanted,
            'yarn_composition' => '100% TEST WOOL',
            'style_details' => 'TEST CARDIGAN',
            'total_minutes' => 6000,
            'dsil_order' => 'DISL',
        ], $this->as($token))->assertOk();

        $order = DB::table('purchase_orders')->where('po_id', $poId)->first();

        // The merchandiser follows the name the sheet writes.
        $this->assertSame('SOMEBODY', $order->merchandiser_name);
        // The gauge is a record the order points at, not text it carries.
        $this->assertSame('12GG', DB::table('gauges')->where('gauge_id', $order->gauge_id)->value('gauge_code'));
        // The style's number is the style's.
        $this->assertSame($wanted, DB::table('styles')->where('style_id', $order->style_id)->value('style_no'));
        // The total is worked out, so the rate behind it is what moved.
        $this->assertEquals(2.0, (float) $order->costing_minutes, 'minutes a garment');
        $this->assertEquals(6000.0, (float) $order->total_minutes);
        // And the factory is the company.
        $this->assertSame(2, (int) $order->company_id);

        $this->assertSame($styleId, $order->style_id, 'The style was this order own, so it was renamed rather than swapped.');
    }

    public function test_a_style_two_orders_share_is_not_renamed_under_the_other_one(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $first = $this->makeScheduleRow(line: 11);
        $styleId = DB::table('purchase_orders')->where('po_id', $first)->value('style_id');

        // A second order on the same style.
        $second = $this->makeScheduleRow(line: 12);
        DB::table('purchase_orders')->where('po_id', $second)->update(['style_id' => $styleId]);

        $was = DB::table('styles')->where('style_id', $styleId)->value('style_no');

        $wanted = 'ONLY-FIRST-'.$this->unique();

        $this->patchJson("/api/v1/master-schedule/rows/{$first}",
            ['style_no' => $wanted], $this->as($token))->assertOk();

        // The shared record is untouched, and so is the other order.
        $this->assertSame($was, DB::table('styles')->where('style_id', $styleId)->value('style_no'));
        $this->assertSame($styleId, DB::table('purchase_orders')->where('po_id', $second)->value('style_id'));

        // The edited row got a style of its own carrying what was typed.
        $moved = DB::table('purchase_orders')->where('po_id', $first)->value('style_id');
        $this->assertNotSame($styleId, $moved);
        $this->assertSame($wanted, DB::table('styles')->where('style_id', $moved)->value('style_no'));
    }

    public function test_typing_into_the_serial_column_moves_the_row(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        // Its own month, and an empty one: moving a row renumbers every row on
        // the sheet, and doing that to a month another test is asserting about
        // would make this test the reason that one fails.
        $month = $this->freshMonth('2035-04-01');

        $this->makeScheduleRow($month, line: 1);
        $this->makeScheduleRow($month, line: 2);
        $moving = $this->makeScheduleRow($month, line: 3);

        $this->patchJson("/api/v1/master-schedule/rows/{$moving}", ['sl' => 1], $this->as($token))
            ->assertOk();

        $rows = $this->getJson('/api/v1/master-schedule/month/2035-04', $this->as($token))
            ->assertOk()->json('data.rows');

        $this->assertSame($moving, $rows[0]['po_id'], 'It was asked to go first.');
        $this->assertSame(1, $rows[0]['sl']);
        // And the rest keep a serial each, counting from one.
        $this->assertSame(range(1, count($rows)), array_column($rows, 'sl'));
    }

    public function test_a_gauge_that_does_not_exist_is_refused_with_the_ones_that_do(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow();

        $this->patchJson("/api/v1/master-schedule/rows/{$poId}", ['gauge' => '99'], $this->as($token))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'no_such_gauge');
    }

    public function test_the_total_minutes_cannot_be_set_on_a_row_with_no_quantity(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow();
        DB::table('purchase_orders')->where('po_id', $poId)->update(['order_qty' => 0]);

        // It is a generated column — quantity times minutes a garment — so with
        // no quantity there is nothing to divide by, and saying so is better
        // than saving nothing and looking as though it worked.
        $this->patchJson("/api/v1/master-schedule/rows/{$poId}", ['total_minutes' => 500], $this->as($token))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'no_quantity_to_divide');
    }

    public function test_a_row_can_be_put_on_a_sheet_and_typed_into(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $before = count($this->getJson('/api/v1/master-schedule/month/2034-08', $this->as($token))
            ->assertOk()->json('data.rows'));

        $row = $this->postJson('/api/v1/master-schedule/month/2034-08/rows', [], $this->as($token))
            ->assertOk()
            ->json('data.row');

        // It arrives as a real order, on the sheet's own month, with nothing
        // decided but the things a row cannot exist without.
        $this->assertDatabaseHas('purchase_orders', [
            'po_id' => $row['po_id'],
            'schedule_month' => '2034-08-01',
        ]);

        $after = $this->getJson('/api/v1/master-schedule/month/2034-08', $this->as($token))
            ->assertOk()->json('data.rows');

        $this->assertCount($before + 1, $after);

        // And typing into it works like any other row.
        $this->patchJson("/api/v1/master-schedule/rows/{$row['po_id']}",
            ['order_qty' => 750, 'pp_status' => 'OK'], $this->as($token))->assertOk();

        $this->assertDatabaseHas('purchase_orders', [
            'po_id' => $row['po_id'],
            'order_qty' => 750,
            'pp_status' => 'OK',
        ]);
    }

    public function test_naming_the_buyer_on_a_new_row_links_the_real_record(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $buyerId = $this->makeBuyer();
        $name = DB::table('buyers')->where('buyer_id', $buyerId)->value('buyer_name');

        $row = $this->postJson('/api/v1/master-schedule/month/2034-08/rows', [], $this->as($token))
            ->assertOk()->json('data.row');

        // A blank row starts on the buyer the schedule uses for a line nobody
        // has named. Typing a name is what makes it somebody's order.
        $this->patchJson("/api/v1/master-schedule/rows/{$row['po_id']}",
            ['buyer_name' => strtoupper($name).'- SOMEBODY'], $this->as($token))->assertOk();

        $order = DB::table('purchase_orders')->where('po_id', $row['po_id'])->first();

        $this->assertSame($buyerId, (int) $order->buyer_id);
        $this->assertSame('SOMEBODY', $order->merchandiser_name);
    }

    public function test_a_row_is_inserted_where_it_was_asked_for(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $month = $this->freshMonth('2035-06-01');
        $first = $this->makeScheduleRow($month, line: 1);
        $this->makeScheduleRow($month, line: 2);

        $row = $this->postJson('/api/v1/master-schedule/month/2035-06/rows',
            ['after_po_id' => $first], $this->as($token))->assertOk()->json('data.row');

        $rows = $this->getJson('/api/v1/master-schedule/month/2035-06', $this->as($token))
            ->assertOk()->json('data.rows');

        // Directly under the row it was inserted from, with the rest shuffled
        // down — which is what inserting a row does in a spreadsheet.
        $this->assertSame($first, $rows[0]['po_id']);
        $this->assertSame($row['po_id'], $rows[1]['po_id']);
    }

    public function test_a_row_can_be_taken_off_the_sheet(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow('2035-07-01');

        $this->deleteJson("/api/v1/master-schedule/rows/{$poId}", [], $this->as($token))->assertOk();

        // Archived rather than erased: an order that reached production has
        // records pointing at it, and the row is what they point at.
        $this->assertNotNull(DB::table('purchase_orders')->where('po_id', $poId)->value('deleted_at'));

        $rows = $this->getJson('/api/v1/master-schedule/month/2035-07', $this->as($token))
            ->assertOk()->json('data.rows');

        $this->assertNotContains($poId, array_column($rows, 'po_id'));
    }

    public function test_a_row_with_pieces_shipped_against_it_is_not_taken_off(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $poId = $this->makeScheduleRow('2035-08-01');
        DB::table('purchase_orders')->where('po_id', $poId)
            ->update(['confirmed_qty' => 3000, 'shipped_qty' => 1200]);

        $this->deleteJson("/api/v1/master-schedule/rows/{$poId}", [], $this->as($token))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'already_shipped');

        $this->assertNull(DB::table('purchase_orders')->where('po_id', $poId)->value('deleted_at'));
    }

    public function test_everyone_reads_the_schedule_and_only_the_gm_and_administrator_change_it(): void
    {
        // The GM keeps the workbook; the factory runs on what it says.
        $poId = $this->makeScheduleRow();

        foreach (['merch@linkin.ai', 'yarn@linkin.ai', 'qc@linkin.ai'] as $email) {
            ['token' => $token] = $this->signIn($email, companyId: 1);

            $this->getJson('/api/v1/master-schedule/tabs', $this->as($token))->assertOk();
            $this->assertRefused(
                $this->patchJson("/api/v1/master-schedule/rows/{$poId}", ['remarks' => 'NOT MINE TO CHANGE'], $this->as($token)),
                'read_only',
                "{$email} reads the schedule but does not keep it"
            );
        }

        foreach (['gm@linkin.ai', 'admin@linkin.ai'] as $email) {
            ['token' => $token] = $this->signIn($email, companyId: 1);

            $this->patchJson("/api/v1/master-schedule/rows/{$poId}", ['remarks' => 'KEPT BY '.$email], $this->as($token))
                ->assertOk();
        }

        $this->assertSame('KEPT BY admin@linkin.ai', DB::table('purchase_orders')->where('po_id', $poId)->value('remarks'));
    }
}
