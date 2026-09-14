<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The inspection register.
 *
 * One rule runs through all of this and is the reason the module exists at all:
 * **an inspector records findings, not conclusions.** The verdict is worked out
 * by the database from the counts and the defect lines against the checkpoint's
 * acceptable limits. If it could be typed, a lot could be passed that the
 * numbers say should fail — and the shipment gate that reads the verdict would
 * be a matter of who was typing.
 *
 * The other half is what happens after a failure: it can be inspected again,
 * which supersedes it, or released on concession, which records who decided the
 * goods would ship anyway. Both are on the record; neither is a quiet edit.
 */
class QualityInspectionTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('qc@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------ the verdict is derived

    public function test_a_clean_lot_passes(): void
    {
        $inspection = $this->openInspection(['inspected_qty' => 500, 'passed_qty' => 500]);

        $decided = $this->decide($inspection['id']);

        $this->assertSame('Passed', $decided['verdict']);
        $this->assertSame('Within AQL', $decided['aql_result']);
    }

    public function test_one_critical_defect_fails_the_lot_whatever_the_limits_say(): void
    {
        $inspection = $this->openInspection([
            'inspected_qty' => 1000,
            'passed_qty' => 999,
            'rejected_qty' => 1,
        ]);

        $this->recordDefects($inspection['id'], [
            ['defect_type_id' => $this->defectOfSeverity('Critical'), 'defect_qty' => 1],
        ]);

        $decided = $this->decide($inspection['id']);

        $this->assertSame(
            'Failed',
            $decided['verdict'],
            'One critical fault in a thousand is still a critical fault.'
        );
        $this->assertSame('Exceeds AQL', $decided['aql_result']);
        $this->assertNotEmpty($decided['rejection_reason'], 'The refusal says what the figures were.');
    }

    public function test_majors_within_the_limit_pass(): void
    {
        // 2 majors in 1,000 is 0.2%, well inside the 2.5% default.
        $inspection = $this->openInspection(['inspected_qty' => 1000, 'passed_qty' => 998]);

        $this->recordDefects($inspection['id'], [
            ['defect_type_id' => $this->defectOfSeverity('Major'), 'defect_qty' => 2],
        ]);

        $this->assertSame('Passed', $this->decide($inspection['id'])['verdict']);
    }

    public function test_majors_over_the_limit_fail(): void
    {
        // 60 majors in 1,000 is 6%, over the 2.5% default.
        $inspection = $this->openInspection(['inspected_qty' => 1000, 'rejected_qty' => 60]);

        $this->recordDefects($inspection['id'], [
            ['defect_type_id' => $this->defectOfSeverity('Major'), 'defect_qty' => 60],
        ]);

        $this->assertSame('Failed', $this->decide($inspection['id'])['verdict']);
    }

    public function test_a_lot_with_rework_passes_with_rework(): void
    {
        $inspection = $this->openInspection([
            'inspected_qty' => 500,
            'passed_qty' => 480,
            'rework_qty' => 20,
        ]);

        $this->assertSame('Passed With Rework', $this->decide($inspection['id'])['verdict']);
    }

    public function test_the_severity_counts_follow_the_findings(): void
    {
        $inspection = $this->openInspection(['inspected_qty' => 400]);

        $this->recordDefects($inspection['id'], [
            ['defect_type_id' => $this->defectOfSeverity('Major'), 'defect_qty' => 3],
            ['defect_type_id' => $this->defectOfSeverity('Minor'), 'defect_qty' => 5],
        ]);

        $row = DB::table('qc_inspections')->where('inspection_id', $inspection['id'])->first();

        $this->assertSame(3, (int) $row->major_count, 'Kept by a trigger, never typed.');
        $this->assertSame(5, (int) $row->minor_count);
        $this->assertSame(0, (int) $row->critical_count);
    }

    public function test_the_defect_rate_is_generated_from_the_counts(): void
    {
        $inspection = $this->openInspection(['inspected_qty' => 200, 'rejected_qty' => 10]);

        $this->assertEquals(5, $inspection['defect_rate_pct'], '10 of 200 is 5%.');
    }

    // -------------------------------------------------------- what it refuses

    public function test_more_cannot_be_inspected_than_the_lot_holds(): void
    {
        $response = $this->postJson('/api/v1/inspections', $this->payload([
            'lot_qty' => 100,
            'inspected_qty' => 400,
        ]), $this->as($this->token));

        $this->assertRefused(
            $response,
            'inspected_exceeds_lot',
            'The defect rate is worked out from these two figures.'
        );
    }

    public function test_an_inspection_must_say_what_it_is_of(): void
    {
        $payload = $this->payload();
        unset($payload['progress_id']);

        $response = $this->postJson('/api/v1/inspections', $payload, $this->as($this->token));

        $this->assertRefused(
            $response,
            'subject_required',
            'A finding against nothing in particular cannot be reported on.'
        );
    }

    public function test_findings_cannot_be_added_after_the_verdict(): void
    {
        $inspection = $this->openInspection(['inspected_qty' => 300]);
        $this->decide($inspection['id']);

        $response = $this->putJson("/api/v1/inspections/{$inspection['id']}/defects", [
            'defects' => [
                ['defect_type_id' => $this->defectOfSeverity('Major'), 'defect_qty' => 40],
            ],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'inspection_decided',
            'That would change a verdict somebody has already acted on.'
        );
    }

    public function test_a_merchandiser_cannot_open_the_register(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/inspections', $this->as($merch))->assertForbidden();
    }

    // ----------------------------------------------- failure, and what follows

    public function test_a_failed_lot_can_be_inspected_again(): void
    {
        $failed = $this->failedInspection();

        $again = $this->postJson("/api/v1/inspections/{$failed['id']}/reinspect", [
            'inspected_qty' => 1000,
            'passed_qty' => 1000,
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->assertSame($failed['id'], $again['supersedes']['id']);
        $this->assertSame(2, $again['attempt_no']);

        $this->assertSame('Passed', $this->decide($again['id'])['verdict']);
    }

    public function test_a_re_inspection_that_passes_clears_the_failure(): void
    {
        $failed = $this->failedInspection();

        $this->assertTrue(
            $this->standingFailures()->contains('id', $failed['id']),
            'While it stands, the shipment gate will refuse on it.'
        );

        $again = $this->postJson("/api/v1/inspections/{$failed['id']}/reinspect", [
            'inspected_qty' => 1000,
            'passed_qty' => 1000,
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->decide($again['id']);

        $this->assertFalse(
            $this->standingFailures()->contains('id', $failed['id']),
            'A later inspection that passed clears the one it superseded.'
        );
    }

    public function test_shipping_against_a_failure_is_a_concession_with_a_reason(): void
    {
        $failed = $this->failedInspection();

        $conceded = $this->postJson("/api/v1/inspections/{$failed['id']}/concede", [
            'reason' => 'Buyer accepted the shade variance in writing on 3 September.',
        ], $this->as($this->token))->assertOk()->json('data');

        $this->assertNotNull($conceded['conceded_by'], 'A concession names who decided.');
        $this->assertStringContainsString('Concession', $conceded['remarks']);

        $this->assertFalse(
            $this->standingFailures()->contains('id', $failed['id']),
            'A recorded concession is what lets the shipment go.'
        );
    }

    public function test_a_concession_cannot_be_given_twice(): void
    {
        $failed = $this->failedInspection();

        $this->postJson("/api/v1/inspections/{$failed['id']}/concede", [
            'reason' => 'Accepted by the buyer.',
        ], $this->as($this->token))->assertOk();

        $response = $this->postJson("/api/v1/inspections/{$failed['id']}/concede", [
            'reason' => 'Accepted again.',
        ], $this->as($this->token));

        $this->assertRefused($response, 'already_conceded', 'Once is the decision.');
    }

    public function test_a_lot_that_passed_is_not_conceded(): void
    {
        $inspection = $this->openInspection(['inspected_qty' => 100, 'passed_qty' => 100]);
        $this->decide($inspection['id']);

        $response = $this->postJson("/api/v1/inspections/{$inspection['id']}/concede", [
            'reason' => 'No need.',
        ], $this->as($this->token));

        $this->assertRefused($response, 'not_failed', 'There is nothing to concede.');
    }

    // ------------------------------------------------------------- reporting

    public function test_the_defect_analysis_attributes_a_fault_to_the_floor_that_caused_it(): void
    {
        $inspection = $this->openInspection(['inspected_qty' => 500, 'rejected_qty' => 12]);

        $knitting = (int) DB::table('production_stages')->where('stage_code', 'Knitting')->value('prod_stage_id');
        $type = $this->defectOfSeverity('Major');

        $this->recordDefects($inspection['id'], [
            [
                'defect_type_id' => $type,
                'defect_qty' => 12,
                // Found at finishing, caused at knitting.
                'responsible_stage_id' => $knitting,
            ],
        ]);

        $code = DB::table('defect_types')->where('defect_type_id', $type)->value('defect_code');

        // The analysis groups by fault and by the floor it is attributed to, so
        // one defect code can appear on several rows — earlier tests record the
        // same fault with no floor against it. The row this test is about is the
        // one attributed to knitting.
        $row = collect(
            $this->getJson('/api/v1/inspections/defect-analysis', $this->as($this->token))
                ->assertOk()->json('data')
        )->first(fn ($r) => $r['code'] === $code && $r['responsible_stage'] === 'Knitting');

        $this->assertNotNull($row, 'A fault found at finishing but caused at knitting is knitting’s.');
        $this->assertGreaterThanOrEqual(12, $row['quantity']);
    }

    public function test_the_summary_counts_what_is_blocking_a_shipment(): void
    {
        $before = $this->getJson('/api/v1/inspections/summary', $this->as($this->token))
            ->assertOk()->json('data.standing_failures');

        $this->failedInspection();

        $after = $this->getJson('/api/v1/inspections/summary', $this->as($this->token))
            ->assertOk()->json('data.standing_failures');

        $this->assertSame($before + 1, $after);
    }

    public function test_the_vocabulary_is_offered_to_the_inspector(): void
    {
        $reference = $this->getJson('/api/v1/inspections/reference', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertNotEmpty($reference['defect_types'], 'A defect is a code, not free text.');
        $this->assertNotEmpty($reference['checkpoints']);
    }

    // ---------------------------------------------------------- fixtures

    /** @return array<string, mixed> */
    private function payload(array $overrides = []): array
    {
        return array_merge([
            'inspection_stage' => 'End-Line',
            'subject_type' => 'production_output',
            'progress_id' => $this->aProgressSheet(),
            'lot_qty' => 1000,
            'inspected_qty' => 1000,
        ], $overrides);
    }

    /** @return array<string, mixed> */
    private function openInspection(array $overrides = []): array
    {
        return $this->postJson('/api/v1/inspections', $this->payload($overrides), $this->as($this->token))
            ->assertCreated()
            ->json('data');
    }

    /** @return array<string, mixed> */
    private function decide(int $id): array
    {
        return $this->postJson("/api/v1/inspections/{$id}/decide", [], $this->as($this->token))
            ->assertOk()
            ->json('data');
    }

    private function recordDefects(int $id, array $defects): void
    {
        $this->putJson("/api/v1/inspections/{$id}/defects", ['defects' => $defects], $this->as($this->token))
            ->assertOk();
    }

    /** A lot that has failed and whose failure still stands. */
    private function failedInspection(): array
    {
        $inspection = $this->openInspection(['inspected_qty' => 1000, 'rejected_qty' => 80]);

        $this->recordDefects($inspection['id'], [
            ['defect_type_id' => $this->defectOfSeverity('Critical'), 'defect_qty' => 2],
        ]);

        $decided = $this->decide($inspection['id']);

        $this->assertSame('Failed', $decided['verdict']);

        return $decided;
    }

    private function standingFailures(): \Illuminate\Support\Collection
    {
        return collect(
            $this->getJson('/api/v1/inspections?standing_failures=1', $this->as($this->token))
                ->assertOk()->json('data')
        );
    }

    private function defectOfSeverity(string $severity): int
    {
        $id = DB::table('defect_types')->where('severity', $severity)->where('is_active', 1)->value('defect_type_id');

        $this->assertNotNull($id, "The reference data should carry a {$severity} defect type.");

        return (int) $id;
    }

    /**
     * A day's output to inspect. Created rather than found, so the test does
     * not depend on the demo data or on another test's leftovers.
     */
    private function aProgressSheet(): int
    {
        $poId = (int) DB::table('purchase_orders')->orderBy('po_id')->value('po_id');
        $stageId = (int) DB::table('production_stages')->where('stage_code', 'Finishing')->value('prod_stage_id');

        $day = \Carbon\CarbonImmutable::parse('2027-01-01');

        while (DB::table('production_progress')
            ->where('po_id', $poId)
            ->where('prod_stage_id', $stageId)
            ->where('production_date', $day->toDateString())
            ->where('shift', 'General')
            ->exists()
        ) {
            $day = $day->addDay();
        }

        return DB::table('production_progress')->insertGetId([
            'po_id' => $poId,
            'prod_stage_id' => $stageId,
            'production_date' => $day->toDateString(),
            'shift' => 'General',
            'produced_qty' => 1000,
            'rejected_qty' => 0,
            'rework_qty' => 0,
        ]);
    }
}
