<?php

namespace Tests\Feature;

use App\Services\MasterSchedule\MasterScheduleImporter;
use App\Services\Reports\ProductionDashboard;
use App\Support\ActingContext;
use Carbon\CarbonImmutable;
use Tests\Fixtures\MasterScheduleWorkbook;
use Tests\TestCase;

/**
 * The GM's production dashboard, worked out the way the master schedule works
 * it out.
 *
 * Each test imports the small March 2031 workbook — five rows, two factories'
 * worth of machines — and checks one of the dashboard's figures against what
 * those rows add up to by hand.
 */
class ProductionDashboardTest extends TestCase
{
    private string $suffix;

    private string $path;

    protected function setUp(): void
    {
        parent::setUp();

        $this->suffix = $this->unique();
        $this->path = MasterScheduleWorkbook::sample(sys_get_temp_dir()."/dashboard-{$this->suffix}.xlsx", $this->suffix);

        ActingContext::runAsConsole();
        app(MasterScheduleImporter::class)->import($this->path);
        ActingContext::reset();
    }

    protected function tearDown(): void
    {
        @unlink($this->path);

        parent::tearDown();
    }

    /** @return array<string, mixed> */
    private function dashboard(?int $companyId = null, string $today = '2031-03-15'): array
    {
        return (new ProductionDashboard($companyId))->build('2031-03', CarbonImmutable::parse($today));
    }

    public function test_capacity_is_booked_minutes_against_machine_minutes(): void
    {
        $capacity = collect($this->dashboard()['capacity'])->keyBy('group_code');

        // 12/14 GG: five production machines × 34,320 minutes. Booked: the
        // closed order's 60,000 and the pre-booking's 110,000; the cancelled
        // order books nothing.
        $this->assertEquals(171600, $capacity['12GG']['capacity_minutes']);
        $this->assertEquals(170000, $capacity['12GG']['booked_minutes']);
        $this->assertEquals(99.1, $capacity['12GG']['utilisation_pct']);

        // Multi: two machines. Booked: 500 × 40 and 300 × 45.
        $this->assertEquals(68640, $capacity['MULTI']['capacity_minutes']);
        $this->assertEquals(33500, $capacity['MULTI']['booked_minutes']);
        $this->assertEquals(48.8, $capacity['MULTI']['utilisation_pct']);

        $this->assertEquals(240240, $capacity['ALL']['capacity_minutes']);
        $this->assertEquals(203500, $capacity['ALL']['booked_minutes']);
    }

    public function test_one_company_sees_its_own_factories_and_orders_only(): void
    {
        $capacity = collect($this->dashboard(companyId: 1)['capacity'])->keyBy('group_code');

        // Best Wool and Surabari: three 12/14 GG machines. The same 170,000
        // minutes are all Best Wool's, so the month is over.
        $this->assertEquals(102960, $capacity['12GG']['capacity_minutes']);
        $this->assertEquals(170000, $capacity['12GG']['booked_minutes']);
        $this->assertEquals(-67040, $capacity['12GG']['free_minutes']);

        // The Dynamic order is not Best Wool's.
        $this->assertEquals(13500, $capacity['MULTI']['booked_minutes']);
    }

    public function test_the_pipeline_counts_the_months_order_lines(): void
    {
        $pipeline = $this->dashboard()['pipeline'];

        $this->assertSame(4, $pipeline['total']);
        $this->assertSame(1, $pipeline['closed']);
        $this->assertSame(1, $pipeline['in_production']);
        $this->assertSame(1, $pipeline['cancelled']);
        $this->assertSame(1, $pipeline['not_started']);
        $this->assertSame(1, $pipeline['pre_bookings_open']);
    }

    public function test_yarn_risk_is_inspections_close_or_past_with_yarn_outside(): void
    {
        $risk = $this->dashboard(today: '2031-03-15')['yarn_risk'];

        // Inspected on the 10th with yarn still on order; the 25th is within
        // fourteen days with nothing marked in-house. The closed order is not
        // a risk, whatever its yarn columns say.
        $this->assertSame(1, $risk['overdue']);
        $this->assertSame(1, $risk['due_soon']);
        $this->assertSame(
            ["ST-{$this->suffix}-2", "ST-{$this->suffix}-4"],
            collect($risk['rows'])->pluck('po_number')->all()
        );
    }

    public function test_minutes_by_month_buyers_machines_and_shipped_value(): void
    {
        $dashboard = $this->dashboard();

        $march = collect($dashboard['month_by_group'])->firstWhere('month', '2031-03');
        $this->assertEquals(170000, $march['groups']['12GG']['minutes']);
        $this->assertEquals(56.67, $march['groups']['12GG']['avg_minutes']);
        $this->assertEquals(41.88, $march['groups']['MULTI']['avg_minutes']);

        $buyers = collect($dashboard['top_buyers'])->pluck('qty', 'buyer_name');
        $this->assertEquals(1000, $buyers['Bestseller']);
        $this->assertArrayNotHasKey('El Corte Inglés', $buyers->all(), 'A cancelled order is not business.');

        $surabari = collect($dashboard['machines'])->firstWhere('unit_code', 'SRB');
        $this->assertSame(1, $surabari['production']);
        $this->assertSame(0, $surabari['sample']);

        $this->assertEquals(195, $dashboard['costing_minutes']['minutes']);
        $this->assertSame([700.5], array_column($dashboard['shipped'], 'shipped_value'));
    }

    public function test_the_factory_shipments_and_the_pre_booking_comparison_are_shown(): void
    {
        $dashboard = $this->dashboard();

        $this->assertSame(
            ['BEST WOOL-1' => 61.0, 'DYNAMIC SWE:' => 41.0],
            collect($dashboard['factory_shipments'])->pluck('qty', 'factory')->all(),
        );

        // Dynamic's floor belongs to Dynamic, so Best Wool is shown its own.
        $this->assertSame(
            ['BEST WOOL-1'],
            collect($this->dashboard(companyId: 1)['factory_shipments'])->pluck('factory')->all(),
        );

        $promise = collect($dashboard['booking_promise'])->keyBy('buyer');

        $this->assertEquals(2000, $promise['J&J']['pre_booked']);
        $this->assertEquals(1000, $promise['J&J']['confirmed']);
        $this->assertEquals(50.0, $promise['J&J']['filled_pct']);
        $this->assertEquals(1000, $promise['J&J']['balance']);

        // Katag ordered without holding time first, so its pieces are still
        // counted, on a line of their own.
        $this->assertEquals(300, $promise['Buyers with no pre-booking']['confirmed']);
        $this->assertNull($promise['Buyers with no pre-booking']['filled_pct']);
    }

    public function test_management_and_the_gm_can_open_it_and_merchandising_cannot(): void
    {
        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/reports/production-dashboard?month=2031-03&both_companies=1', $this->as($admin))
            ->assertOk()
            ->assertJsonPath('data.month', '2031-03')
            ->assertJsonPath('data.scope', 'both')
            ->assertJsonCount(5, 'data.capacity');

        ['token' => $gm] = $this->signIn('gm@linkin.ai', companyId: 1);
        $this->getJson('/api/v1/reports/production-dashboard?month=2031-03', $this->as($gm))
            ->assertOk()
            ->assertJsonPath('data.scope', 'company');

        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $this->getJson('/api/v1/reports/production-dashboard', $this->as($merch))->assertForbidden();
    }

    public function test_a_month_is_asked_for_as_year_and_month(): void
    {
        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/reports/production-dashboard?month=March', $this->as($admin))
            ->assertStatus(422);
    }
}
