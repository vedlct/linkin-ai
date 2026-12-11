<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The master schedule, kept as a spreadsheet.
 *
 * The screen is a real spreadsheet now and the server's part in it is small on
 * purpose: keep the workbook exactly as it was handed over, refuse a save that
 * would wipe out somebody else's, and write to the orders what the tied rows
 * say. These are about those three things — and about the one rule the sheet
 * carries that is not a cell at all, which is that a red row is a cancelled
 * order.
 */
class ScheduleWorkbookTest extends TestCase
{
    private function emptyShelf(): void
    {
        DB::table('schedule_workbooks')->delete();
    }

    private function makeScheduleRow(string $month = '2035-03-01', int $line = 5): int
    {
        $styleId = $this->makeStyle();
        $buyerId = DB::table('styles')->where('style_id', $styleId)->value('buyer_id');
        $code = $this->unique();

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'WBK-'.$code,
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id')
                ?? DB::table('po_statuses')->min('status_id'),
            'order_qty' => 3000,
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

    private function freshMonth(string $month): string
    {
        DB::table('purchase_orders')->where('schedule_month', $month)->delete();

        return $month;
    }

    /** Send a workbook the way the screen does: the document, gzipped, as the body. */
    private function sendWorkbook(string $token, string $json, int $startedFrom)
    {
        return $this->call(
            'PUT',
            '/api/v1/master-schedule/workbook',
            [], [], [],
            $this->transformHeadersToServerVars(array_merge($this->as($token), [
                'Accept' => 'application/json',
                'Content-Type' => 'application/octet-stream',
                'X-Workbook-Version' => (string) $startedFrom,
            ])),
            gzencode($json)
        );
    }

    public function test_a_workbook_comes_back_exactly_as_it_was_saved(): void
    {
        $this->emptyShelf();
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        // An empty object and an empty list are different things to a
        // spreadsheet, and PHP would make them the same if it ever unpacked
        // the document. So would re-encoding the é.
        $document = '{"snapshot":{"id":"master-schedule","sheetOrder":["s1"],"sheets":{"s1":{"name":"Café","cellData":{},"mergeData":[]}},"styles":{}},"sync":{"rows":{},"order":{}}}';

        $this->sendWorkbook($token, $document, 0)->assertOk()->assertJsonPath('data.version', 1);

        $body = $this->getJson('/api/v1/master-schedule/workbook', $this->as($token))->assertOk();

        $this->assertSame(1, $body->json('data.version'));
        $this->assertStringContainsString('"document":'.$document, $body->getContent());
    }

    public function test_a_save_from_a_stale_copy_is_refused_and_changes_nothing(): void
    {
        $this->emptyShelf();
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $first = '{"snapshot":{"sheetOrder":[],"sheets":{},"name":"first"},"sync":{}}';
        $late = '{"snapshot":{"sheetOrder":[],"sheets":{},"name":"late"},"sync":{}}';

        $this->sendWorkbook($token, $first, 0)->assertOk();
        $this->sendWorkbook($token, $first, 1)->assertOk()->assertJsonPath('data.version', 2);

        // Somebody who opened it at version 1 and is only now saving.
        $this->assertRefused($this->sendWorkbook($token, $late, 1), 'workbook_moved_on', 'their copy does not have the other save in it');

        $kept = $this->getJson('/api/v1/master-schedule/workbook', $this->as($token))->getContent();
        $this->assertStringContainsString('"name":"first"', $kept);
        $this->assertStringNotContainsString('"name":"late"', $kept);
    }

    public function test_something_that_is_not_a_workbook_is_not_kept(): void
    {
        $this->emptyShelf();
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->assertRefused($this->sendWorkbook($token, '{"hello":"world"}', 0), 'workbook_unreadable', 'it has no sheets in it');
        $this->assertRefused($this->sendWorkbook($token, '{"snapshot": {"sheetOrder": [', 0), 'workbook_unreadable', 'it is cut short');

        $this->assertSame(0, DB::table('schedule_workbooks')->count());
    }

    public function test_the_orders_come_with_it_month_by_month_in_sheet_order(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2035-04-01');

        $second = $this->makeScheduleRow($month, 9);
        $first = $this->makeScheduleRow($month, 4);

        $body = $this->getJson('/api/v1/master-schedule/workbook?rows_only=1', $this->as($token))->assertOk();

        $sheet = collect($body->json('data.months'))->firstWhere('key', '2035-04');

        $this->assertSame('APRIL 2035', $sheet['label']);
        $this->assertSame([$first, $second], array_column($sheet['rows'], 'po_id'));
        $this->assertNull($body->json('data.document'), 'rows_only leaves the workbook out');

        // Each column says how its heading starts, which is how the screen
        // finds it on a sheet whose columns somebody has moved.
        $columns = collect($body->json('data.columns'))->keyBy('key');
        $this->assertContains('PROPOSED INSP', $columns['inspection_date']['headed']);
        $this->assertSame(1000, $columns['remarks']['max']);
    }

    public function test_many_rows_are_written_at_once_and_each_is_judged_on_its_own(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2035-05-01');

        $good = $this->makeScheduleRow($month, 1);
        $badValue = $this->makeScheduleRow($month, 2);
        $badGauge = $this->makeScheduleRow($month, 3);

        $results = collect($this->patchJson('/api/v1/master-schedule/rows', ['rows' => [
            ['po_id' => $good, 'changes' => ['order_qty' => 4200, 'remarks' => 'PASTED IN']],
            ['po_id' => $badValue, 'changes' => ['order_qty' => 'plenty', 'remarks' => 'KEPT BACK']],
            ['po_id' => $badGauge, 'changes' => ['gauge' => '99']],
            ['po_id' => 999999999, 'changes' => ['remarks' => 'NOBODY']],
        ]], $this->as($token))->assertOk()->json('data.results'))->keyBy('po_id');

        $this->assertEquals(4200, $results[$good]['row']['order_qty']);
        $this->assertSame('PASTED IN', DB::table('purchase_orders')->where('po_id', $good)->value('remarks'));

        // The field that was wrong is named, so the rest can be sent again without it.
        $this->assertSame('invalid', $results[$badValue]['error']['code']);
        $this->assertSame(['order_qty'], $results[$badValue]['error']['fields']);
        $this->assertNull(DB::table('purchase_orders')->where('po_id', $badValue)->value('remarks'));

        $this->assertSame('no_such_gauge', $results[$badGauge]['error']['code']);
        $this->assertSame('not_found', $results[999999999]['error']['code']);
    }

    public function test_the_rows_take_the_order_the_sheet_has_them_in(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2035-06-01');

        $a = $this->makeScheduleRow($month, 1);
        $b = $this->makeScheduleRow($month, 2);
        $c = $this->makeScheduleRow($month, 3);
        $elsewhere = $this->makeScheduleRow($this->freshMonth('2035-07-01'), 1);

        // Sorted on the sheet: c, a — and b not mentioned. A row of another
        // month slipped into the list is not moved onto this one.
        $this->putJson('/api/v1/master-schedule/month/2035-06/order', ['po_ids' => [$c, $elsewhere, $a]], $this->as($token))
            ->assertOk()
            ->assertJsonPath('data.rows', 3);

        $lines = DB::table('purchase_orders')->whereIn('po_id', [$a, $b, $c, $elsewhere])->pluck('schedule_line', 'po_id');

        $this->assertSame([1, 2, 3], [(int) $lines[$c], (int) $lines[$a], (int) $lines[$b]]);
        $this->assertSame(1, (int) $lines[$elsewhere]);
    }

    public function test_painting_a_row_red_cancels_the_order_and_taking_the_red_off_brings_it_back(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $poId = $this->makeScheduleRow($this->freshMonth('2035-08-01'));

        $this->patchJson('/api/v1/master-schedule/rows', ['rows' => [
            ['po_id' => $poId, 'changes' => ['schedule_highlight' => 'cancelled']],
        ]], $this->as($token))->assertOk()->assertJsonPath('data.results.0.row.highlight', 'cancelled');

        $this->assertSame(1, (int) DB::table('purchase_orders')->where('po_id', $poId)->value('is_cancelled'));

        $this->patchJson('/api/v1/master-schedule/rows', ['rows' => [
            ['po_id' => $poId, 'changes' => ['schedule_highlight' => null]],
        ]], $this->as($token))->assertOk()->assertJsonPath('data.results.0.row.highlight', null);

        $this->assertSame(0, (int) DB::table('purchase_orders')->where('po_id', $poId)->value('is_cancelled'));
    }

    public function test_a_row_typed_onto_the_sheet_becomes_a_whole_order(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $this->freshMonth('2035-09-01');

        $poId = $this->postJson('/api/v1/master-schedule/month/2035-09/rows', ['position' => 1], $this->as($token))
            ->assertOk()->json('data.row.po_id');

        $styleNo = 'TYPED-'.$this->unique();

        $row = $this->patchJson('/api/v1/master-schedule/rows', ['rows' => [
            ['po_id' => $poId, 'changes' => [
                'buyer_name' => 'A BUYER NOBODY HAS HEARD OF- SOMEONE',
                'style_no' => $styleNo,
                'order_qty' => 1500,
                'costing_minutes' => 60,
            ]],
        ]], $this->as($token))->assertOk()->json('data.results.0.row');

        // A new row had no style to rename; typing a number gives it one.
        $this->assertSame($styleNo, $row['style_no']);
        $this->assertEquals(90000, $row['total_minutes']);
        $this->assertSame('A BUYER NOBODY HAS HEARD OF- SOMEONE', $row['buyer_name']);
        $this->assertSame(1, DB::table('styles')->where('style_no', $styleNo)->count());
    }

    public function test_a_row_cut_from_one_month_and_put_on_another_moves_month(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $poId = $this->makeScheduleRow($this->freshMonth('2035-10-01'));
        $this->freshMonth('2035-11-01');

        $this->patchJson('/api/v1/master-schedule/rows', ['rows' => [
            ['po_id' => $poId, 'changes' => ['schedule_month' => '2035-11-01']],
        ]], $this->as($token))->assertOk();

        $months = collect($this->getJson('/api/v1/master-schedule/workbook?rows_only=1', $this->as($token))->json('data.months'))->keyBy('key');

        $this->assertContains($poId, array_column($months['2035-11']['rows'], 'po_id'));
        $this->assertArrayNotHasKey('2035-10', $months->all());
    }

    public function test_loading_a_workbook_ties_each_row_to_the_order_that_came_from_it(): void
    {
        $this->emptyShelf();
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2035-12-01');
        $poId = $this->makeScheduleRow($month, 7);

        $path = tempnam(sys_get_temp_dir(), 'wbk');
        file_put_contents($path, json_encode([
            'id' => 'master-schedule',
            'sheetOrder' => ['s1', 's2'],
            'styles' => new \stdClass,
            'sheets' => [
                's1' => ['id' => 's1', 'name' => 'DECEMBER 2035', 'mergeData' => [], 'cellData' => [
                    '6' => ['0' => ['v' => 1], '1' => ['v' => 'TEST BRAND'], '4' => ['v' => 3000]],
                ]],
                's2' => ['id' => 's2', 'name' => 'CAPACITY', 'mergeData' => [], 'cellData' => new \stdClass],
            ],
        ]));

        $this->artisan('erp:load-schedule-workbook', ['path' => $path])->assertSuccessful();
        unlink($path);

        $kept = $this->getJson('/api/v1/master-schedule/workbook', $this->as($token))->assertOk();
        $cells = $kept->json('data.document.snapshot.sheets.s1.cellData');

        // Row 7 of the sheet is row 6 counting from nought, and the mark is on
        // its first three cells — including the one that was empty.
        $this->assertSame($poId, $cells['6']['0']['custom']['po']);
        $this->assertSame($poId, $cells['6']['2']['custom']['po']);
        $this->assertSame(3000, $cells['6']['4']['v']);
        $this->assertArrayNotHasKey('custom', $cells['6']['4']);

        // What was empty is still an empty object, and what was a list still a list.
        $this->assertStringContainsString('"styles":{}', $kept->getContent());
        $this->assertStringContainsString('"mergeData":[]', $kept->getContent());
        $this->assertStringContainsString('"sync":{"rows":{},"order":{},"seen":{}}', $kept->getContent());
    }

    public function test_a_row_whose_order_has_been_withdrawn_is_handed_over_to_be_taken_off(): void
    {
        $this->emptyShelf();
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $month = $this->freshMonth('2036-01-01');
        $poId = $this->makeScheduleRow($month, 9);

        DB::table('purchase_orders')->where('po_id', $poId)->update(['deleted_at' => now()]);

        $path = tempnam(sys_get_temp_dir(), 'wbk');
        file_put_contents($path, json_encode([
            'sheetOrder' => ['s1'],
            'styles' => new \stdClass,
            'sheets' => ['s1' => ['id' => 's1', 'name' => 'JANUARY 2036', 'cellData' => ['8' => ['1' => ['v' => 'TEST BRAND']]]]],
        ]));

        $this->artisan('erp:load-schedule-workbook', ['path' => $path])->assertSuccessful();
        unlink($path);

        $kept = $this->getJson('/api/v1/master-schedule/workbook', $this->as($token))->assertOk();

        // The row is marked as that order's, and the order is noted as one the
        // sheet knew — which is what tells the screen the row is to come off,
        // rather than a row that was never an order.
        $this->assertSame($poId, $kept->json('data.document.snapshot.sheets.s1.cellData.8.1.custom.po'));
        $this->assertSame('2036-01', $kept->json("data.document.sync.rows.{$poId}.m"));

        $months = collect($kept->json('data.months'))->keyBy('key');
        $this->assertArrayNotHasKey('2036-01', $months->all(), 'A withdrawn order is not among the live rows.');
    }

    public function test_a_picture_is_kept_once_and_only_under_its_own_fingerprint(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC');
        $hash = hash('sha256', $png);
        DB::table('schedule_workbook_assets')->where('asset_hash', $hash)->delete();

        $send = fn (string $as, string $bytes, string $type = 'image/png') => $this->call(
            'PUT', "/api/v1/master-schedule/pictures/{$as}", [], [], [],
            $this->transformHeadersToServerVars(array_merge($this->as($token), ['Accept' => 'application/json', 'Content-Type' => $type])),
            $bytes
        );

        // Filed under somebody else's fingerprint, or not a picture at all.
        $this->assertRefused($send(str_repeat('a', 64), $png), 'picture_damaged', 'the contents are not what the name says');
        $this->assertRefused($send($hash, $png, 'text/html'), 'not_a_picture', 'a page is not a picture');

        $send($hash, $png)->assertOk()->assertJsonPath('data.hash', $hash);
        $send($hash, $png)->assertOk();

        $this->assertSame(1, DB::table('schedule_workbook_assets')->where('asset_hash', $hash)->count());

        $back = $this->get("/api/v1/master-schedule/pictures/{$hash}", $this->as($token))->assertOk();

        $this->assertSame($png, $back->getContent());
        $this->assertSame('image/png', $back->headers->get('Content-Type'));
        $this->assertStringContainsString('immutable', (string) $back->headers->get('Cache-Control'));

        $this->get('/api/v1/master-schedule/pictures/'.str_repeat('b', 64), $this->as($token))->assertNotFound();
    }

    public function test_loading_a_workbook_takes_its_pictures_out_and_leaves_their_fingerprints(): void
    {
        $this->emptyShelf();
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $png = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
        $hash = hash('sha256', base64_decode($png));

        $path = tempnam(sys_get_temp_dir(), 'wbk');
        file_put_contents($path, json_encode([
            'sheetOrder' => ['s1'],
            'sheets' => ['s1' => ['id' => 's1', 'name' => 'CAPACITY', 'cellData' => new \stdClass]],
            'resources' => [[
                'name' => 'SHEET_DRAWING_PLUGIN',
                'data' => json_encode(['s1' => ['data' => ['p1' => ['drawingId' => 'p1', 'source' => 'data:image/png;base64,'.$png]], 'order' => ['p1']]]),
            ]],
        ]));

        $this->artisan('erp:load-schedule-workbook', ['path' => $path])->assertSuccessful();
        unlink($path);

        $kept = $this->getJson('/api/v1/master-schedule/workbook', $this->as($token))->assertOk();
        $drawings = json_decode($kept->json('data.document.snapshot.resources.0.data'), true);

        $this->assertSame('asset:'.$hash, $drawings['s1']['data']['p1']['source']);
        $this->assertSame(1, DB::table('schedule_workbook_assets')->where('asset_hash', $hash)->count());
    }

    public function test_print_settings_are_brought_onto_a_schedule_in_use_without_touching_its_cells(): void
    {
        $this->emptyShelf();
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        // A schedule somebody has been working in: a typed cell, a tie to an
        // order, an empty object that must stay one, and a note still wearing
        // Excel's notice.
        $inUse = json_encode([
            'snapshot' => [
                'sheetOrder' => ['s1'],
                'styles' => new \stdClass,
                'sheets' => ['s1' => ['id' => 's1', 'name' => 'JUNE 2036', 'mergeData' => [],
                    'freeze' => ['xSplit' => 1, 'ySplit' => 180, 'startRow' => 180, 'startColumn' => 1], 'cellData' => [
                    '4' => ['1' => ['v' => 'TYPED SINCE', 'custom' => ['po' => 77]]],
                ]]],
                'resources' => [['name' => 'SHEET_NOTE_PLUGIN', 'data' => json_encode(['s1' => ['4' => ['1' => [
                    'row' => 4,
                    'col' => 1,
                    'note' => "[Threaded comment]\n\nYour version of Excel allows you to read this.\n\nComment:\n    MOVED FROM OCT",
                ]]]])]],
            ],
            'sync' => ['rows' => ['77' => ['m' => '2036-06', 'db' => new \stdClass, 'sh' => new \stdClass]], 'order' => new \stdClass, 'seen' => new \stdClass],
        ]);

        $this->sendWorkbook($token, $inUse, 0)->assertOk();

        $path = tempnam(sys_get_temp_dir(), 'wbk');
        file_put_contents($path, json_encode(['sheetOrder' => ['x'], 'sheets' => ['x' => [
            'name' => 'JUNE 2036',
            'cellData' => ['4' => ['1' => ['v' => 'WHAT THE FILE SAID']]],
            'freeze' => ['xSplit' => 1, 'ySplit' => 3, 'startRow' => 3, 'startColumn' => 1],
            'custom' => ['print' => ['orientation' => 'landscape', 'fitToPage' => true, 'printArea' => 'A1:Z205']],
        ]]]));

        $this->artisan('erp:refresh-schedule-workbook-settings', ['path' => $path])->assertSuccessful();
        unlink($path);

        $kept = $this->getJson('/api/v1/master-schedule/workbook', $this->as($token))->assertOk();
        $sheet = $kept->json('data.document.snapshot.sheets.s1');

        $this->assertSame('landscape', $sheet['custom']['print']['orientation']);
        $this->assertSame('A1:Z205', $sheet['custom']['print']['printArea']);

        // Three rows frozen, as Excel has it — not the 180 the sheet was scrolled to.
        $this->assertSame(3, $sheet['freeze']['ySplit']);
        $this->assertSame(3, $sheet['freeze']['startRow']);

        // The cell, its tie and what the row last agreed with its order are untouched.
        $this->assertSame('TYPED SINCE', $sheet['cellData']['4']['1']['v']);
        $this->assertSame(77, $sheet['cellData']['4']['1']['custom']['po']);
        $this->assertSame('2036-06', $kept->json('data.document.sync.rows.77.m'));
        $this->assertStringContainsString('"styles":{}', $kept->getContent());
        $this->assertStringContainsString('"mergeData":[]', $kept->getContent());

        $notes = json_decode($kept->json('data.document.snapshot.resources.0.data'), true);
        $this->assertSame('MOVED FROM OCT', $notes['s1']['4']['1']['note']);
        $this->assertSame(2, $kept->json('data.version'));
    }

    public function test_everyone_reads_the_workbook_and_only_its_keepers_save_it(): void
    {
        ['token' => $token] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/master-schedule/workbook', $this->as($token))->assertOk();
        $this->sendWorkbook($token, '{"snapshot":{"sheetOrder":[],"sheets":{}},"sync":{}}', 0)->assertForbidden();
        $this->patchJson('/api/v1/master-schedule/rows', ['rows' => [['po_id' => 1, 'changes' => ['remarks' => 'x']]]], $this->as($token))
            ->assertForbidden();
    }
}
