<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The production flowchart (IE-PF-SWT-001), from the PP meeting to the truck.
 *
 * One order walked through every phase. What is checked is the chart's own
 * rules: bulk knitting waits for the PP meeting, a box takes only what the box
 * before it let through, a NO at a decision comes back for re-inspection, and
 * rejected goods never move to the next section.
 */
class ProductionFlowTest extends TestCase
{
    private string $token;

    private int $po;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('production@linkin.ai', companyId: 1);

        $buyer = $this->makeBuyer();
        $this->po = DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'TPF-'.$this->unique(),
            'buyer_id' => $buyer,
            'style_id' => $this->makeStyle($buyer),
            'gauge_id' => DB::table('gauges')->where('gauge_code', '12GG')->value('gauge_id'),
            'order_type' => 'BULK',
            'order_qty' => 1000,
            'confirmed_qty' => 1000,
            'currency_code' => 'USD',
            'unit_price' => 10,
            'order_date' => now()->toDateString(),
            'delivery_date' => now()->addMonths(3)->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function rec(string $step, array $figures, int $status = 201, ?string $code = null): void
    {
        $response = $this->postJson("/api/v1/production/flow/orders/{$this->po}/entries", ['step' => $step, 'date' => now()->toDateString()] + $figures, $this->as($this->token));
        $response->assertStatus($status);
        if ($code !== null) {
            $response->assertJsonPath('error.code', $code);
        }
    }

    private function tick(string $step, int $status = 201, ?string $code = null): void
    {
        $response = $this->postJson("/api/v1/production/flow/orders/{$this->po}/setups", ['step' => $step, 'date' => now()->toDateString()], $this->as($this->token));
        $response->assertStatus($status);
        if ($code !== null) {
            $response->assertJsonPath('error.code', $code);
        }
    }

    private function figures(string $step): array
    {
        $order = $this->getJson("/api/v1/production/flow/orders/{$this->po}", $this->as($this->token))->assertOk()->json('data');
        foreach ($order['sections'] as $section) {
            foreach ($section['steps'] as $s) {
                if ($s['code'] === $step) {
                    return $s['figures'];
                }
            }
        }
        $this->fail("No box {$step}");
    }

