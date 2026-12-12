<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ConsumptionHandoverTest extends TestCase
{
    private function sheet(string $merch, string $design): array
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
        ]]], $this->as($design))->assertOk();
        $sheet = $this->postJson("/api/v1/design-requests/{$id}/submit", [], $this->as($design))->assertOk()->json('data');
        $this->postJson("/api/v1/design-requests/{$id}/approve", [], $this->as($merch))->assertOk();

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
        $received = $this->postJson($url.'/receive', ['rows' => $rows], $this->as($yarn))->assertOk()->json('data');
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
        $this->postJson($url.'/share', [], $this->as($yarn))->assertOk()->assertJsonPath('data.stage', 'Shared final');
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
