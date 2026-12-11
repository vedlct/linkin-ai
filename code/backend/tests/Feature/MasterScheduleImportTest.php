<?php

namespace Tests\Feature;

use App\Services\MasterSchedule\MasterScheduleImporter;
use App\Support\ActingContext;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Tests\Fixtures\MasterScheduleWorkbook;
use Tests\TestCase;

/**
 * The client's master schedule, brought into the system.
 *
 * The planners run both factories from one workbook, and every figure the GM
 * dashboard shows is worked out from what this import writes. So these tests
 * hold it to the workbook: each row lands as the order or pre-booking it is,
 * a red row as cancelled, the capacity sheet as machines and machine minutes,
 * and the totals as the workbook's own summary states them — except where a
 * cell in the workbook is itself wrong, which the import says out loud.
 */
class MasterScheduleImportTest extends TestCase
{
    private string $suffix;

    private string $path;

    protected function setUp(): void
    {
        parent::setUp();

        $this->suffix = $this->unique();
        $this->path = MasterScheduleWorkbook::sample(sys_get_temp_dir()."/master-schedule-{$this->suffix}.xlsx", $this->suffix);
    }

    protected function tearDown(): void
    {
        @unlink($this->path);
        @unlink($this->path.'.edited.xlsx');

        parent::tearDown();
    }

    /** @return array<string, mixed> */
    private function import(bool $dryRun = false, ?string $path = null): array
    {
        ActingContext::runAsConsole();

        return app(MasterScheduleImporter::class)->import($path ?? $this->path, $dryRun);
    }

    private function order(string $n): ?object
    {
        return DB::table('purchase_orders as po')
            ->join('po_statuses as ps', 'ps.status_id', '=', 'po.status_id')
            ->join('buyers as b', 'b.buyer_id', '=', 'po.buyer_id')
            ->leftJoin('buyer_brands as br', 'br.brand_id', '=', 'po.brand_id')
            ->leftJoin('gauges as g', 'g.gauge_id', '=', 'po.gauge_id')
            ->where('po.po_number', "ST-{$this->suffix}-{$n}")
            ->first(['po.*', 'ps.status_code', 'b.buyer_code', 'br.brand_name', 'g.gauge_code']);
    }

    public function test_a_dry_run_reports_everything_and_saves_nothing(): void
    {
        $report = $this->import(dryRun: true);

        $this->assertTrue($report['dry_run']);
        $this->assertSame(4, $report['counts']['orders_created']);
        $this->assertSame(1, $report['counts']['pre_bookings_created']);
        $this->assertNull($this->order('1'), 'A dry run must leave nothing behind.');
        $this->assertFalse(DB::table('master_schedule_imports')->where('import_id', $report['import_id'])->exists());
    }

    public function test_each_row_becomes_an_order_or_a_pre_booking(): void
    {
        $report = $this->import();

        $this->assertSame(4, $report['counts']['orders_created']);
        $this->assertSame(1, $report['counts']['orders_cancelled']);
        $this->assertSame(1, $report['counts']['pre_bookings_created']);

        $closed = $this->order('1');
        $this->assertSame(1, (int) $closed->company_id);
        $this->assertSame('COMPLETED', $closed->status_code);
        $this->assertSame('BST-JJ', $closed->buyer_code);
        $this->assertSame('JJXX', $closed->brand_name);
        $this->assertSame('Atiq', $closed->merchandiser_name);
        $this->assertEquals(60, $closed->costing_minutes);
        $this->assertEquals(60000, $closed->total_minutes);
        $this->assertSame('2031-03-01', $closed->schedule_month);
        $this->assertSame('2031-03-20', $closed->inspection_date);
        $this->assertSame(1, (int) $closed->yarn_in_house);

        // Marked DSIL, and running at Dynamic.
        $dynamic = $this->order('2');
        $this->assertSame(2, (int) $dynamic->company_id);
        $this->assertSame('KNITTING_IN_PROGRESS', $dynamic->status_code);
        $this->assertSame('MGF-VS', $dynamic->buyer_code);
        $this->assertSame('Pink', $dynamic->brand_name);
        $this->assertSame(0, (int) $dynamic->yarn_in_house);
        $this->assertSame('2031-04-15', $dynamic->yarn_eta, '"ORDERED ETA 15TH APR" on the March sheet is April 2031.');

        $cancelled = $this->order('3');
        $this->assertSame(1, (int) $cancelled->is_cancelled);
        $this->assertNotNull($cancelled->cancelled_at);

        $this->assertSame('MULTI', $this->order('4')->gauge_code);

        $booking = DB::table('pre_bookings as pb')
            ->join('buyers as b', 'b.buyer_id', '=', 'pb.buyer_id')
            ->where('pb.merchandiser_note', "PB-{$this->suffix}")
            ->first(['pb.*', 'b.buyer_code']);
        $this->assertNotNull($booking, 'The grey row is a pre-booking.');
        $this->assertSame('BST-JJ', $booking->buyer_code);
        $this->assertSame('Pending', $booking->status);
        $this->assertEquals(110000, $booking->total_minutes);

        $this->assertNull(
            DB::table('purchase_orders')->where('po_number', "ST-{$this->suffix}-BELOW")->first(),
            'Rows below the 1ST SLOT heading are the sheet\'s capacity tables, not orders.'
        );
    }

