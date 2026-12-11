<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The IE department's knitting sheets: floors and blocks, the floor's day,
 * style SMVs, goals, and the month the reports add up.
 */
class KnittingIeTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();
        ['token' => $this->token] = $this->signIn('production@linkin.ai', companyId: 1);
    }

    private function setupFloor(): array
    {
        $name = '4th-'.$this->unique();
        $data = $this->putJson('/api/v1/production/ie/setup', [
            'floors' => [['key' => 'f1', 'floor_name' => $name, 'avg_smv' => 51, 'incharge_a' => 'Rasel', 'incharge_b' => 'Ashik']],
            'blocks' => [
                ['floor_key' => 'f1', 'block_name' => 'Block - B', 'gauge' => '7GG', 'supervisor_a' => 'Sumon', 'supervisor_b' => 'Sohidul'],
                ['floor_key' => 'f1', 'block_name' => 'Block - H', 'gauge' => '14GG', 'supervisor_a' => 'Ripon', 'supervisor_b' => 'Sabbir'],
            ],
        ], $this->as($this->token))->assertOk()->json('data');

        $floor = collect($data['floors'])->firstWhere('floor_name', $name);
        $this->assertSame(['Rasel', 'Ashik'], [$floor['incharge_a'], $floor['incharge_b']]);
        $blocks = collect($data['blocks'])->where('floor_id', $floor['floor_id'])->values()->all();

        return [$floor, $blocks];
    }

    public function test_a_floor_day_is_typed_and_the_month_adds_it_up(): void
    {
        [$floor, $blocks] = $this->setupFloor();
        $date = now()->startOfMonth()->toDateString();

        $this->putJson('/api/v1/production/ie/day', [
            'date' => $date,
            'floor_id' => $floor['floor_id'],
            'blocks' => [
                ['block_id' => $blocks[0]['block_id'], 'shift' => 'A', 'supervisor' => 'Sumon', 'target' => 319.97, 'achieve' => 294, 'avl_min' => 27600, 'earn_min' => 20910],
                ['block_id' => $blocks[0]['block_id'], 'shift' => 'B', 'target' => null, 'achieve' => null, 'avl_min' => null, 'earn_min' => null],
            ],
            'machines' => ['body' => 249, 'size_set' => 9, 'inline_mc' => 3, 'development' => 4, 'component' => 15, 'alter_mc' => 1, 'off_mc' => 7, 'servicing' => 4, 'idle_by_gauge' => ['7GG' => 5, '12GG' => 2]],
            'inspection' => [['auditor_no' => '4546', 'auditor_name' => 'AL-amin', 'target' => 300, 'achieve' => 250]],
        ], $this->as($this->token))
            ->assertOk()
            ->assertJsonPath('data.blocks.0.shifts.A.achieve', 294)
            ->assertJsonPath('data.blocks.0.shifts.B.achieve', null)
            ->assertJsonPath('data.blocks.0.shifts.B.supervisor', 'Sohidul')
            ->assertJsonPath('data.machines.body', 249)
            ->assertJsonPath('data.machines.idle_by_gauge.7GG', 5)
            ->assertJsonPath('data.inspection.0.achieve', 250);

        $month = $this->getJson('/api/v1/production/ie/month?month='.now()->format('Y-m'), $this->as($this->token))->assertOk()->json('data');
        $mine = collect($month['block_days'])->where('block_id', $blocks[0]['block_id'])->values();
        $this->assertCount(1, $mine);
        $this->assertSame(20910, $mine[0]['earn_min']);
        $this->assertNotNull(collect($month['machine_days'])->firstWhere('floor_id', $floor['floor_id']));
        $this->assertSame(250, collect($month['inspection'])->firstWhere('floor_id', $floor['floor_id'])['achieve']);
        $eff = collect($month['efficiency'])->firstWhere('floor_id', $floor['floor_id']);
        $this->assertSame([20910, 27600], [$eff['earn'], $eff['avl']]);

        // The same ID twice is refused.
        $this->putJson('/api/v1/production/ie/day', [
            'date' => $date, 'floor_id' => $floor['floor_id'], 'blocks' => [],
            'inspection' => [['auditor_no' => '1', 'auditor_name' => 'A'], ['auditor_no' => '1', 'auditor_name' => 'B']],
        ], $this->as($this->token))->assertStatus(422)->assertJsonPath('error.code', 'bad_inspector');

        // A future day is refused.
        $this->putJson('/api/v1/production/ie/day', ['date' => now()->addDays(3)->toDateString(), 'floor_id' => $floor['floor_id'], 'blocks' => [], 'inspection' => []], $this->as($this->token))
            ->assertStatus(422)->assertJsonPath('error.code', 'future_date');
    }

    public function test_style_smv_and_goals_are_kept(): void
    {
        [$floor] = $this->setupFloor();
        $buyer = $this->makeBuyer();
        $po = DB::table('purchase_orders')->insertGetId([
            'company_id' => 1, 'po_number' => 'SMV-'.$this->unique(), 'buyer_id' => $buyer, 'style_id' => $this->makeStyle($buyer),
            'order_type' => 'BULK', 'order_qty' => 1646, 'currency_code' => 'USD', 'unit_price' => 10,
            'order_date' => now()->toDateString(), 'delivery_date' => now()->addMonth()->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'), 'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->putJson('/api/v1/production/ie/smv', ['rows' => [['po_id' => $po, 'floor_id' => $floor['floor_id'], 'mc_brand' => 'FENGFAN', 'sample_smv' => 60, 'production_smv' => 65, 'remarks' => 'Low speed']]], $this->as($this->token))->assertOk();
        $month = $this->getJson('/api/v1/production/ie/month?month='.now()->format('Y-m'), $this->as($this->token))->assertOk()->json('data');
        $row = collect($month['smv'])->firstWhere('po_id', $po);
        $this->assertEquals([60, 65, 1646, $floor['floor_id']], [$row['sample_smv'], $row['production_smv'], $row['order_qty'], $row['floor_id']]);
        $this->assertNotEmpty($month['company']['code']);

        $year = (int) now()->year;
        $this->putJson('/api/v1/production/ie/goals', [
            'year' => $year, 'section' => 'jacquard', 'floor_id' => $floor['floor_id'], 'goal_pct' => 90,
            'causes' => ['1' => 'Insufficient work'], 'steps' => [['step' => 'Monitor manpower', 'responsible' => 'Production PM', 'follow_up' => 'A.GM'], ['step' => '']],
        ], $this->as($this->token))->assertOk();
        // Saved again: one goal, not two.
        $goals = $this->putJson('/api/v1/production/ie/goals', ['year' => $year, 'section' => 'jacquard', 'floor_id' => $floor['floor_id'], 'goal_pct' => 91], $this->as($this->token))
            ->assertOk()->json('data.goals');
        $mine = collect($goals)->where('floor_id', $floor['floor_id'])->values();
        $this->assertCount(1, $mine);
        $this->assertEquals(91, $mine[0]['goal_pct']);
    }

    public function test_another_company_and_a_reader(): void
    {
        [$floor] = $this->setupFloor();

        ['token' => $other] = $this->signIn('admin@linkin.ai', companyId: 2);
        $this->getJson('/api/v1/production/ie/day?date='.now()->toDateString().'&floor_id='.$floor['floor_id'], $this->as($other))->assertNotFound();

        ['token' => $reader] = $this->signIn('management@linkin.ai', companyId: 1);
        $this->getJson('/api/v1/production/ie/month?month='.now()->format('Y-m'), $this->as($reader))->assertOk();
        $this->putJson('/api/v1/production/ie/smv', ['rows' => [['po_id' => 1]]], $this->as($reader))->assertForbidden();
    }
}