    public function test_an_order_walks_the_whole_flowchart(): void
    {
        // Phase 01 — bulk knitting waits for the PP meeting.
        $this->tick('knit.program', 422, 'bulk_not_approved');
        $this->rec('knit.production', ['qty' => 10], 422, 'bulk_not_approved');

        $this->rec('plan.size_set', ['qty' => 3], 422, 'setup_first');
        $this->tick('plan.prep');
        $this->rec('plan.size_set', ['qty' => 3]);
        $this->rec('plan.size_set_qc', ['repair' => 3]);
        $this->tick('plan.pp_meeting', 422, 'size_set_not_approved');
        $this->rec('plan.size_set_qc', ['reject' => 1], 422, 'no_reject_branch');
        $this->rec('plan.size_set_qc', ['repaired' => 3, 'pass' => 3]);
        $this->tick('plan.pp_meeting');

        // Phase 02 — the program before the machine, in the chart's order.
        $this->tick('knit.program_load', 422, 'setup_first');
        $this->tick('knit.program');
        $this->tick('knit.program_load');
        $this->tick('knit.yarn_operators');
        $this->rec('knit.production', ['qty' => 1000]);
        $this->rec('knit.to_qi', ['qty' => 1001], 422, 'more_than_waiting');
        $this->rec('knit.to_qi', ['qty' => 1000]);
        $this->rec('knit.qc', ['pass' => 950, 'repair' => 30, 'reject' => 20]);
        $this->rec('knit.accepted', ['qty' => 950]);
        $this->rec('knit.handover', ['qty' => 951], 422, 'more_than_waiting');
        $this->rec('knit.handover', ['qty' => 950]);

        $qc = $this->figures('knit.qc');
        $this->assertSame([950, 30, 20, 30, 0], [$qc['pass'], $qc['repair'], $qc['reject'], $qc['in_repair'], $qc['queue']]);

        // Repaired pieces come back to the same inspection.
        $this->rec('knit.qc', ['repaired' => 31, 'pass' => 31], 422, 'more_than_in_repair');
        $this->rec('knit.qc', ['repaired' => 30, 'pass' => 30]);
        $this->assertSame(30, $this->figures('knit.accepted')['waiting']);

        // Phase 03 — linking takes only what knitting handed over.
        $this->rec('link.receive', ['qty' => 951], 422, 'more_than_waiting');
        foreach (['link.receive', 'link.issue', 'link.operation', 'link.to_qi'] as $step) {
            $this->rec($step, ['qty' => 950]);
        }
        $this->rec('link.qc', ['pass' => 940, 'reject' => 10]);
        $this->rec('link.accepted', ['qty' => 940]);
        $this->rec('link.handover', ['qty' => 940]);

        // Phase 04 — trimming has no reject branch; light check sends back to mending.
        foreach (['trim.receive', 'trim.issue', 'trim.operation'] as $step) {
            $this->rec($step, ['qty' => 940]);
        }
        $this->rec('trim.qi', ['pass' => 930, 'reject' => 10], 422, 'no_reject_branch');
        $this->rec('trim.qi', ['pass' => 930, 'repair' => 10]);
        foreach (['trim.bartack', 'trim.light1', 'trim.mending'] as $step) {
            $this->rec($step, ['qty' => 930]);
        }
        $this->rec('trim.mend_qi', ['pass' => 925, 'reject' => 5]);
        $this->rec('trim.light2', ['pass' => 925]);
        $this->rec('trim.accepted', ['qty' => 925]);
        $this->rec('trim.handover', ['qty' => 925]);

        // Phase 05 — washing; this style needs attachment.
        foreach (['wash.receive', 'wash.issue', 'wash.process', 'wash.hydro', 'wash.dryer'] as $step) {
            $this->rec($step, ['qty' => 925]);
        }
        $this->rec('wash.qc', ['pass' => 925]);
        $this->rec('wash.accepted', ['qty' => 925]);

        $this->rec('att.receive', ['qty' => 925], 422, 'not_on_route');
        $this->putJson("/api/v1/production/flow/orders/{$this->po}/route", ['attachment_required' => true], $this->as($this->token))->assertOk();

        // Phase 05B — attachment, then sewing receives from attachment, not washing.
        $this->rec('att.receive', ['qty' => 925]);
        $this->rec('att.operation', ['qty' => 925]);
        $this->rec('att.qc', ['pass' => 925]);
        $this->rec('att.accepted', ['qty' => 925]);
        $this->rec('sew.receive', ['qty' => 1], 422, 'more_than_waiting');
        $this->rec('att.handover', ['qty' => 925]);
        $this->putJson("/api/v1/production/flow/orders/{$this->po}/route", ['attachment_required' => false], $this->as($this->token))
            ->assertStatus(422)->assertJsonPath('error.code', 'route_in_use');

        // Phase 06 — the store issues accessories before sewing starts.
        $this->rec('sew.receive', ['qty' => 925]);
        $this->rec('sew.operation', ['qty' => 925], 422, 'setup_first');
        $this->tick('sew.acc_requisition');
        $this->tick('sew.acc_issue');
        $this->rec('sew.operation', ['qty' => 925]);
        $this->rec('sew.inline_qc', ['qty' => 925], 422, 'not_on_route');
        $this->rec('sew.completed', ['qty' => 925]);
        $this->rec('sew.qc', ['pass' => 925]);
        $this->rec('sew.accepted', ['qty' => 925]);
        $this->rec('sew.handover', ['qty' => 925]);

        // Phase 07.
        $this->rec('pqc.receive', ['qty' => 925]);
        $this->rec('pqc.light', ['qty' => 925]);
        $this->rec('pqc.pqc', ['pass' => 925]);
        $this->rec('pqc.pressing', ['qty' => 925]);
        $this->rec('pqc.measure', ['pass' => 925]);
        $this->rec('pqc.accepted', ['qty' => 925]);
        $this->rec('pqc.handover', ['qty' => 925]);

        // Phase 08A — sticker and blister are off this order's route.
        $this->rec('fin.receive', ['qty' => 925]);
        $this->rec('fin.getup', ['qty' => 925]);
        $this->rec('fin.hangtag', ['qty' => 925]);
        $this->rec('fin.metal', ['pass' => 925]);
        foreach (['fin.folding', 'fin.polybag', 'fin.assortment', 'fin.carton_prep', 'fin.carton_fill', 'fin.verify', 'fin.carton_close', 'fin.carton_marking'] as $step) {
            $this->rec($step, ['qty' => 925]);
        }

        // Phase 08B — to the truck.
        $this->rec('ship.final_insp', ['pass' => 925]);
        foreach (['ship.release', 'ship.documents', 'ship.load', 'ship.truck', 'ship.dispatch'] as $step) {
            $this->rec($step, ['qty' => 925]);
        }

        $order = $this->getJson("/api/v1/production/flow/orders/{$this->po}", $this->as($this->token))->assertOk()->json('data');
        $sections = collect($order['sections'])->keyBy('code');
        $this->assertSame(['started' => 1000, 'output' => 950, 'rejected' => 20, 'wip' => 30], array_intersect_key($sections['knitting']['summary'], array_flip(['started', 'output', 'rejected', 'wip'])));
        $this->assertSame(925, $sections['shipment']['summary']['output']);
        $this->assertSame('done', collect($sections['planning']['steps'])->firstWhere('code', 'plan.po')['external']['state']);

        // A box a later box has used cannot be taken back; the last one can.
        $handover = DB::table('prod_flow_entries')->where('po_id', $this->po)->where('step_code', 'knit.handover')->value('entry_id');
        $this->deleteJson("/api/v1/production/flow/entries/{$handover}", [], $this->as($this->token))
            ->assertStatus(409)->assertJsonPath('error.code', 'flow_would_break');
        $last = DB::table('prod_flow_entries')->where('po_id', $this->po)->where('step_code', 'ship.dispatch')->value('entry_id');
        $this->deleteJson("/api/v1/production/flow/entries/{$last}", [], $this->as($this->token))->assertOk();
        $this->rec('ship.dispatch', ['qty' => 925]);

        // The Daily Production Report, as the factory writes it.
        $report = $this->getJson('/api/v1/production/flow/daily-report?date='.now()->toDateString(), $this->as($this->token))->assertOk()->json('data');
        $row = collect($report['rows'])->firstWhere('po_id', $this->po);
        $this->assertSame('12GG', $row['gauge']);
        $this->assertSame(1000, $row['order_qty']);
        $this->assertSame(['today' => 950, 'total' => 950], array_intersect_key($row['measures']['knit_rcvd'], array_flip(['today', 'total'])));
        $this->assertSame(940, $row['measures']['linking']['total']);
        $this->assertSame(930, $row['measures']['trimming']['total']);
        $this->assertSame(925, $row['measures']['mending']['total']);
        $this->assertSame(925, $row['measures']['wash']['total']);
        $this->assertSame(925, $row['measures']['shipped']['total']);

        // The old floor sheet follows, for the reports that read it.
        $knitting = DB::table('production_progress')->where('po_id', $this->po)
            ->where('prod_stage_id', DB::table('production_stages')->where('stage_code', 'Knitting')->value('prod_stage_id'))->first();
        $this->assertEquals(1000, $knitting->produced_qty);
        $this->assertEquals(20, $knitting->rejected_qty);

        // The boards and the overview.
        $board = $this->getJson('/api/v1/production/flow/sections/knitting', $this->as($this->token))->assertOk()->json('data');
        $this->assertNotNull(collect($board['orders'])->firstWhere('po_id', $this->po));
        $overview = $this->getJson('/api/v1/production/flow', $this->as($this->token))->assertOk()->json('data');
        $this->assertNotNull(collect($overview['orders'])->firstWhere('po_id', $this->po));
    }

