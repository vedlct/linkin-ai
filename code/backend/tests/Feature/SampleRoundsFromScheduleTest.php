<?php

namespace Tests\Feature;

use App\Services\MasterSchedule\MasterScheduleImporter;
use App\Support\ActingContext;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Tests\Fixtures\MasterScheduleWorkbook;
use Tests\TestCase;

/**
 * Sample rounds opened against orders the schedule brought in.
 *
 * The master schedule records the order and says nothing about the sampling, so
 * the sample screens open empty on a system that has a year of business in it.
 * This command puts the factory's own orders on the sample board — the buyer,
 * the style, the merchandiser and the date all off the order — and can take
 * back exactly what it opened.
 */
class SampleRoundsFromScheduleTest extends TestCase
{
    private string $suffix;

    private string $path;

    protected function setUp(): void
    {
        parent::setUp();

        $this->suffix = $this->unique();
        $this->path = MasterScheduleWorkbook::sample(sys_get_temp_dir()."/sample-rounds-{$this->suffix}.xlsx", $this->suffix);

        ActingContext::runAsConsole();
        app(MasterScheduleImporter::class)->import($this->path);
        ActingContext::reset();
    }

    protected function tearDown(): void
    {
        @unlink($this->path);

        parent::tearDown();
    }

    /** @return \Illuminate\Support\Collection<int, object> */
    private function rounds()
    {
        return DB::table('sample_rounds as sr')
            ->join('styles as s', 's.style_id', '=', 'sr.style_id')
            ->where('s.style_no', 'like', "ST-{$this->suffix}-%")
            ->orderBy('sr.sample_round_id')
            ->get(['sr.*', 's.style_no']);
    }

    public function test_it_opens_a_round_for_an_order_and_takes_what_the_order_says(): void
    {
        Artisan::call('erp:open-sample-rounds', ['--count' => 2]);

        $rounds = $this->rounds();

        $this->assertCount(2, $rounds);

        $first = $rounds->firstWhere('style_no', "ST-{$this->suffix}-1");

        $this->assertNotNull($first, 'The order with the nearest inspection is sampled first.');
        $this->assertSame('Raised from the master schedule.', $first->remarks);
        // The sample is wanted three weeks before the order is inspected: the
        // workbook's proposed inspection is 20 March 2031.
        $this->assertSame('2031-02-27', $first->required_by_date);
        $this->assertEquals(1, $first->round_number);
    }

    public function test_the_board_shows_every_state_a_sample_passes_through(): void
    {
        Artisan::call('erp:open-sample-rounds', ['--count' => 3]);

        $rounds = $this->rounds();

        // Three orders, three points in the cycle: raised, gone to the person
        // making it, and back from them. A board where every row says the same
        // thing teaches nobody how the work moves.
        $this->assertSame(['Merchandiser', 'Designer', 'Merchandiser'], $rounds->pluck('custody')->all());
        $this->assertSame(['Planned', 'In Development', 'In Development'], $rounds->pluck('status')->all());
    }

    public function test_it_leaves_an_order_that_is_already_sampled_alone(): void
    {
        Artisan::call('erp:open-sample-rounds', ['--count' => 2]);
        Artisan::call('erp:open-sample-rounds', ['--count' => 2]);

        // The second run moves on to the orders that still have no sample; a
        // style already being sampled is not sampled again.
        $rounds = $this->rounds();

        $this->assertSame($rounds->count(), $rounds->pluck('style_no')->unique()->count());
    }

    public function test_it_takes_back_exactly_what_it_opened(): void
    {
        Artisan::call('erp:open-sample-rounds', ['--count' => 2]);

        $mine = $this->rounds()->first();

        // A round the sample room raised itself, on the same style.
        $theirs = DB::table('sample_rounds')->insertGetId([
            'company_id' => $mine->company_id,
            'buyer_id' => $mine->buyer_id,
            'style_id' => $mine->style_id,
            'round_number' => 99,
            'sample_qty' => 1,
            'status' => 'Planned',
            'custody' => 'Merchandiser',
            'remarks' => 'Opened by the sample room.',
        ]);

        Artisan::call('erp:open-sample-rounds', ['--remove' => true]);

        $left = $this->rounds();

        $this->assertCount(1, $left);
        $this->assertEquals($theirs, $left->first()->sample_round_id);
    }

    public function test_an_order_inspected_next_week_is_not_sampled_now(): void
    {
        // Every order on the workbook's month sheet is inspected in March 2031,
        // so with today moved to a fortnight before them there is nothing far
        // enough ahead to raise a development sample against.
        CarbonImmutable::setTestNow(CarbonImmutable::parse('2031-03-08'));

        try {
            Artisan::call('erp:open-sample-rounds', ['--count' => 2]);

            $this->assertCount(0, $this->rounds());
        } finally {
            CarbonImmutable::setTestNow();
        }
    }
}
