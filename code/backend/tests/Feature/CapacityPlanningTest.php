<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Gauge-wise machine-minute planning.
 *
 * A machine serves one gauge and cannot be re-pointed, so capacity is a pool
 * per unit, gauge and month rather than one heap of minutes — twenty free
 * machines at 12 gauge are no help to an order needing 7. Every test here is
 * about that pool holding its shape: it cannot be sold twice, it cannot be
 * promised time it does not have, and releasing a booking must give the minutes
 * back without losing the fact that they were promised.
 */
class CapacityPlanningTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        // Merchandising holds capacity; 017 grants it write.
        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    public function test_a_month_is_built_from_the_machines_that_exist(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 4);

        $pool = $this->openMonth($gaugeId, [
            'working_days' => 25,
            'shifts_per_day' => 2,
            'minutes_per_shift' => 480,
            'efficiency_pct' => 80,
        ]);

        $this->assertSame(4, $pool['machine_count'], 'Counted, not typed.');
        $this->assertSame(4 * 25 * 2 * 480, $pool['total_minutes']);
        // Efficiency is applied by the database: what can honestly be promised.
        $this->assertSame((int) floor(4 * 25 * 2 * 480 * 0.8), $pool['available_minutes']);
        $this->assertSame($pool['available_minutes'], $pool['free_minutes']);
        $this->assertSame('Empty', $pool['load']);
    }

    public function test_a_gauge_with_no_running_machine_has_no_month(): void
    {
        // Its own gauge, because this is the one test that needs a gauge with
        // nothing running on it — and the shared one collects machines from
        // every other test in the file.
        $gaugeId = $this->aGaugeWithNoMachines();

        $response = $this->postJson('/api/v1/capacity', [
            'unit_id' => $this->aUnit(),
            'gauge_id' => $gaugeId,
            'capacity_month' => $this->nextFreeMonth(),
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'no_machines',
            'A month with no machines in it has no minutes to promise.'
        );
    }

    public function test_the_same_month_cannot_be_opened_twice_for_one_gauge(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 2);

        $month = $this->nextFreeMonth();
        $this->openMonth($gaugeId, [], $month);

        $response = $this->postJson('/api/v1/capacity', [
            'unit_id' => $this->aUnit(),
            'gauge_id' => $gaugeId,
            'capacity_month' => $month,
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'capacity_exists',
            'Two pools for one month would let the same minutes be sold twice.'
        );
    }

    // ------------------------------------------------------------- booking

    public function test_booking_an_order_takes_minutes_off_the_month(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 2);
        $pool = $this->openMonth($gaugeId);

        $before = $pool['free_minutes'];

        $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'po_id' => $this->anOrder(),
            'allocated_qty' => 500,
            'sam_minutes' => 12,
        ], $this->as($this->token))->assertCreated();

        $after = $this->readPool($pool['id']);

        $this->assertSame(6000, $after['booked_minutes'], '500 garments at 12 minutes each.');
        $this->assertSame($before - 6000, $after['free_minutes']);
    }

    public function test_a_month_cannot_be_promised_more_than_it_has(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 1);

        // One machine, one day, one short shift: a deliberately small month.
        $pool = $this->openMonth($gaugeId, [
            'working_days' => 1,
            'shifts_per_day' => 1,
            'minutes_per_shift' => 60,
            'efficiency_pct' => 100,
        ]);

        $response = $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'po_id' => $this->anOrder(),
            'allocated_qty' => 1000,
            'sam_minutes' => 12,
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'rule_violation',
            'Promising time that does not exist is how a delivery date is missed.'
        );

        $this->assertSame(0, $this->readPool($pool['id'])['booked_minutes']);
    }

    public function test_a_booking_belongs_to_an_order_or_a_pre_booking(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 2);
        $pool = $this->openMonth($gaugeId);

        $response = $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'allocated_qty' => 100,
            'sam_minutes' => 5,
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'source_required',
            'Minutes nobody is accountable for are minutes nobody will release.'
        );
    }

    public function test_a_style_with_no_measured_minutes_is_refused_rather_than_guessed(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 2);
        $pool = $this->openMonth($gaugeId);

        $response = $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'po_id' => $this->anOrder(),
            'allocated_qty' => 100,
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'no_sam',
            'A plan built on a guessed standard minute is a plan built on nothing.'
        );
    }

    public function test_the_minutes_used_are_kept_on_the_booking(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 2);
        $pool = $this->openMonth($gaugeId);

        $allocation = $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'po_id' => $this->anOrder(),
            'allocated_qty' => 200,
            'sam_minutes' => 7.5,
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->assertEquals(7.5, $allocation['sam_minutes'], 'Re-measuring the style later must not rewrite this.');
        $this->assertSame(1500, $allocation['allocated_minutes']);
    }

    // ----------------------------------------------------------- releasing

    public function test_releasing_a_booking_gives_the_minutes_back_and_keeps_the_record(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 2);
        $pool = $this->openMonth($gaugeId);

        $allocation = $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'po_id' => $this->anOrder(),
            'allocated_qty' => 400,
            'sam_minutes' => 10,
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->assertSame(4000, $this->readPool($pool['id'])['booked_minutes']);

        $this->patchJson("/api/v1/capacity/allocations/{$allocation['id']}", [
            'status' => 'Released',
            'reason' => 'Buyer moved the delivery to April.',
        ], $this->as($this->token))->assertOk();

        $this->assertSame(
            0,
            $this->readPool($pool['id'])['booked_minutes'],
            'Released minutes are back in the month.'
        );

        $this->assertDatabaseHas('capacity_allocations', [
            'allocation_id' => $allocation['id'],
            'status' => 'Released',
        ]);
    }

    public function test_a_month_shows_what_is_booked_against_it(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 2);
        $pool = $this->openMonth($gaugeId);
        $poId = $this->anOrder();

        $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'po_id' => $poId,
            'allocated_qty' => 300,
            'sam_minutes' => 9,
        ], $this->as($this->token))->assertCreated();

        $detail = $this->getJson("/api/v1/capacity/{$pool['id']}", $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertCount(1, $detail['allocations']);
        $this->assertSame($poId, $detail['allocations'][0]['po_id']);
        $this->assertTrue($detail['allocations'][0]['holding']);
    }

    public function test_losing_machines_can_overbook_a_month_nobody_touched(): void
    {
        $gaugeId = $this->aGauge();
        $this->makeMachines($gaugeId, 4);

        $pool = $this->openMonth($gaugeId, [
            'working_days' => 1,
            'shifts_per_day' => 1,
            'minutes_per_shift' => 600,
            'efficiency_pct' => 100,
        ]);

        // 4 machines × 600 = 2,400 minutes. Book most of it.
        $this->postJson('/api/v1/capacity/allocations', [
            'capacity_id' => $pool['id'],
            'po_id' => $this->anOrder(),
            'allocated_qty' => 200,
            'sam_minutes' => 10,
        ], $this->as($this->token))->assertCreated();

        // Two machines go to maintenance: the pool halves, the bookings stay.
        $this->patchJson("/api/v1/capacity/{$pool['id']}", [
            'machine_count' => 2,
        ], $this->as($this->token))->assertOk();

        $after = $this->readPool($pool['id']);

        $this->assertSame(1200, $after['available_minutes']);
        $this->assertSame(-800, $after['free_minutes'], 'Negative is the honest answer.');
        $this->assertSame('Overbooked', $after['load']);
    }

    public function test_the_summary_counts_overbooked_months(): void
    {
        $summary = $this->getJson('/api/v1/capacity/summary', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertArrayHasKey('overbooked_months', $summary);
        $this->assertArrayHasKey('load', $summary);
    }

    public function test_a_designer_cannot_open_the_planning_board(): void
    {
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/capacity', $this->as($design))->assertForbidden();
    }

    // ---------------------------------------------------------- fixtures

    /** @return array<string, mixed> */
    private function openMonth(int $gaugeId, array $overrides = [], ?string $month = null): array
    {
        return $this->postJson('/api/v1/capacity', array_merge([
            'unit_id' => $this->aUnit(),
            'gauge_id' => $gaugeId,
            'capacity_month' => $month ?? $this->nextFreeMonth(),
        ], $overrides), $this->as($this->token))->assertCreated()->json('data');
    }

    /** @return array<string, mixed> */
    private function readPool(int $id): array
    {
        return $this->getJson("/api/v1/capacity/{$id}", $this->as($this->token))
            ->assertOk()->json('data');
    }

    /**
     * The gauge this test plans against.
     *
     * Reused rather than created each time. gauge_id is a TINYINT — two hundred
     * and fifty-five of them, ever — and a test that inserted a fresh gauge on
     * every run eventually exhausted the key space and took the whole file down
     * with a duplicate-key error that had nothing to do with capacity.
     *
     * Isolation comes from the month instead, which is where it belongs: a pool
     * is one unit, one gauge and one month, and nextFreeMonth() hands out a
     * month no pool has been opened for.
     */
    private function aGauge(): int
    {
        $existing = DB::table('gauges')->where('gauge_code', 'TG-CAPACITY')->value('gauge_id');

        if ($existing !== null) {
            return (int) $existing;
        }

        return DB::table('gauges')->insertGetId([
            'gauge_code' => 'TG-CAPACITY',
            'description' => 'Test gauge',
            'sort_order' => 99,
        ]);
    }

    /**
     * A gauge with nothing running on it, kept empty on purpose.
     *
     * Nothing in this file ever gives it a machine, so "no machines" stays a
     * true statement about it however many times the suite runs.
     */
    private function aGaugeWithNoMachines(): int
    {
        $existing = DB::table('gauges')->where('gauge_code', 'TG-EMPTY')->value('gauge_id');

        if ($existing !== null) {
            return (int) $existing;
        }

        return DB::table('gauges')->insertGetId([
            'gauge_code' => 'TG-EMPTY',
            'description' => 'Test gauge with no machines',
            'sort_order' => 99,
        ]);
    }

    private function aUnit(): int
    {
        return (int) DB::table('production_units')->where('company_id', 1)->value('unit_id');
    }

    /**
     * Leave exactly this many machines running on the gauge.
     *
     * The ones already there are retired first, not added to. The gauge is
     * shared across this file and across runs — because gauge_id is a TINYINT
     * and a fresh one per test exhausts it — so a test asking for four machines
     * and getting four plus everything twenty earlier runs left behind is
     * asserting on a number nobody chose.
     *
     * Retired rather than deleted: a machine that has been inspected against
     * cannot be removed, and stopping one is what actually happens on a floor.
     */
    private function makeMachines(int $gaugeId, int $count): void
    {
        $unitId = $this->aUnit();

        DB::table('machines')
            ->where('gauge_id', $gaugeId)
            ->update(['status' => 'Retired', 'is_active' => 0, 'updated_at' => now()]);

        for ($i = 0; $i < $count; $i++) {
            DB::table('machines')->insert([
                'company_id' => 1,
                'unit_id' => $unitId,
                'machine_code' => 'TM-'.$this->unique(),
                'gauge_id' => $gaugeId,
                'status' => 'Running',
                'daily_minutes' => 1440,
                'efficiency_pct' => 100,
                'is_active' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    /**
     * A month this suite has not planned yet — the pool is unique per unit,
     * gauge and month, and a fixed month would collide on a second run.
     */
    /**
     * A month no pool has been opened for.
     *
     * Taken after the latest one on record rather than picked at random. A
     * random month out of six hundred collides often enough to fail a run every
     * so often, and a test that fails one time in fifteen is a test people learn
     * to re-run instead of read.
     */
    private function nextFreeMonth(): string
    {
        $latest = DB::table('machine_capacities')->max('capacity_month');

        return \Carbon\CarbonImmutable::parse($latest ?? '2026-12-01')
            ->addMonth()
            ->startOfMonth()
            ->toDateString();
    }

    private function anOrder(): int
    {
        return (int) DB::table('purchase_orders')->orderBy('po_id')->value('po_id');
    }
}