    public function test_a_days_work_saves_from_one_form_or_not_at_all(): void
    {
        $this->tick('plan.prep');
        $this->rec('plan.size_set', ['qty' => 3]);
        $this->rec('plan.size_set_qc', ['pass' => 3]);
        $this->tick('plan.pp_meeting');
        $this->tick('knit.program');
        $this->tick('knit.program_load');
        $this->tick('knit.yarn_operators');

        $url = "/api/v1/production/flow/orders/{$this->po}/entries/batch";
        $date = now()->toDateString();

        // Out of order on the form; taken in the chart's order. The QC line
        // asks for more than the line before it sends, so nothing is kept.
        $this->postJson($url, ['date' => $date, 'lines' => [
            ['step' => 'knit.qc', 'pass' => 90, 'repair' => 5, 'reject' => 10],
            ['step' => 'knit.production', 'qty' => 100],
            ['step' => 'knit.to_qi', 'qty' => 100],
        ]], $this->as($this->token))->assertStatus(422)->assertJsonPath('error.code', 'more_than_waiting');
        $this->assertSame(0, $this->figures('knit.production')['done']);

        $this->postJson($url, ['date' => $date, 'shift' => 'A', 'lines' => [
            ['step' => 'knit.qc', 'pass' => 90, 'repair' => 5, 'reject' => 5],
            ['step' => 'knit.production', 'qty' => 100],
            ['step' => 'knit.to_qi', 'qty' => 100],
            ['step' => 'knit.accepted', 'qty' => 0],
        ]], $this->as($this->token))->assertCreated();

        $qc = $this->figures('knit.qc');
        $this->assertSame([90, 5, 5, 0], [$qc['pass'], $qc['repair'], $qc['reject'], $qc['queue']]);

        $this->postJson($url, ['date' => $date, 'lines' => [['step' => 'knit.accepted', 'qty' => 0]]], $this->as($this->token))
            ->assertStatus(422)->assertJsonPath('error.code', 'nothing_entered');
    }

