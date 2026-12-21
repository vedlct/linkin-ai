<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ConsumptionHandoverTest extends TestCase
{
    public function test_design_submits_a_combo_without_selecting_catalog_materials(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        $id = $this->postJson('/api/v1/design-requests', ['style_id' => $this->makeStyle()], $this->as($merch))
            ->assertCreated()->json('data.id');
        $line = ['combo_name' => 'Combo 01', 'yarn_colour_name' => 'Silver Mink', 'yarn_colour_code' => 'A'];
        $this->putJson("/api/v1/design-requests/{$id}/lines", ['lines' => [
            $line + ['yarn_composition' => 'Recycled Polyester Blend', 'consumption_per_unit' => 4.06 / 12],
            $line + ['yarn_composition' => '100% Nylon 2/70D', 'consumption_per_unit' => 0.11 / 12],
        ]], $this->as($design))->assertOk();
        $this->postJson("/api/v1/design-requests/{$id}/submit", [], $this->as($design))
            ->assertOk()->assertJsonCount(2, 'data.lines')->assertJsonPath('data.lines.0.uom', 'LBS');
    }

    public function test_individual_colour_quantities_reach_yarn_without_double_counting_combo_pieces(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        $sheet = $this->sheet($merch, $design, [[
            'combo_name' => 'Silver combo',
            'yarn_colour_name' => 'Birch',
            'consumption_per_unit' => 2.44 / 12,
            'wastage_pct' => 12,
        ]]);
        $lines = collect($sheet['lines'])->keyBy('yarn_colour_name');
        $silver = 'line:'.$lines['Silver Mink']['id'];
        $birch = 'line:'.$lines['Birch']['id'];
        $url = '/api/v1/design-requests/'.$sheet['id'];
        $po = ['po_number' => 'ROW-QTY-PO'];
        $this->putJson($url.'/breakdowns', $po + ['quantities' => [$silver => 1071]], $this->as($merch))
            ->assertOk();
        $this->postJson($url.'/send-to-yarn', $po, $this->as($merch))->assertStatus(422);
        $this->putJson($url.'/breakdowns', $po + ['quantities' => [$silver => 1071, $birch => 900]], $this->as($merch))
            ->assertOk()->assertJsonPath("data.quantities.{$birch}", 900);
        $handover = $this->postJson($url.'/send-to-yarn', $po, $this->as($merch))
            ->assertCreated()->assertJsonPath('data.snapshot.pieces', 1071)->json('data');
        $received = collect($handover['snapshot']['lines'])->keyBy('colour');
        $this->assertSame(1071, $received['Silver Mink']['pieces']);
        $this->assertSame(900, $received['Birch']['pieces']);
        $this->assertEqualsWithDelta(204.96, $received['Birch']['gross_lbs'], 0.0001);
    }

    public function test_yarn_can_share_the_inventory_report_directly(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);
        $sheet = $this->sheet($merch, $design);
        $po = ['po_number' => 'DIRECT-INVENTORY'];
        $request = '/api/v1/design-requests/'.$sheet['id'];
        $this->putJson($request.'/breakdowns', $po + ['quantities' => ['combo:silver combo' => 1000]], $this->as($merch))->assertOk();
        $this->putJson($request.'/breakdowns', $po + ['quantities' => ['combo:silver combo' => 1071]], $this->as($merch))->assertOk();
        $id = $this->postJson($request.'/send-to-yarn', $po, $this->as($merch))->assertCreated()->json('data.id');
        $share = '/api/v1/consumption-handovers/'.$id.'/share';
        $report = ['inventory' => [
            'version' => 0,
            'columns' => [['date' => '2026-07-05', 'kind' => 'receipt']],
            'rows' => [['source_item_id' => $sheet['lines'][0]['id'], 'quantities' => [240]]],
        ]];
        $this->postJson($share, $report, $this->as($merch))->assertForbidden();
        $blank = $report;
        $blank['inventory']['rows'][0]['quantities'] = [null];
        $this->postJson($share, $blank, $this->as($yarn))->assertStatus(422);
        $draft = $report['inventory'];
        $draft['rows'][0]['quantities'] = [230];
        $this->putJson('/api/v1/consumption-handovers/'.$id.'/inventory', $draft, $this->as($yarn))->assertOk();
        $report['inventory']['version'] = 1;
        $this->postJson($share, $report, $this->as($yarn))->assertOk()
            ->assertJsonPath('data.stage', 'Shared final')->assertJsonPath('data.qc_result', null)
            ->assertJsonPath('data.inventory.rows.0.quantities.0', 240);
        $this->postJson($share, $report, $this->as($yarn))->assertStatus(409);
        $reports = $this->getJson('/api/v1/consumption-handovers?shared_inventory=1', $this->as($merch))->assertOk()->json('data');
        $this->assertSame(240, collect($reports)->firstWhere('id', $id)['inventory']['rows'][0]['quantities'][0]);
        $actors = DB::table('users')->whereIn('email', ['merch@linkin.ai', 'design@linkin.ai', 'yarn@linkin.ai'])->pluck('user_id', 'email');
        foreach ([
            ['design_consumption_requests', $sheet['id'], 'requested', 'merch@linkin.ai'],
            ['design_consumption_requests', $sheet['id'], 'design_saved', 'design@linkin.ai'],
            ['design_consumption_requests', $sheet['id'], 'design_submitted', 'design@linkin.ai'],
            ['design_consumption_requests', $sheet['id'], 'breakdown_saved', 'merch@linkin.ai'],
            ['consumption_handovers', $id, 'sent_to_yarn', 'merch@linkin.ai'],
            ['consumption_handovers', $id, 'inventory_saved', 'yarn@linkin.ai'],
            ['consumption_handovers', $id, 'shared_with_merchandising', 'yarn@linkin.ai'],
        ] as [$entity, $entityId, $event, $email]) {
            $this->assertDatabaseHas('audit_logs', [
                'entity_type' => $entity, 'entity_id' => $entityId, 'changed_by' => $actors[$email],
                'company_id' => 1, 'new_values->event' => $event,
            ]);
        }
        $edit = DB::table('audit_logs')->where('entity_type', 'design_consumption_requests')
            ->where('entity_id', $sheet['id'])->where('action', 'update')
            ->where('new_values->event', 'breakdown_saved')->first();
        $this->assertSame(1000, json_decode($edit->old_values, true)['quantities']['combo:silver combo']);
        $this->assertSame(1071, json_decode($edit->new_values, true)['quantities']['combo:silver combo']);
    }

    public function test_renamed_combo_keeps_the_merchandiser_breakdown(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        $sheet = $this->sheet($merch, $design, approve: false);
        $line = $sheet['lines'][0];
        $url = '/api/v1/design-requests/'.$sheet['id'];
        $this->putJson($url.'/breakdowns', [
            'po_number' => 'RENAME-COMBO',
            'quantities' => ['combo:silver combo' => 75],
            'suppliers' => [(string) $line['id'] => 'Supplier A'],
        ], $this->as($merch))->assertOk();
        $this->postJson($url.'/reject', ['reason' => 'Rename the combo'], $this->as($merch))->assertOk();

        $replacement = ['source_item_id' => $line['id'], 'combo_name' => 'Spring Stripe'] + $line;
        $this->putJson($url.'/lines', ['lines' => [$replacement]], $this->as($design))->assertOk();
        $updated = $this->postJson($url.'/submit', [], $this->as($design))->assertOk()
            ->assertJsonPath('data.lines.0.combo_name', 'Spring Stripe')
            ->assertJsonPath('data.lines.0.quantity_key', 'combo:spring stripe')->json('data.lines.0.id');
        $this->getJson($url.'/breakdowns', $this->as($merch))->assertOk()
            ->assertJsonPath('data.0.quantities.line:'.$updated, 75)
            ->assertJsonPath('data.0.suppliers.'.$updated, 'Supplier A');
    }

    private function sheet(string $merch, string $design, array $extraLines = [], bool $approve = true): array
    {
        $style = $this->makeStyle();
        $id = $this->postJson('/api/v1/design-requests', ['style_id' => $style], $this->as($merch))
            ->assertCreated()->json('data.id');
        $this->putJson("/api/v1/design-requests/{$id}/lines", ['lines' => [[
            'material_id' => DB::table('materials')->where('material_category', 'Yarn')->value('material_id'),
            'uom_id' => DB::table('units_of_measure')->where('uom_code', 'LBS')->value('uom_id'),
            'combo_name' => 'Silver combo', 'yarn_colour_name' => 'Silver Mink',
            'yarn_composition' => '65% Recycled Polyester', 'yarn_count' => '1/12 Nm',
            'consumption_per_unit' => 2.48 / 12, 'wastage_pct' => 10,
        ], ...$extraLines]], $this->as($design))->assertOk();
        $sheet = $this->postJson("/api/v1/design-requests/{$id}/submit", [], $this->as($design))->assertOk()->json('data');
        if ($approve) {
            $this->postJson("/api/v1/design-requests/{$id}/approve", [], $this->as($merch))->assertOk();
        }

        return $sheet;
    }

    public function test_sheet_receipt_qc_and_final_share_with_accessories_and_security(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);
        ['token' => $qc] = $this->signIn('qc@linkin.ai', companyId: 1);
        $sheet = $this->sheet($merch, $design);
        $id = $sheet['id'];
        $send = "/api/v1/design-requests/{$id}/send-to-yarn";
        $this->postJson($send, ['po_number' => 'TEST-PO'], $this->as($design))->assertForbidden();
        $this->postJson($send, ['po_number' => 'TEST-PO'], $this->as($merch))->assertStatus(422);
        $this->putJson("/api/v1/design-requests/{$id}/breakdowns", [
            'po_number' => 'TEST-PO', 'quantities' => ['combo:silver combo' => 1071], 'suppliers' => [],
        ], $this->as($merch))->assertOk();
        $handover = $this->postJson($send, ['po_number' => 'TEST-PO'], $this->as($merch))->assertCreated()->json('data');
        $this->assertEqualsWithDelta(243.474, $handover['snapshot']['lines'][0]['gross_lbs'], 0.0001);
        $this->postJson($send, ['po_number' => 'TEST-PO'], $this->as($merch))->assertStatus(409);
        $url = '/api/v1/consumption-handovers/'.$handover['id'];
        $inventory = [
            'version' => 0,
            'columns' => [
                ['date' => '2026-07-05', 'kind' => 'receipt', 'reference' => 'DN-01'],
                ['date' => '2026-08-22', 'kind' => 'return', 'reference' => 'RT-01'],
            ],
            'rows' => [[
                'source_item_id' => $sheet['lines'][0]['id'], 'supplier' => 'AKIJ TEX',
                'quantities' => [240, -5], 'remarks' => 'Returned to supplier',
            ]],
        ];
        $this->putJson($url.'/inventory', $inventory, $this->as($merch))->assertForbidden();
        $this->putJson($url.'/inventory', $inventory, $this->as($yarn))
            ->assertOk()->assertJsonPath('data.inventory.version', 1);
        $this->putJson($url.'/inventory', $inventory, $this->as($yarn))->assertStatus(409);
        $sharedReports = '/api/v1/consumption-handovers?shared_inventory=1';
        $listed = $this->getJson($sharedReports, $this->as($merch))->assertOk()->json('data');
        $this->assertNull(collect($listed)->firstWhere('id', $handover['id']));
        $rows = [
            ['source_item_id' => $sheet['lines'][0]['id'], 'category' => 'Yarn', 'name' => 'Silver Mink', 'unit' => 'LBS', 'received' => 240],
            ['category' => 'Accessory', 'name' => 'Buttons', 'unit' => 'PCS', 'received' => 500],
        ];
        $this->postJson($url.'/receive', ['rows' => $rows], $this->as($merch))->assertForbidden();
        $forged = $rows;
        $forged[0]['source_item_id'] = 999999999;
        $this->postJson($url.'/receive', ['rows' => $forged], $this->as($yarn))->assertStatus(422);
        $wrongUnit = $rows;
        $wrongUnit[0]['unit'] = 'PCS';
        $this->postJson($url.'/receive', ['rows' => $wrongUnit], $this->as($yarn))->assertStatus(422);
        $this->postJson($url.'/share', [], $this->as($yarn))->assertStatus(422);
        $inventory['version'] = 1;
        $received = $this->postJson($url.'/receive', ['rows' => $rows, 'inventory' => $inventory], $this->as($yarn))
            ->assertOk()->assertJsonPath('data.inventory.version', 2)->json('data');
        $this->assertSame('With QC', $received['stage']);
        $invalid = ['status' => 'Pass', 'rows' => [
            ['index' => 0, 'accepted' => 241, 'rejected' => 0],
            ['index' => 1, 'accepted' => 500, 'rejected' => 0],
        ]];
        $this->postJson($url.'/qc', $invalid, $this->as($qc))->assertStatus(422);
        $this->postJson($url.'/qc', $invalid, $this->as($yarn))->assertForbidden();
        $valid = ['status' => 'Conditional', 'remarks' => 'Colour test completed', 'rows' => [
            ['index' => 0, 'accepted' => 235, 'rejected' => 5],
            ['index' => 1, 'accepted' => 495, 'rejected' => 5],
        ]];
        $this->postJson($url.'/qc', $valid, $this->as($qc))->assertOk()->assertJsonPath('data.stage', 'QC Complete');
        $this->postJson($url.'/share', ['inventory_version' => 1], $this->as($yarn))->assertStatus(409);
        $this->postJson($url.'/share', ['inventory_version' => 2], $this->as($yarn))
            ->assertOk()->assertJsonPath('data.stage', 'Shared final');
        $listed = $this->getJson($sharedReports, $this->as($merch))->assertOk()->json('data');
        $shared = collect($listed)->firstWhere('id', $handover['id']);
        $this->assertSame(-5, $shared['inventory']['rows'][0]['quantities'][1]);
        $this->putJson($url.'/inventory', $inventory, $this->as($yarn))->assertStatus(409);
        $this->getJson('/api/v1/consumption-handovers', $this->as($merch))->assertOk();
        $this->postJson($url.'/receive', ['rows' => $rows], $this->as($yarn))->assertStatus(409);
        $this->putJson("/api/v1/design-requests/{$id}/breakdowns", [
            'po_number' => 'TEST-PO', 'quantities' => ['combo:silver combo' => 1],
        ], $this->as($merch))->assertStatus(409);

        ['token' => $other] = $this->signIn('yarn@linkin.ai', companyId: 2);
        $this->postJson($url.'/share', [], $this->as($other))->assertNotFound();
        $this->getJson('/api/v1/consumption-handovers', $this->as($other))->assertOk()->assertJsonCount(0, 'data');
    }
}
