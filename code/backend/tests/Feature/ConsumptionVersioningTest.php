<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Consumption versioning.
 *
 * The rule under test is that exactly one version of a style's consumption is
 * current at any moment. Two current versions would silently produce two
 * different material requirements for the same order — a wrong yarn purchase
 * nobody would notice until the shortfall appeared on the knitting floor.
 *
 * Each test raises its own style, so nothing here depends on the demo data
 * staying as it was or on the order tests happen to run in.
 */
class ConsumptionVersioningTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('design@linkin.ai', companyId: 1);
    }

    public function test_the_first_version_can_be_raised_for_a_style_that_has_none(): void
    {
        $styleId = $this->makeStyle();

        $response = $this->postJson('/api/v1/consumptions', [
            'style_id' => $styleId,
            'reason' => 'First sheet for this style.',
        ], $this->as($this->token));

        $response->assertCreated()
            ->assertJsonPath('data.version_no', 1)
            ->assertJsonPath('data.is_current', true);
    }

    public function test_raising_a_version_retires_the_previous_one(): void
    {
        ['style_id' => $styleId] = $this->makeStyleWithConsumption();

        $before = DB::table('style_consumptions')
            ->where('style_id', $styleId)->where('is_current', 1)->value('consumption_id');

        $new = $this->postJson('/api/v1/consumptions', [
            'style_id' => $styleId,
            'reason' => 'Yarn count changed after the fit sample.',
        ], $this->as($this->token))->assertCreated()->json('data.consumption_id');

        $this->assertNotSame($before, $new);

        $this->assertSame(
            1,
            DB::table('style_consumptions')->where('style_id', $styleId)->where('is_current', 1)->count(),
            'After superseding there must still be exactly one current version.'
        );

        $this->assertSame(
            $new,
            (int) DB::table('style_consumptions')
                ->where('style_id', $styleId)->where('is_current', 1)->value('consumption_id'),
            'The new version must be the current one.'
        );

        $this->assertNull(
            DB::table('style_consumptions')->where('consumption_id', $before)->value('is_current'),
            'The superseded version must no longer be current.'
        );
    }

    public function test_the_database_refuses_a_second_current_version(): void
    {
        ['style_id' => $styleId] = $this->makeStyleWithConsumption();

        $this->expectException(\Illuminate\Database\QueryException::class);

        // Forcing a second current version by hand, exactly as a careless
        // update or a second application would. The uniqueness rule must stop
        // it — this is the guarantee the whole design rests on.
        DB::table('style_consumptions')->insert([
            'company_id' => 1,
            'style_id' => $styleId,
            'version_no' => 999,
            'is_current' => 1,
            'status' => 'Draft',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_a_revision_must_state_its_reason(): void
    {
        $response = $this->postJson('/api/v1/consumptions', [
            'style_id' => $this->makeStyle(),
        ], $this->as($this->token));

        $response->assertStatus(422);
        $this->assertArrayHasKey('reason', $response->json('error.details'));
    }

    public function test_a_new_version_carries_the_previous_lines_forward(): void
    {
        ['style_id' => $styleId] = $this->makeStyleWithConsumption();

        $response = $this->postJson('/api/v1/consumptions', [
            'style_id' => $styleId,
            'reason' => 'Wastage revised.',
            'copy_lines' => true,
        ], $this->as($this->token))->assertCreated();

        $this->assertCount(
            1,
            $response->json('data.items'),
            'A revision usually changes one material, not all of them, so the lines come forward.'
        );
    }

    public function test_lines_can_be_left_behind_when_that_is_what_is_wanted(): void
    {
        ['style_id' => $styleId] = $this->makeStyleWithConsumption();

        $response = $this->postJson('/api/v1/consumptions', [
            'style_id' => $styleId,
            'reason' => 'Starting the sheet again from scratch.',
            'copy_lines' => false,
        ], $this->as($this->token))->assertCreated();

        $this->assertCount(0, $response->json('data.items'));
    }

    public function test_an_approved_version_cannot_have_its_lines_rewritten(): void
    {
        $styleId = $this->makeStyle();
        $materialId = DB::table('materials')->value('material_id');

        $created = $this->postJson('/api/v1/consumptions', [
            'style_id' => $styleId,
            'reason' => 'Testing the approval lock.',
        ], $this->as($this->token))->assertCreated()->json('data.consumption_id');

        $this->putJson("/api/v1/consumptions/{$created}/lines", [
            'lines' => [['material_id' => $materialId, 'consumption_per_unit' => 0.5, 'wastage_pct' => 5]],
        ], $this->as($this->token))->assertOk();

        $this->postJson("/api/v1/consumptions/{$created}/approve", [], $this->as($this->token))->assertOk();

        $response = $this->putJson("/api/v1/consumptions/{$created}/lines", [
            'lines' => [['material_id' => $materialId, 'consumption_per_unit' => 9.9]],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'version_approved',
            'Orders may already have been costed on an approved sheet; changing it would rewrite history.'
        );
    }

    public function test_gross_per_unit_is_computed_by_the_database(): void
    {
        $styleId = $this->makeStyle();
        $materialId = DB::table('materials')->value('material_id');

        $created = $this->postJson('/api/v1/consumptions', [
            'style_id' => $styleId,
            'reason' => 'Checking the computed column.',
        ], $this->as($this->token))->assertCreated()->json('data.consumption_id');

        $response = $this->putJson("/api/v1/consumptions/{$created}/lines", [
            'lines' => [[
                'material_id' => $materialId,
                'consumption_per_unit' => 1.0,
                'wastage_pct' => 10,
            ]],
        ], $this->as($this->token))->assertOk();

        $this->assertEqualsWithDelta(
            1.10,
            (float) $response->json('data.items.0.gross_per_unit'),
            0.0001,
            'Gross is consumption plus wastage, computed by the database so it cannot be typed over.'
        );
    }

    public function test_a_consumption_sheet_with_no_lines_cannot_be_approved(): void
    {
        $created = $this->postJson('/api/v1/consumptions', [
            'style_id' => $this->makeStyle(),
            'reason' => 'Empty on purpose.',
        ], $this->as($this->token))->assertCreated()->json('data.consumption_id');

        $this->assertRefused(
            $this->postJson("/api/v1/consumptions/{$created}/approve", [], $this->as($this->token)),
            'no_lines',
            'Nothing could be sourced from a sheet with no materials on it.'
        );
    }
}
