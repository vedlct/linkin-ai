<?php

namespace Tests\Feature;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The three factory floors.
 *
 * The screens were built first and kept their sheets in the browser, which was
 * enough to show the client the shape of the thing and useless for running on:
 * the knitting supervisor's requisition was invisible to the store that had to
 * fill it, and a merchandiser asking how far an order had got was asking a
 * machine that had never been told. These tests hold those records where both
 * can see them.
 */
class ProductionFloorTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('admin@linkin.ai', companyId: 1);
    }

    private function anOrder(): int
    {
        $id = DB::table('purchase_orders')->orderBy('po_id')->value('po_id');

        $this->assertNotNull($id, 'The fixtures should carry at least one order.');

        return (int) $id;
    }

    /**
     * A day this order has no sheet for on this floor.
     *
     * One shift is reported once — that is the rule two of the tests below are
     * about — and the order they run against is a fixture rather than one they
     * raise. A fixed date would therefore pass on a freshly installed database
     * and fail on the next run against the same one, which reads as a broken
     * test rather than as a suite that needs resetting.
     */
    private function anUnreportedDay(int $poId, string $stage, string $shift): string
    {
        // The sheet holds the stage by id; the API takes it by name, which is
        // the name this helper is given.
        $stageId = DB::table('production_stages')->where('stage_code', $stage)->value('prod_stage_id');

        $taken = DB::table('production_progress')
            ->where('po_id', $poId)
            ->where('prod_stage_id', $stageId)
            ->where('shift', $shift)
            ->pluck('production_date')
            ->map(fn ($date) => substr((string) $date, 0, 10))
            ->all();

        $day = CarbonImmutable::parse('2026-10-01');

        while (in_array($day->toDateString(), $taken, true)) {
            $day = $day->addDay();
        }

        return $day->toDateString();
    }

    /**
     * An order with no plan on this floor yet.
     *
     * One plan per order per floor is a rule of the database, so a test that
     * plans something has to start from an order nobody has planned.
     */
    private function anUnplannedOrder(string $stage): int
    {
        $id = DB::table('purchase_orders as po')
            ->whereNotExists(function ($q) use ($stage) {
                $q->select(DB::raw(1))
                    ->from('production_plans as pp')
                    ->join('production_stages as ps', 'ps.prod_stage_id', '=', 'pp.prod_stage_id')
                    ->whereColumn('pp.po_id', 'po.po_id')
                    ->where('ps.stage_code', $stage);
            })
            ->orderBy('po.po_id')
            ->value('po.po_id');

        $this->assertNotNull($id, "Every order is already planned on {$stage}.");

        return (int) $id;
    }

    /**
     * An order untouched on this floor — no plan and no day reported.
     *
     * The database rolls a plan's produced quantity up from every day recorded
     * against that order on that floor, not merely the days that name the plan.
     * A test about the roll-up therefore has to start from an order nobody has
     * worked, or it is counting somebody else's shift.
     */
    private function anUntouchedOrder(string $stage): int
    {
        $id = DB::table('purchase_orders as po')
            ->whereNotExists(function ($q) use ($stage) {
                $q->select(DB::raw(1))
                    ->from('production_plans as pp')
                    ->join('production_stages as ps', 'ps.prod_stage_id', '=', 'pp.prod_stage_id')
                    ->whereColumn('pp.po_id', 'po.po_id')
                    ->where('ps.stage_code', $stage);
            })
            ->whereNotExists(function ($q) use ($stage) {
                $q->select(DB::raw(1))
                    ->from('production_progress as pg')
                    ->join('production_stages as ps2', 'ps2.prod_stage_id', '=', 'pg.prod_stage_id')
                    ->whereColumn('pg.po_id', 'po.po_id')
                    ->where('ps2.stage_code', $stage);
            })
            ->orderBy('po.po_id')
            ->value('po.po_id');

        $this->assertNotNull($id, "Every order has already been worked on {$stage}.");

        return (int) $id;
    }

    public function test_the_floors_are_named_in_the_order_the_work_passes_through_them(): void
    {
        $stages = $this->getJson('/api/v1/production/stages', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertSame(
            ['Knitting', 'Linking', 'Finishing', 'Packing'],
            array_column($stages, 'code')
        );
    }

    public function test_a_floor_plans_an_order_and_the_plan_is_that_floors_alone(): void
    {
        $po = $this->anUnplannedOrder('Knitting');

        $plan = $this->postJson('/api/v1/production/plans', [
            'po_id' => $po,
            'stage' => 'Knitting',
            'planned_qty' => 1200,
            'planned_start_date' => '2026-09-10',
            'planned_end_date' => '2026-09-20',
            'machine_allocation' => '12GG x 8',
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->assertSame('Knitting', $plan['stage']);
        $this->assertEqualsWithDelta(0, $plan['produced_qty'], 0.001, 'Nothing has been made yet.');

        $knitting = $this->getJson('/api/v1/production/plans?stage=Knitting', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertContains($plan['plan_id'], array_column($knitting, 'plan_id'));

        $linking = $this->getJson('/api/v1/production/plans?stage=Linking', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertNotContains(
            $plan['plan_id'],
            array_column($linking, 'plan_id'),
            'A knitting plan is not the linking floor to do.'
        );
    }

    public function test_an_order_is_planned_once_on_each_floor(): void
    {
        $po = $this->anUnplannedOrder('Packing');

        $this->postJson('/api/v1/production/plans', [
            'po_id' => $po, 'stage' => 'Packing', 'planned_qty' => 400,
        ], $this->as($this->token))->assertCreated();

        $again = $this->postJson('/api/v1/production/plans', [
            'po_id' => $po, 'stage' => 'Packing', 'planned_qty' => 900,
        ], $this->as($this->token));

        $this->assertRefused(
            $again,
            'plan_already_exists',
            'Two plans for one floor is two answers to how much to make.'
        );

        // And it says which plan to change instead.
        $this->assertStringContainsString('Open plan #', $again->json('error.message'));
    }

    public function test_the_plan_follows_the_days_recorded_against_it(): void
    {
        // The roll-up belongs to the database. A floor that reports its day
        // should never also have to total its own sheets, and a floor that
        // corrects yesterday should see the plan correct itself.
        $po = $this->anUntouchedOrder('Linking');

        $plan = $this->postJson('/api/v1/production/plans', [
            'po_id' => $po,
            'stage' => 'Linking',
            'planned_qty' => 1000,
        ], $this->as($this->token))->assertCreated()->json('data');

        foreach ([['2026-09-11', 300], ['2026-09-12', 200]] as [$date, $qty]) {
            $this->postJson('/api/v1/production/progress', [
                'po_id' => $po,
                'stage' => 'Linking',
                'plan_id' => $plan['plan_id'],
                'production_date' => $date,
                'produced_qty' => $qty,
            ], $this->as($this->token))->assertCreated();
        }

        $after = collect(
            $this->getJson('/api/v1/production/plans?stage=Linking', $this->as($this->token))
                ->assertOk()->json('data')
        )->firstWhere('plan_id', $plan['plan_id']);

        $this->assertEqualsWithDelta(500, $after['produced_qty'], 0.001);
        $this->assertEqualsWithDelta(50, $after['completion_pct'], 0.001, '500 of 1,000 is half the plan.');
    }

    public function test_good_pieces_are_what_the_database_says_they_are(): void
    {
        $po = $this->anOrder();

        $progress = $this->postJson('/api/v1/production/progress', [
            'po_id' => $po,
            'stage' => 'Finishing',
            'production_date' => $this->anUnreportedDay($po, 'Finishing', 'B'),
            'shift' => 'B',
            'produced_qty' => 500,
            'rejected_qty' => 20,
            'rework_qty' => 30,
        ], $this->as($this->token))->assertCreated()->json('data');

        // produced minus rejected. Rework is output that passed this stage and
        // goes back for a fix, so it is not taken off — the schema says so, and
        // the API does not hold a second opinion.
        $this->assertEqualsWithDelta(480, $progress['good_qty'], 0.001);
    }

    public function test_a_shift_is_reported_once(): void
    {
        $po = $this->anOrder();

        $entry = [
            'po_id' => $po,
            'stage' => 'Packing',
            'production_date' => $this->anUnreportedDay($po, 'Packing', 'A'),
            'shift' => 'A',
            'produced_qty' => 400,
        ];

        $this->postJson('/api/v1/production/progress', $entry, $this->as($this->token))
            ->assertCreated();

        $again = $this->postJson('/api/v1/production/progress', $entry, $this->as($this->token));

        $this->assertRefused(
            $again,
            'day_already_reported',
            'Two sheets for one shift is two answers to what the floor made.'
        );

        $this->assertStringContainsString('Change entry #', $again->json('error.message'));
    }

    public function test_correcting_a_day_moves_the_plan_with_it(): void
    {
        // The floor writes its sheet at the end of a shift and the office finds
        // the mistake the next morning.
        $po = $this->anUntouchedOrder('Finishing');

        $plan = $this->postJson('/api/v1/production/plans', [
            'po_id' => $po, 'stage' => 'Finishing', 'planned_qty' => 800,
        ], $this->as($this->token))->assertCreated()->json('data');

        $day = $this->postJson('/api/v1/production/progress', [
            'po_id' => $po,
            'stage' => 'Finishing',
            'plan_id' => $plan['plan_id'],
            'production_date' => '2026-10-21',
            'produced_qty' => 100,
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->patchJson('/api/v1/production/progress/'.$day['progress_id'], [
            'produced_qty' => 400,
        ], $this->as($this->token))->assertOk();

        $after = collect(
            $this->getJson('/api/v1/production/plans?stage=Finishing', $this->as($this->token))
                ->assertOk()->json('data')
        )->firstWhere('plan_id', $plan['plan_id']);

        $this->assertEqualsWithDelta(400, $after['produced_qty'], 0.001);
        $this->assertEqualsWithDelta(50, $after['completion_pct'], 0.001);
    }

    public function test_a_day_that_rejects_more_than_it_made_is_refused(): void
    {
        $response = $this->postJson('/api/v1/production/progress', [
            'po_id' => $this->anOrder(),
            'stage' => 'Knitting',
            'production_date' => '2026-10-14',
            'produced_qty' => 100,
            'rejected_qty' => 80,
            'rework_qty' => 40,
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'progress_does_not_add_up',
            'Letting it through would send more good pieces down the line than the floor made.'
        );
    }

    public function test_a_requisition_is_numbered_per_floor(): void
    {
        $po = $this->anOrder();

        $first = $this->postJson('/api/v1/production/requisitions', [
            'po_id' => $po,
            'stage' => 'Knitting',
            'required_by_date' => '2026-09-15',
            'remarks' => 'Yarn for the next lot.',
        ], $this->as($this->token))->assertCreated()->json('data');

        $second = $this->postJson('/api/v1/production/requisitions', [
            'po_id' => $po,
            'stage' => 'Linking',
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->assertStringStartsWith('REQ-KN-', $first['requisition_no']);
        $this->assertStringStartsWith('REQ-LI-', $second['requisition_no']);
        $this->assertSame('Pending', $first['status'], 'The store has not filled it yet.');
    }

    public function test_a_requisition_names_the_order_it_is_for(): void
    {
        // The store picks materials against an order. A requisition that names
        // none is a note nobody can act on.
        $this->postJson('/api/v1/production/requisitions', [
            'stage' => 'Knitting',
        ], $this->as($this->token))->assertStatus(422);
    }

    public function test_a_floor_sees_its_own_requisitions_and_not_another_floors(): void
    {
        $mine = $this->postJson('/api/v1/production/requisitions', [
            'po_id' => $this->anOrder(),
            'stage' => 'Finishing',
        ], $this->as($this->token))->assertCreated()->json('data');

        $finishing = $this->getJson('/api/v1/production/requisitions?stage=Finishing', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertContains($mine['requisition_id'], array_column($finishing, 'requisition_id'));

        $knitting = $this->getJson('/api/v1/production/requisitions?stage=Knitting', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertNotContains($mine['requisition_id'], array_column($knitting, 'requisition_id'));
    }

    public function test_somebody_without_the_module_is_kept_out(): void
    {
        // Yarn works upstream of the floor and is not given it.
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/production/plans', $this->as($yarn))->assertStatus(403);
        $this->postJson('/api/v1/production/progress', [], $this->as($yarn))->assertStatus(403);
    }

    public function test_watching_the_floor_is_not_working_on_it(): void
    {
        // Management holds the module to read, not to write. A floor role the
        // client adds on the Roles screen is what gets the writing.
        ['token' => $management] = $this->signIn('management@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/production/plans', $this->as($management))->assertOk();

        $this->postJson('/api/v1/production/plans', [
            'po_id' => $this->anUnplannedOrder('Knitting'),
            'stage' => 'Knitting',
            'planned_qty' => 10,
        ], $this->as($management))->assertStatus(403);
    }
}
