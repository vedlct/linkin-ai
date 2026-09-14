<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * What one garment takes, asked for and answered.
 *
 * Merchandising raises the request, Design fills it in and submits, and
 * merchandising approves it or sends it back. Three things are being protected:
 *
 *   A sheet sent back is not finished work. It returns to Design's queue
 *   exactly as a fresh request does, and a rejection without a reason tells
 *   Design to guess.
 *
 *   An approved sheet is not edited. Sourcing buys against these figures, so
 *   correcting one means a revision — and the approved revision stays exactly
 *   as it was, because "we ordered 4,200 kilos because it said 1.4" is an
 *   answer only while the sheet that said 1.4 still exists.
 *
 *   The gross figure is the database's, generated from the net and the wastage
 *   allowance. A sheet cannot state a total its own two numbers do not support.
 */
class DesignRequestTest extends TestCase
{
    private string $merchToken;

    private string $designToken;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $this->designToken] = $this->signIn('design@linkin.ai', companyId: 1);
    }

    // -------------------------------------------------------- the asking

    public function test_merchandising_asks_design_for_a_sheet(): void
    {
        $response = $this->postJson('/api/v1/design-requests', [
            'po_id' => $this->anOrder(),
            'remarks' => 'Winter cardigan, cable front.',
        ], $this->as($this->merchToken));

        $response->assertCreated();

        $this->assertSame('Draft', $response->json('data.status'));
        $this->assertSame(
            'With Design',
            $response->json('data.state'),
            'The queue reads in the words of whoever is waiting.'
        );
        $this->assertSame(1, $response->json('data.revision_no'));
    }

    public function test_asking_twice_does_not_get_an_answer_twice(): void
    {
        $poId = $this->anOrder();

        $this->postJson('/api/v1/design-requests', ['po_id' => $poId], $this->as($this->merchToken))
            ->assertCreated();

        $response = $this->postJson(
            '/api/v1/design-requests',
            ['po_id' => $poId],
            $this->as($this->merchToken)
        );

        $this->assertRefused(
            $response,
            'request_exists',
            'Two queues with the same job in both is not two answers.'
        );
    }

    public function test_design_cannot_raise_its_own_request(): void
    {
        $response = $this->postJson(
            '/api/v1/design-requests',
            ['po_id' => $this->anOrder()],
            $this->as($this->designToken)
        );

        $this->assertSame(
            'module_forbidden',
            $response->json('error.code'),
            'It is merchandising\'s order, and they answer for the figures.'
        );
    }

    // -------------------------------------------------------- the answering

    public function test_design_fills_in_what_a_garment_takes(): void
    {
        $id = $this->aRequest();
        $material = $this->aMaterial();

        $response = $this->putJson("/api/v1/design-requests/{$id}/lines", [
            'lines' => [
                [
                    'material_id' => $material['material_id'],
                    'uom_id' => $material['uom_id'],
                    'consumption_per_unit' => 0.42,
                    'wastage_pct' => 5,
                ],
            ],
        ], $this->as($this->designToken));

        $response->assertOk();

        $line = $response->json('data.lines.0');

        $this->assertEquals(0.42, $line['consumption_per_unit']);
        $this->assertEquals(
            0.441,
            $line['gross_per_unit'],
            'Generated from the net figure and the allowance, so the two cannot disagree.'
        );
    }

    public function test_the_sheet_says_what_the_whole_order_comes_to(): void
    {
        $id = $this->aRequest();
        $material = $this->aMaterial();

        $this->putJson("/api/v1/design-requests/{$id}/lines", [
            'lines' => [[
                'material_id' => $material['material_id'],
                'uom_id' => $material['uom_id'],
                'consumption_per_unit' => 0.5,
                'wastage_pct' => 10,
            ]],
        ], $this->as($this->designToken))->assertOk();

        $response = $this->getJson("/api/v1/design-requests/{$id}", $this->as($this->designToken));

        // 5,000 garments × 0.55 gross.
        $this->assertEquals(
            2750,
            $response->json('data.lines.0.order_total'),
            'The figure sourcing actually buys against.'
        );
    }

    public function test_the_same_material_cannot_appear_twice_for_one_colour_and_size(): void
    {
        $id = $this->aRequest();
        $material = $this->aMaterial();

        $response = $this->putJson("/api/v1/design-requests/{$id}/lines", [
            'lines' => [
                [
                    'material_id' => $material['material_id'],
                    'uom_id' => $material['uom_id'],
                    'consumption_per_unit' => 0.4,
                ],
                [
                    'material_id' => $material['material_id'],
                    'uom_id' => $material['uom_id'],
                    'consumption_per_unit' => 0.1,
                ],
            ],
        ], $this->as($this->designToken));

        $this->assertRefused(
            $response,
            'duplicate_line',
            'Two lines would be added together by everything downstream.'
        );
    }

    public function test_a_sheet_with_nothing_on_it_is_not_submitted(): void
    {
        $id = $this->aRequest();

        $response = $this->postJson(
            "/api/v1/design-requests/{$id}/submit",
            [],
            $this->as($this->designToken)
        );

        $this->assertRefused($response, 'lines_required', 'There is nothing to approve.');
    }

    // ------------------------------------------------------- the deciding

    public function test_a_submitted_sheet_waits_on_merchandising(): void
    {
        $id = $this->aFilledRequest();

        $response = $this->postJson(
            "/api/v1/design-requests/{$id}/submit",
            [],
            $this->as($this->designToken)
        );

        $response->assertOk();
        $this->assertSame('Submitted', $response->json('data.status'));
        $this->assertSame('Awaiting approval', $response->json('data.state'));
        $this->assertNotNull($response->json('data.submitted_at'));
    }

    public function test_a_sheet_sent_back_returns_to_design_s_queue(): void
    {
        $id = $this->aSubmittedRequest();

        $this->postJson(
            "/api/v1/design-requests/{$id}/reject",
            ['reason' => 'The cable panel yarn is missing.'],
            $this->as($this->merchToken)
        )->assertOk();

        $queue = $this->getJson('/api/v1/design-requests?queue=design', $this->as($this->designToken));

        $this->assertNotNull(
            collect($queue->json('data'))->firstWhere('id', $id),
            'A sheet sent back is not finished work.'
        );
    }

    public function test_sending_a_sheet_back_has_to_say_what_is_wrong(): void
    {
        $id = $this->aSubmittedRequest();

        $response = $this->postJson(
            "/api/v1/design-requests/{$id}/reject",
            ['reason' => ''],
            $this->as($this->merchToken)
        );

        $response->assertStatus(422);
    }

    public function test_design_cannot_approve_its_own_sheet(): void
    {
        $id = $this->aSubmittedRequest();

        $response = $this->postJson(
            "/api/v1/design-requests/{$id}/approve",
            [],
            $this->as($this->designToken)
        );

        $this->assertSame('module_forbidden', $response->json('error.code'));
    }

    public function test_only_a_submitted_sheet_is_approved(): void
    {
        $id = $this->aFilledRequest();

        $response = $this->postJson(
            "/api/v1/design-requests/{$id}/approve",
            [],
            $this->as($this->merchToken)
        );

        $this->assertRefused($response, 'not_submitted', 'Design has not handed it over yet.');
    }

    // ------------------------------------------------------- the revising

    public function test_an_approved_sheet_is_not_edited(): void
    {
        $id = $this->anApprovedRequest();
        $material = $this->aMaterial();

        $response = $this->putJson("/api/v1/design-requests/{$id}/lines", [
            'lines' => [[
                'material_id' => $material['material_id'],
                'uom_id' => $material['uom_id'],
                'consumption_per_unit' => 9.9,
            ]],
        ], $this->as($this->designToken));

        $this->assertRefused(
            $response,
            'already_approved',
            'Material may already have been bought against these figures.'
        );
    }

    public function test_revising_keeps_the_approved_figures_and_starts_from_them(): void
    {
        $id = $this->anApprovedRequest();

        $response = $this->postJson(
            "/api/v1/design-requests/{$id}/revise",
            ['reason' => 'Buyer changed the rib depth.'],
            $this->as($this->merchToken)
        );

        $response->assertCreated();

        $this->assertSame(2, $response->json('data.revision_no'));
        $this->assertSame('Draft', $response->json('data.status'));
        $this->assertCount(
            1,
            $response->json('data.lines'),
            'A correction is usually one figure in twelve; retyping the other eleven is how the '
            .'other eleven change too.'
        );

        $old = DB::table('design_consumption_requests')->where('request_id', $id)->first();

        $this->assertSame(0, (int) $old->is_current, 'The approved revision steps aside.');
        $this->assertSame(
            'Approved',
            $old->status,
            'And stays exactly as it was — it is what somebody bought against.'
        );
    }

    public function test_only_one_revision_is_ever_current(): void
    {
        $id = $this->anApprovedRequest();
        $poId = (int) DB::table('design_consumption_requests')->where('request_id', $id)->value('po_id');

        $this->postJson(
            "/api/v1/design-requests/{$id}/revise",
            ['reason' => 'Buyer changed the rib depth.'],
            $this->as($this->merchToken)
        )->assertCreated();

        $this->assertSame(
            1,
            DB::table('design_consumption_requests')
                ->where('po_id', $poId)
                ->where('is_current', 1)
                ->count()
        );
    }

    public function test_the_history_shows_what_was_approved_before(): void
    {
        $id = $this->anApprovedRequest();

        $revision = $this->postJson(
            "/api/v1/design-requests/{$id}/revise",
            ['reason' => 'Buyer changed the rib depth.'],
            $this->as($this->merchToken)
        );

        $detail = $this->getJson(
            "/api/v1/design-requests/{$revision->json('data.id')}",
            $this->as($this->designToken)
        );

        $history = collect($detail->json('data.history'));

        $this->assertCount(1, $history);
        $this->assertSame('Approved', $history->first()['status']);
        $this->assertSame(1, $history->first()['revision_no']);
    }

    public function test_a_sheet_still_being_worked_on_is_corrected_where_it_is(): void
    {
        $id = $this->aFilledRequest();

        $response = $this->postJson(
            "/api/v1/design-requests/{$id}/revise",
            ['reason' => 'Changed my mind.'],
            $this->as($this->merchToken)
        );

        $this->assertRefused($response, 'not_approved', 'Nothing has been bought against it yet.');
    }

    // ---------------------------------------------------- the two queues

    public function test_the_summary_says_what_each_side_owes(): void
    {
        $before = $this->getJson('/api/v1/design-requests/summary', $this->as($this->designToken))
            ->json('data');

        $this->aRequest();
        $this->aSubmittedRequest();

        $after = $this->getJson('/api/v1/design-requests/summary', $this->as($this->designToken))
            ->json('data');

        $this->assertSame($before['with_design'] + 1, $after['with_design']);
        $this->assertSame($before['awaiting_approval'] + 1, $after['awaiting_approval']);
    }

    public function test_the_other_company_does_not_see_this_one_s_requests(): void
    {
        $id = $this->aRequest();

        ['token' => $otherToken] = $this->signIn('design@linkin.ai', companyId: 2);

        $this->getJson("/api/v1/design-requests/{$id}", $this->as($otherToken))
            ->assertNotFound();
    }

    // ----------------------------------------------------------- fixtures

    private function aRequest(): int
    {
        $response = $this->postJson(
            '/api/v1/design-requests',
            ['po_id' => $this->makeOrder()],
            $this->as($this->merchToken)
        );

        $response->assertCreated();

        return $response->json('data.id');
    }

    private function aFilledRequest(): int
    {
        $id = $this->aRequest();
        $material = $this->aMaterial();

        $this->putJson("/api/v1/design-requests/{$id}/lines", [
            'lines' => [[
                'material_id' => $material['material_id'],
                'uom_id' => $material['uom_id'],
                'consumption_per_unit' => 0.42,
                'wastage_pct' => 5,
            ]],
        ], $this->as($this->designToken))->assertOk();

        return $id;
    }

    private function aSubmittedRequest(): int
    {
        $id = $this->aFilledRequest();

        $this->postJson("/api/v1/design-requests/{$id}/submit", [], $this->as($this->designToken))
            ->assertOk();

        return $id;
    }

    private function anApprovedRequest(): int
    {
        $id = $this->aSubmittedRequest();

        $this->postJson("/api/v1/design-requests/{$id}/approve", [], $this->as($this->merchToken))
            ->assertOk();

        return $id;
    }

    private ?int $orderId = null;

    private ?array $material = null;

    /** The shared order, for the tests that only need one. */
    private function anOrder(): int
    {
        return $this->orderId ??= $this->makeOrder();
    }

    private function makeOrder(): int
    {
        $buyerId = $this->makeBuyer();
        $styleId = $this->makeStyle($buyerId);

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'TPO-'.$this->unique(),
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'order_qty' => 5000,
            'confirmed_qty' => 5000,
            'currency_code' => 'USD',
            'unit_price' => 10,
            'order_date' => now()->toDateString(),
            'delivery_date' => now()->addMonths(3)->toDateString(),
            'status_id' => DB::table('po_statuses')->orderBy('status_id')->value('status_id'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function aMaterial(): array
    {
        if ($this->material !== null) {
            return $this->material;
        }

        $uomId = (int) DB::table('units_of_measure')->where('uom_code', 'KG')->value('uom_id')
            ?: (int) DB::table('units_of_measure')->orderBy('uom_id')->value('uom_id');

        $code = 'TDESIGN-'.$this->unique();

        return $this->material = [
            'material_id' => DB::table('materials')->insertGetId([
                'company_id' => 1,
                'material_code' => $code,
                'material_name' => 'Design Test Yarn '.$code,
                'material_category' => 'Yarn',
                'uom_id' => $uomId,
                'is_active' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]),
            'uom_id' => $uomId,
        ];
    }
}