    public function test_totals_are_checked_against_the_summary_sheet(): void
    {
        $report = $this->import(dryRun: true);
        $march = collect($report['reconciliation'])->firstWhere('month', '2031-03-01');

        $this->assertEquals(3800, $march['qty']);
        $this->assertEquals(0, $march['qty_gap']);

        // The workbook adds up its TTL MIN cells, one of which is wrong: the
        // import books 300 × 45 and says where the difference comes from.
        $this->assertEquals(203500, $march['minutes']);
        $this->assertEquals(-86499, $march['minutes_gap']);
        $this->assertSame(1, $report['counts']['rows_minutes_disagree']);
        $this->assertNotEmpty(array_filter($report['warnings'], fn ($w) => str_contains($w, 'TTL MIN says 99,999')));

        $capacity = collect($report['capacity'])->keyBy('group');
        $this->assertSame(171600, $capacity['12GG']['monthly_minutes']);
        $this->assertEquals(0, $capacity['12GG']['gap']);
        $this->assertSame(68640, $capacity['MULTI']['monthly_minutes']);
    }

    public function test_machines_capacity_and_shipped_value_come_from_their_sheets(): void
    {
        $this->import();

        $bestWool = DB::table('machines')->where('machine_code', 'like', 'BW-12G-%')->where('is_active', 1)->orderBy('machine_code')->get();
        $this->assertCount(3, $bestWool);
        $this->assertSame('Sample', $bestWool[0]->purpose);
        $this->assertSame('Production', $bestWool[1]->purpose);
        $this->assertSame('Shima Seiki', $bestWool[0]->brand);

        $surabari = DB::table('production_units')->where('unit_code', 'SRB')->value('unit_id');
        $row = DB::table('machine_capacities as mc')
            ->join('gauges as g', 'g.gauge_id', '=', 'mc.gauge_id')
            ->where('mc.unit_id', $surabari)
            ->where('g.gauge_code', '12GG')
            ->where('mc.capacity_month', '2031-03-01')
            ->first(['mc.*']);
        $this->assertSame(1, (int) $row->machine_count);
        $this->assertSame(34320, (int) $row->available_minutes, '1 machine × 26 days × 2 shifts × 660 minutes.');

        $shipped = DB::table('export_month_summaries')->where('summary_month', '2031-01-01')->get()->keyBy(fn ($r) => (string) $r->company_id);
        $this->assertEquals(700.5, $shipped['']->shipped_value);
        $this->assertEquals(420.25, $shipped['1']->shipped_value);
        $this->assertEquals(280.25, $shipped['2']->shipped_value);
        $this->assertFalse(DB::table('export_month_summaries')->where('summary_month', '2031-02-01')->exists(), 'A month shipped as zero is not a month shipped.');
    }

    public function test_importing_again_updates_instead_of_adding(): void
    {
        $this->import();
        $again = $this->import();

        $this->assertSame(0, $again['counts']['orders_created']);
        $this->assertSame(4, $again['counts']['orders_updated']);
        $this->assertSame(0, $again['counts']['pre_bookings_created']);
        $this->assertSame(4, DB::table('purchase_orders')->where('po_number', 'like', "ST-{$this->suffix}-%")->count());
    }

    public function test_an_order_that_left_the_schedule_is_set_aside_not_destroyed(): void
    {
        $this->import();

        $edited = MasterScheduleWorkbook::sample($this->path.'.edited.xlsx', $this->suffix, withoutDynamicOrder: true);
        $report = $this->import(path: $edited);

        $this->assertGreaterThanOrEqual(1, $report['counts']['orders_set_aside']);
        $this->assertNotNull($this->order('2')->deleted_at);
        $this->assertNull($this->order('1')->deleted_at);
    }

    public function test_the_schedule_never_moves_an_order_backwards(): void
    {
        $this->import();

        $readyToShip = DB::table('po_statuses')->where('status_code', 'READY_TO_SHIP')->value('status_id');
        DB::table('purchase_orders')->where('po_id', $this->order('2')->po_id)->update(['status_id' => $readyToShip]);

        $this->import();

        $this->assertSame('READY_TO_SHIP', $this->order('2')->status_code, 'The sheet still says RUNNING; the order has moved on since.');
    }