    public function test_the_report_keeps_its_typed_boxes_and_remarks(): void
    {
        $date = now()->toDateString();
        $url = '/api/v1/production/flow/daily-report/extras';
        // The month adds up every day typed so far; the test database keeps earlier runs' days.
        $before = (int) DB::table('prod_daily_extras')->where('company_id', 1)->where('item_code', 'side_joint')
            ->whereBetween('report_date', [now()->startOfMonth()->toDateString(), $date])->where('report_date', '!=', $date)->sum('qty');

        $this->putJson($url, ['date' => $date, 'items' => ['trim_zipper' => 8038, 'side_joint' => 2292], 'remarks' => [$this->po => 'OT-4850']], $this->as($this->token))
            ->assertOk()
            ->assertJsonPath('data.extras.trim_zipper.today', 8038)
            ->assertJsonPath('data.extras.side_joint.month', $before + 2292);

        $this->assertSame('OT-4850', DB::table('prod_report_remarks')->where('po_id', $this->po)->value('remark'));

        // Nothing clears a box.
        $this->putJson($url, ['date' => $date, 'items' => ['trim_zipper' => 0]], $this->as($this->token))
            ->assertOk()->assertJsonPath('data.extras.trim_zipper.today', 0);

        $this->putJson($url, ['date' => $date, 'items' => ['made_up' => 1]], $this->as($this->token))
            ->assertStatus(422)->assertJsonPath('error.code', 'unknown_item');

        ['token' => $reader] = $this->signIn('management@linkin.ai', companyId: 1);
        $this->putJson($url, ['date' => $date, 'items' => ['side_joint' => 1]], $this->as($reader))->assertForbidden();

        $this->assertSame('8GG', \App\Services\Production\ProductionFlow::reportGroup('8GG'));
        $this->assertSame('12GG', \App\Services\Production\ProductionFlow::reportGroup('14GG'));
    }

    public function test_another_company_does_not_see_the_order(): void
    {
        ['token' => $other] = $this->signIn('admin@linkin.ai', companyId: 2);

        $this->getJson("/api/v1/production/flow/orders/{$this->po}", $this->as($other))->assertNotFound();
        $this->postJson("/api/v1/production/flow/orders/{$this->po}/setups", ['step' => 'plan.prep', 'date' => now()->toDateString()], $this->as($other))->assertNotFound();
    }

    public function test_a_reader_cannot_record(): void
    {
        ['token' => $reader] = $this->signIn('management@linkin.ai', companyId: 1);

        $this->getJson("/api/v1/production/flow/orders/{$this->po}", $this->as($reader))->assertOk();
        $this->postJson("/api/v1/production/flow/orders/{$this->po}/setups", ['step' => 'plan.prep', 'date' => now()->toDateString()], $this->as($reader))->assertForbidden();
    }
}
