<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Yarn_Department_Workflow_v3, each stage done by the department the workflow
 * gives it to: the merchandiser works out the requirement, places the dyeing
 * order and hands the PI over; the yarn controller records it, receives and
 * confirms; QC reports per delivery. Inventory is only confirmed, QC-accepted
 * yarn, and the received quantity is never overwritten.
 */
class YarnFlowTest extends TestCase
{
    /** A confirmed order in two colour ways, with Design's sample consumption returned. */
    private function order(float $consumption = 0.4, string $unit = 'KG', string $status = 'Approved', int $confirmed = 1000): array
    {
        $styleId = $this->makeStyle();
        $poId = DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'YF-'.$this->unique(),
            'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'),
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id'),
            'order_qty' => 1000,
            'confirmed_qty' => $confirmed,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $black = 'YF Black '.$this->unique();
        $navy = 'YF Navy '.$this->unique();
        DB::table('po_items')->insert([
            ['po_id' => $poId, 'colour_id' => DB::table('colours')->insertGetId(['colour_code' => 'YB'.$this->unique(), 'colour_name' => $black]), 'order_qty' => 600, 'confirmed_qty' => $confirmed * 0.6],
            ['po_id' => $poId, 'colour_id' => DB::table('colours')->insertGetId(['colour_code' => 'YN'.$this->unique(), 'colour_name' => $navy]), 'order_qty' => 400, 'confirmed_qty' => $confirmed * 0.4],
        ]);
        $sheet = DB::table('design_consumption_requests')->insertGetId(['po_id' => $poId, 'revision_no' => 1, 'is_current' => 1, 'status' => $status]);
        DB::table('design_consumption_items')->insert([
            'request_id' => $sheet,
            'material_id' => DB::table('materials')->where('material_category', 'Yarn')->value('material_id'),
            'uom_id' => DB::table('units_of_measure')->where('uom_code', $unit)->value('uom_id'),
            'yarn_count' => '2/32', 'consumption_per_unit' => $consumption, 'wastage_pct' => 5,
        ]);