    public function test_a_cancelled_order_cannot_move_through_the_workflow(): void
    {
        $this->import();

        $this->expectException(QueryException::class);
        $this->expectExceptionMessage('A cancelled order cannot move through the workflow');

        DB::table('purchase_orders')->where('po_id', $this->order('3')->po_id)->update([
            'status_id' => DB::table('po_statuses')->where('status_code', 'SENT_TO_DESIGN')->value('status_id'),
        ]);
    }

    public function test_the_command_reports_a_dry_run(): void
    {
        $exit = Artisan::call('erp:import-master-schedule', ['path' => $this->path, '--dry-run' => true]);

        $this->assertSame(0, $exit);
        $this->assertStringContainsString('Dry run: nothing was saved.', Artisan::output());
        $this->assertNull($this->order('1'));
    }

    public function test_a_file_that_is_not_a_workbook_is_refused_plainly(): void
    {
        $text = sys_get_temp_dir()."/not-a-workbook-{$this->suffix}.xlsx";
        file_put_contents($text, 'plain text');

        try {
            $exit = Artisan::call('erp:import-master-schedule', ['path' => $text]);
        } finally {
            @unlink($text);
        }

        $this->assertSame(1, $exit);
        $this->assertStringContainsString('could not be opened', Artisan::output());
    }

    public function test_importing_one_month_leaves_every_other_month_alone(): void
    {
        // An order another month's sheet brought in. A whole-book import that
        // did not find it would set it aside as gone from the schedule; a
        // one-month import has no business deciding anything about it.
        $elsewhere = DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => "OTHER-{$this->suffix}",
            'buyer_id' => DB::table('buyers')->value('buyer_id'),
            'status_id' => DB::table('po_statuses')->min('status_id'),
            'order_type' => 'BULK',
            'order_qty' => 100,
            'order_date' => '2031-04-01',
            'schedule_month' => '2031-04-01',
            'schedule_key' => sha1("other-{$this->suffix}"),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $machines = DB::table('machines')->count();

        ActingContext::runAsConsole();
        $report = app(MasterScheduleImporter::class)->import($this->path, false, null, null, ['2031-03']);

        $this->assertSame(['MARCH 2031'], array_map('strtoupper', $report['months']));
        $this->assertGreaterThan(0, $report['counts']['orders_created'] + $report['counts']['orders_updated']);
        $this->assertSame(0, $report['counts']['orders_set_aside']);
        $this->assertNull(DB::table('purchase_orders')->where('po_id', $elsewhere)->value('deleted_at'),
            'A one-month import set aside an order from another month.');
        $this->assertSame($machines, DB::table('machines')->count(), 'A one-month import touched the machines.');
        $this->assertNotNull($this->order('1'), 'March itself did not come in.');
    }

    public function test_asking_for_a_month_the_workbook_does_not_have_is_refused(): void
    {
        ActingContext::runAsConsole();

        $this->expectException(\App\Exceptions\DomainRuleException::class);

        app(MasterScheduleImporter::class)->import($this->path, false, null, null, ['2030-12']);
    }

    public function test_a_style_both_factories_order_becomes_a_shared_one(): void
    {
        // Best Wool ordered it first, so the style is Best Wool's.
        $styleId = DB::table('styles')->insertGetId([
            'company_id' => 1,
            'style_no' => "ST-{$this->suffix}-2",
            'style_name' => 'Cardigan',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // The workbook's row for it is Dynamic's. A style assigned to one
        // company cannot be seen by the other, and the order would show a blank
        // where its style should be.
        $report = $this->import();

        $this->assertSame(1, $report['counts']['styles_shared']);
        $this->assertNull(DB::table('styles')->where('style_id', $styleId)->value('company_id'));
        $this->assertSame(
            0,
            DB::table('purchase_orders as po')->join('styles as s', 's.style_id', '=', 'po.style_id')
                ->whereNull('po.deleted_at')
                ->whereNotNull('s.company_id')
                ->whereColumn('s.company_id', '<>', 'po.company_id')
                ->count(),
        );
    }

    public function test_the_month_sheet_columns_beside_the_order_are_kept(): void
    {
        $this->import();

        $order = $this->order('1');

        $this->assertSame('IN-HOUSE', $order->trims_eta);
        $this->assertSame('ZIPPER IN-HOUSE', $order->attachment_note);
        $this->assertSame('NYL-SPAN ORDERED', $order->elastic_note);
        $this->assertSame('GRS', $order->certificate);
        $this->assertSame('2031-02-04', $order->projected_import_start);
        $this->assertNull($order->projected_local_start);
        $this->assertSame(103, (int) $order->lead_time_import_days);
        $this->assertNull($order->lead_time_local_days);
        $this->assertSame('FEB', $order->yarn_import_month);
    }

    public function test_the_yarn_sheets_land_against_the_orders_they_are_about(): void
    {
        $report = $this->import();

        $this->assertSame(2, $report['counts']['yarn_plan_rows']);
        $this->assertSame(2, $report['counts']['yarn_plan_orders_matched']);

        $rows = DB::table('schedule_yarn_plans')->orderBy('source_row')->get();

        $this->assertSame('YARN INHOUSE MARCH', $rows[0]->section_label);
        $this->assertSame($this->order('1')->po_id, $rows[0]->po_id);
        $this->assertSame('2031-02-10', $rows[0]->local_eta);
        $this->assertNull($rows[0]->local_eta_note);

        // Where the planner writes words instead of a date, both the column and
        // the words are kept, so nothing the sheet says is lost.
        $this->assertNull($rows[1]->import_eta);
        $this->assertSame('ORDERED ETA 25TH APR', $rows[1]->import_eta_note);
        $this->assertSame('DD 9TH MAY BUT INSERTED IN FEB', $rows[1]->inspection_note);
        $this->assertSame($this->order('4')->po_id, $rows[1]->po_id);

        $advance = DB::table('schedule_advance_qty')->where('band_label', 'MULTI 3, 5 & 7')->where('column_label', 'MAR')->first();

        $this->assertSame('300.00', $advance->qty);
        $this->assertStringStartsWith('ADVANCE GARMENT QTY', $advance->block_label);
    }

    public function test_the_booking_comparison_adds_up_to_what_the_sheet_says(): void
    {
        $report = $this->import();

        $this->assertSame(4, $report['counts']['comparison_rows']);
        $this->assertSame(
            [],
            array_values(array_filter($report['warnings'], fn ($w) => str_starts_with($w, 'COMPARISON:'))),
            'The comparison sheet must add up to its own stated totals.',
        );

        $confirmed = DB::table('schedule_booking_comparison')
            ->where('measure', 'confirmed')->where('is_rollup', 0)->sum('qty');

        $this->assertSame(1300.0, (float) $confirmed);

        $row = DB::table('schedule_booking_comparison')->where('buyer_label', 'J&J')->where('measure', 'pre_booked')->first();

        $this->assertSame('3/5/7 GG', $row->gauge_band);
        $this->assertSame('2031-03-01', $row->summary_month);
        $this->assertSame('2000.00', $row->qty);
    }

    public function test_the_planning_sheets_and_shipment_tables_are_imported(): void
    {
        $report = $this->import();

        $this->assertSame(
            ['capacity minutes' => 6, 'advance production minutes' => 1, 'new qty can take' => 1],
            DB::table('schedule_capacity_plan')->get()->groupBy('measure')->map->count()->all(),
        );
        $this->assertSame(
            'QTY CALCULATED BASED ON ADVANCE PRODUCTION POSSIBLE',
            DB::table('schedule_planning_notes')->value('label'),
        );

        $history = DB::table('schedule_production_history')->first();

        $this->assertSame("December'30", $history->month_label);
        $this->assertSame('100.00', $history->knitting_qty);
        $this->assertSame('80.00', $history->packing_qty);

        $factory = DB::table('export_factory_months')->where('factory_label', 'BEST WOOL-1')->first();

        $this->assertSame('61.00', $factory->shipped_qty);
        $this->assertNotNull($factory->unit_id);

        $buyer = DB::table('export_buyer_months')->where('buyer_label', 'BESTSELLER')->orderBy('summary_month')->first();

        $this->assertSame('102.00', $buyer->shipped_qty);
        $this->assertNotNull($buyer->buyer_id, 'A buyer the schedule already knows is matched to its record.');

        $this->assertSame(4, $report['counts']['month_slot_rows']);
        $this->assertSame(10, $report['counts']['month_gauge_stat_rows']);

        $slot = DB::table('schedule_month_slots')->where('slot_no', 1)->where('gauge_label', '12')->first();

        $this->assertSame('171600.00', $slot->capacity_minutes);
        $this->assertSame('110000.00', $slot->booked_minutes);
        $this->assertSame('2000.00', $slot->booked_qty);
        $this->assertSame('1ST SLOT- TILL 10TH OCT CAPACITY 30%', $slot->slot_label);

        $this->assertSame(
            '171600.00',
            DB::table('schedule_month_gauge_stats')->where('gauge_label', '12')->where('measure', 'capacity minutes')->value('value'),
        );
    }

    public function test_running_it_again_writes_each_table_whole_rather_than_twice(): void
    {
        $this->import();
        $report = $this->import();

        $this->assertSame(2, $report['counts']['yarn_plan_rows']);
        $this->assertSame(2, DB::table('schedule_yarn_plans')->count());
        $this->assertSame(4, DB::table('schedule_booking_comparison')->count());
        $this->assertSame(4, DB::table('schedule_month_slots')->count());
        $this->assertSame(1, DB::table('schedule_production_history')->count());
    }
}