        return ['po_id' => $poId, 'black' => $black, 'navy' => $navy];
    }

    public function test_stage_3_requirement_is_sample_consumption_times_the_confirmed_quantity_by_colour_way(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);

        $o = $this->order(0.4, 'KG', 'Approved', 900);
        $need = $this->getJson("/api/v1/merchandise/yarn/requirement/{$o['po_id']}", $this->as($merch))->assertOk()->json('data');
        $byColour = collect($need['lines'])->keyBy('colour');
        $this->assertNull($need['blocked']);
        $this->assertEquals(540, $byColour[$o['black']]['confirmed_qty'], 'The colour way confirmed qty.');
        $this->assertEqualsWithDelta(0.4 * 540, $byColour[$o['black']]['required_qty'], 0.001, 'Sample consumption, without wastage.');
        $this->assertEqualsWithDelta(0.4 * 360, $byColour[$o['navy']]['required_qty'], 0.001);

        // Design gave grams: the requirement is still in KG.
        $g = $this->order(400, 'GM');
        $need = $this->getJson("/api/v1/merchandise/yarn/requirement/{$g['po_id']}", $this->as($merch))->json('data');
        $this->assertEqualsWithDelta(240, collect($need['lines'])->firstWhere('colour', $g['black'])['required_qty'], 0.001);

        // Nothing to work out before Design returns the consumption, or before the buyer confirms.
        $draft = $this->order(0.4, 'KG', 'Draft');
        $this->assertSame('no_consumption', $this->getJson("/api/v1/merchandise/yarn/requirement/{$draft['po_id']}", $this->as($merch))->json('data.blocked'));
        // An order entered from the buyer's PO carries the quantity as its order qty.
        $fromPo = $this->order(0.4, 'KG', 'Approved', 0);
        $need = $this->getJson("/api/v1/merchandise/yarn/requirement/{$fromPo['po_id']}", $this->as($merch))->json('data');
        $this->assertEquals(1000, $need['confirmed_qty']);
        $this->assertEqualsWithDelta(240, collect($need['lines'])->firstWhere('colour', $fromPo['black'])['required_qty'], 0.001);
        $this->postJson('/api/v1/merchandise/yarn/dyeing-orders', ['do_no' => 'DO-X'.$this->unique(), 'do_date' => '2026-01-20', 'supplier' => 'SIMCO TEST',
            'lines' => [['po_id' => $draft['po_id'], 'composition' => 'x', 'colour' => $draft['black'], 'order_qty' => 10]]], $this->as($merch))->assertStatus(422);
    }

    public function test_stages_4_to_9_each_by_their_own_department(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);
        ['token' => $qc] = $this->signIn('qc@linkin.ai', companyId: 1);
        $merchId = (int) DB::table('users')->where('email', 'merch@linkin.ai')->value('user_id');
        $po101 = $this->order();
        $po102 = $this->order();
        $need101 = $this->getJson("/api/v1/merchandise/yarn/requirement/{$po101['po_id']}", $this->as($merch))->json('data');
        $comp = $need101['lines'][0]['composition'];

        // Stage 4: the merchandiser places the dyeing order with the vendor.
        $doNo = 'DO-'.$this->unique();
        $order = ['do_no' => $doNo, 'do_date' => '2026-01-20', 'supplier' => 'SIMCO TEST', 'lines' => [
            ['po_id' => $po101['po_id'], 'composition' => $comp, 'colour' => $po101['black'], 'order_qty' => 240],
            ['po_id' => $po101['po_id'], 'composition' => $comp, 'colour' => $po101['navy'], 'order_qty' => 160],
            ['po_id' => $po102['po_id'], 'composition' => $comp, 'colour' => $po102['black'], 'order_qty' => 300],
        ]];
        $this->postJson('/api/v1/merchandise/yarn/dyeing-orders', $order, $this->as($yarn))->assertForbidden();
        $this->postJson('/api/v1/merchandise/yarn/dyeing-orders', $order, $this->as($merch))->assertCreated();
        $do = collect($this->getJson('/api/v1/merchandise/yarn/dyeing-orders?mine=1', $this->as($merch))->json('data'))->firstWhere('do_no', $doNo);
        $this->assertEqualsWithDelta(240, $do['lines'][0]['required_qty'], 0.001, 'The stage 3 figure travels with the dyeing order.');
        [$a, $b, $c] = array_column($do['lines'], 'id');

        // Stage 5: the vendor's PI, handed to the yarn controller. Another vendor's PI cannot use this dyeing order.
        $this->postJson('/api/v1/merchandise/yarn/pis', ['pi_no' => 'PI-W'.$this->unique(), 'supplier' => 'OTHER MILL', 'lines' => [['do_line_id' => $a, 'pi_qty' => 1]]], $this->as($merch))->assertStatus(422);
        $pi1 = 'PI-1'.$this->unique();
        $pi2 = 'PI-2'.$this->unique();
        $pi1Id = $this->postJson('/api/v1/merchandise/yarn/pis', ['pi_no' => $pi1, 'pi_date' => '2026-01-25', 'supplier' => 'SIMCO TEST',
            'lines' => [['do_line_id' => $a, 'pi_qty' => 100], ['do_line_id' => $c, 'pi_qty' => 300]]], $this->as($merch))->assertCreated()->json('data.pi_id');
        $pi2Id = $this->postJson('/api/v1/merchandise/yarn/pis', ['pi_no' => $pi2, 'supplier' => 'SIMCO TEST',
            'lines' => [['do_line_id' => $b, 'pi_qty' => 150]]], $this->as($merch))->assertCreated()->json('data.pi_id');
        $this->assertTrue(DB::table('notifications')->where('title', "PI handed over · {$pi1}")->whereNotNull('role_id')->exists(), 'The yarn controller is told.');

        $this->assertSame('Handed over', collect($this->getJson('/api/v1/yarn/flow/pis', $this->as($yarn))->json('data'))->firstWhere('id', $pi1Id)['state']);
        $lines = collect($this->getJson('/api/v1/yarn/flow/lines', $this->as($yarn))->json('data'));
        $l101 = $lines->where('pi_id', $pi1Id)->firstWhere('po_id', $po101['po_id']);
        $l102 = $lines->where('pi_id', $pi1Id)->firstWhere('po_id', $po102['po_id']);
        $lNavy = $lines->firstWhere('pi_id', $pi2Id);
        $delivery = ['receive_date' => '2026-01-30', 'supplier' => 'SIMCO TEST', 'challan_no' => 'CH-1', 'rows' => [
            ['line_id' => $l101['id'], 'qty' => 100, 'lot_no' => 'LOT-1'], ['line_id' => $l102['id'], 'qty' => 180], ['line_id' => $lNavy['id'], 'qty' => 150],
        ]];
        $this->postJson('/api/v1/yarn/flow/deliveries', $delivery, $this->as($yarn))->assertStatus(422);

        $this->postJson("/api/v1/yarn/flow/pis/{$pi1Id}/record", [], $this->as($merch))->assertForbidden();
        $this->postJson("/api/v1/yarn/flow/pis/{$pi1Id}/record", [], $this->as($yarn))->assertOk();
        $this->postJson("/api/v1/yarn/flow/pis/{$pi2Id}/record", [], $this->as($yarn))->assertOk();
        $this->assertTrue(DB::table('notifications')->where('user_id', $merchId)->where('title', "PI recorded · {$pi1}")->exists());

        // Stage 6: one delivery, two POs, two PIs, three allocation rows (rules B and C).
        $this->postJson('/api/v1/yarn/flow/deliveries', $delivery, $this->as($qc))->assertForbidden();
        $ref = $this->postJson('/api/v1/yarn/flow/deliveries', $delivery, $this->as($yarn))->assertCreated()->json('data.ref');
        $this->assertMatchesRegularExpression('/^DEL-\d{4}$/', $ref);
        $this->assertTrue(DB::table('notifications')->where('user_id', $merchId)->where('title', "Yarn arrived · {$ref}")->exists(), 'The merchandiser is informed.');
        $this->assertTrue(DB::table('notifications')->where('title', "Yarn to inspect · {$ref}")->exists(), 'QC is notified right after receipt.');

        $del = collect($this->getJson('/api/v1/quality/yarn/deliveries', $this->as($qc))->assertOk()->json('data'))->firstWhere('ref', $ref);
        $this->assertSame('Waiting for QC', $del['stage']);
        $this->assertCount(3, $del['rows']);
        $rowOf = collect($del['rows'])->keyBy('line_id');
        $report = fn (string $status, array $acc) => ['qc_date' => '2026-01-31', 'qc_status' => $status, 'remarks' => 'Shade checked', 'rows' => [
            ['row_id' => $rowOf[$l101['id']]['id'], 'inspected' => 100, 'accepted' => $acc[0], 'rejected' => 100 - $acc[0]],
            ['row_id' => $rowOf[$l102['id']]['id'], 'inspected' => 180, 'accepted' => $acc[1], 'rejected' => 180 - $acc[1]],
            ['row_id' => $rowOf[$lNavy['id']]['id'], 'inspected' => 150, 'accepted' => $acc[2], 'rejected' => 150 - $acc[2]],
        ]];

        // Stage 7: QC's report, per delivery, with the status QC gives it.
        $this->postJson("/api/v1/yarn/flow/deliveries/{$del['id']}/confirm", [], $this->as($yarn))->assertStatus(422);
        $this->postJson("/api/v1/quality/yarn/deliveries/{$del['id']}/qc", $report('Passed', [100, 180, 150]), $this->as($yarn))->assertForbidden();
        $partial = $report('Partially Accepted', [80, 180, 150]);
        $this->postJson("/api/v1/quality/yarn/deliveries/{$del['id']}/qc", ['rows' => array_slice($partial['rows'], 0, 2)] + $partial, $this->as($qc))->assertStatus(422);
        $over = $partial;
        $over['rows'][0]['inspected'] = 101;
        $this->postJson("/api/v1/quality/yarn/deliveries/{$del['id']}/qc", $over, $this->as($qc))->assertStatus(422);
        $this->postJson("/api/v1/quality/yarn/deliveries/{$del['id']}/qc", $partial, $this->as($qc))->assertOk()->assertJsonPath('data.rev', 1);
        $this->assertEquals(0, collect($this->getJson('/api/v1/yarn/flow/lines', $this->as($yarn))->json('data'))->firstWhere('id', $l101['id'])['accepted'], 'Not inventory until confirmed.');

        // Stage 8: the controller confirms; the merchandiser gets the qty and the QC status.
        $this->postJson("/api/v1/yarn/flow/deliveries/{$del['id']}/confirm", [], $this->as($yarn))->assertOk();
        $this->assertTrue(DB::table('notifications')->where('user_id', $merchId)->where('title', "Final qty · {$ref}")
            ->where('message', 'like', 'QC status Partially Accepted%final accepted 80, rejected 20 KG%')->exists());

        // A re-inspection is a new revision; the received qty and rev 1 stay.
        $this->postJson("/api/v1/quality/yarn/deliveries/{$del['id']}/qc", $report('Partially Accepted', [90, 180, 150]), $this->as($qc))->assertOk()->assertJsonPath('data.rev', 2);
        $this->assertEquals(80, collect($this->getJson('/api/v1/yarn/flow/lines', $this->as($yarn))->json('data'))->firstWhere('id', $l101['id'])['accepted']);
        $this->postJson("/api/v1/yarn/flow/deliveries/{$del['id']}/confirm", [], $this->as($yarn))->assertOk()->assertJsonPath('data.rev', 2);
        $this->assertSame(2, DB::table('yarn_qc_reports')->where('delivery_id', $del['id'])->count());
        $this->assertSame(100.0, (float) DB::table('yarn_delivery_rows')->where('row_id', $rowOf[$l101['id']]['id'])->value('received_qty'));

        // Rule A: the rest of PI-1 arrives later under its own Delivery Ref.
        $ref2 = $this->postJson('/api/v1/yarn/flow/deliveries', ['receive_date' => '2026-02-05', 'supplier' => 'SIMCO TEST',
            'rows' => [['line_id' => $l102['id'], 'qty' => 120]]], $this->as($yarn))->assertCreated()->json('data.ref');
        $this->assertNotSame($ref, $ref2);

        // Stage 9: the five figures, kept apart.
        $pi = collect($this->getJson('/api/v1/merchandise/yarn/pis?mine=1', $this->as($merch))->json('data'))->firstWhere('id', $pi1Id);
        $this->assertSame('Delivered', $pi['state']);
        $line = collect($pi['lines'])->firstWhere('id', $l102['id']);
        $this->assertEquals(300, $line['pi_qty']);
        $this->assertEquals(300, $line['received']);
        $this->assertEquals(180, $line['accepted'], 'Only the confirmed QC-accepted qty.');
        $this->assertEquals(0, $line['outstanding'], 'PI qty − total received.');
        $line = collect($pi['lines'])->firstWhere('id', $l101['id']);
        $this->assertEquals(90, $line['accepted']);
        $this->assertEquals(10, $line['rejected']);
    }

    public function test_consumption_asked_by_style_serves_every_order_of_that_style(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        ['token' => $other] = $this->signIn('merch@linkin.ai', companyId: 2);

        // Asked for as soon as the style is fixed — no order needed.
        $styleId = $this->makeStyle();
        $sheet = $this->postJson('/api/v1/design-requests', ['style_id' => $styleId, 'remarks' => 'Style confirmed'], $this->as($merch))
            ->assertCreated()->json('data');
        $this->assertSame('style', $sheet['for']);
        $this->assertNull($sheet['po_id']);
        $this->postJson('/api/v1/design-requests', ['style_id' => $styleId], $this->as($merch))->assertStatus(409);
        $this->getJson("/api/v1/design-requests/{$sheet['id']}", $this->as($other))->assertNotFound();

        // Design answers by composition and colour, with the unit; merchandising approves.
        $this->putJson("/api/v1/design-requests/{$sheet['id']}/lines", ['lines' => [[
            'material_id' => DB::table('materials')->where('material_category', 'Yarn')->value('material_id'),
            'uom_id' => DB::table('units_of_measure')->where('uom_code', 'KG')->value('uom_id'),
            'consumption_per_unit' => 0.5, 'yarn_count' => '2/28',
        ]]], $this->as($design))->assertOk();
        $this->postJson("/api/v1/design-requests/{$sheet['id']}/submit", [], $this->as($design))->assertOk();
        $this->postJson("/api/v1/design-requests/{$sheet['id']}/approve", [], $this->as($merch))->assertOk();

        // The order comes afterwards: its requirement uses the style's sheet.
        $poId = DB::table('purchase_orders')->insertGetId([
            'company_id' => 1, 'po_number' => 'YS-'.$this->unique(), 'style_id' => $styleId, 'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'), 'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id'),
            'order_qty' => 800, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $need = $this->getJson("/api/v1/merchandise/yarn/requirement/{$poId}", $this->as($merch))->assertOk()->json('data');
        $this->assertNull($need['blocked']);
        $this->assertEqualsWithDelta(400, $need['lines'][0]['required_qty'], 0.001, 'Consumption × order qty.');
        // A second request for this order is refused: the style's sheet already covers it.
        $this->postJson('/api/v1/design-requests', ['po_id' => $poId], $this->as($merch))->assertStatus(409);

        // The PI goes to the yarn controller with its details and file.
        $comp = $need['lines'][0]['composition'];
        $doNo = 'DO-S'.$this->unique();
        $this->postJson('/api/v1/merchandise/yarn/dyeing-orders', ['do_no' => $doNo, 'do_date' => '2026-02-01', 'supplier' => 'SIMCO TEST',
            'lines' => [['po_id' => $poId, 'composition' => $comp, 'colour' => $need['lines'][0]['colour'], 'order_qty' => 400]]], $this->as($merch))->assertCreated();
        $doLine = collect($this->getJson('/api/v1/merchandise/yarn/dyeing-orders?mine=1', $this->as($merch))->json('data'))->firstWhere('do_no', $doNo)['lines'][0]['id'];
        \Illuminate\Support\Facades\Storage::fake(config('erp.attachment_disk', 'local'));
        $piNo = 'PI-S'.$this->unique();
        $piId = $this->post('/api/v1/merchandise/yarn/pis', [
            'pi_no' => $piNo, 'supplier' => 'SIMCO TEST', 'expected_date' => '2026-02-20',
            'file' => \Illuminate\Http\UploadedFile::fake()->create('pi.pdf', 40, 'application/pdf'),
            'lines' => [['do_line_id' => $doLine, 'pi_qty' => 400]],
        ], $this->as($merch) + ['Accept' => 'application/json'])->assertCreated()->json('data.pi_id');

        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);
        $pi = collect($this->getJson('/api/v1/yarn/flow/pis', $this->as($yarn))->json('data'))->firstWhere('id', $piId);
        $this->assertSame('2026-02-20', $pi['expected_date']);
        $this->assertTrue($pi['has_file']);
        $line = $pi['lines'][0];
        $this->assertEquals(800, $line['order_qty']);
        $this->assertEqualsWithDelta(0.5, $line['sample_consumption'], 0.0001);
        $this->assertSame('KG', $line['unit']);
        $this->assertEqualsWithDelta(400, $line['required_qty'], 0.001);
        $this->get("/api/v1/yarn/flow/pis/{$piId}/file", $this->as($yarn))->assertOk();
        $this->assertTrue(DB::table('notifications')->where('title', "PI handed over · {$piNo}")->where('message', 'like', '%Expected delivery 20 Feb 2026%')->exists());
    }
}
