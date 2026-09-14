<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The budget gate.
 *
 * The client was explicit that this is not a procedural signature but the real
 * control: no money reaches a supplier without GM Boss having approved the
 * price against a ceiling. What is under test here is that the control cannot
 * be walked around — not that the happy path works.
 *
 * The interesting cases are the refusals. A merchandiser who can approve their
 * own invoice, or an invoice that can be edited after it was sent, or a budget
 * that moves without a reason, would each leave the ceiling as a number on a
 * screen rather than a limit on spending.
 *
 * Every test builds its own buyer, style, supplier and ceiling, so none depends
 * on the demo data or on the order the suite runs in.
 */
class BudgetGateTest extends TestCase
{
    private string $gmToken;

    private string $merchToken;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->gmToken] = $this->signIn('gm@linkin.ai', companyId: 1);
        ['token' => $this->merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------------------- ceilings

    public function test_gm_boss_allocates_a_ceiling(): void
    {
        $buyerId = $this->makeBuyer();
        $styleId = $this->makeStyle($buyerId);

        $this->postJson('/api/v1/budgets', [
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'budget_type' => 'BULK',
            'allocated_amount' => 50000,
        ], $this->as($this->gmToken))
            ->assertCreated()
            ->assertJsonPath('data.allocated', 50000)
            ->assertJsonPath('data.remaining', 50000)
            ->assertJsonPath('data.health', 'Healthy')
            ->assertJsonPath('data.currency', 'USD');
    }

    public function test_a_merchandiser_cannot_allocate_a_ceiling(): void
    {
        $buyerId = $this->makeBuyer();

        $this->postJson('/api/v1/budgets', [
            'buyer_id' => $buyerId,
            'style_id' => $this->makeStyle($buyerId),
            'allocated_amount' => 1000,
        ], $this->as($this->merchToken))
            ->assertForbidden();
    }

    public function test_the_same_scope_cannot_hold_two_ceilings(): void
    {
        ['buyer_id' => $buyerId, 'style_id' => $styleId] = $this->makeBudget(10000);

        $response = $this->postJson('/api/v1/budgets', [
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'budget_type' => 'BULK',
            'allocated_amount' => 99000,
        ], $this->as($this->gmToken));

        $this->assertRefused(
            $response,
            'budget_exists',
            'Two ceilings for one buyer, style and stage would mean neither is the limit.'
        );
    }

    public function test_sample_and_bulk_are_separate_ceilings(): void
    {
        ['buyer_id' => $buyerId, 'style_id' => $styleId] = $this->makeBudget(10000, 'BULK');

        $this->postJson('/api/v1/budgets', [
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'budget_type' => 'SAMPLE',
            'allocated_amount' => 2000,
        ], $this->as($this->gmToken))->assertCreated();
    }

    public function test_a_ceiling_cannot_move_without_a_reason(): void
    {
        ['budget_id' => $budgetId] = $this->makeBudget(10000);

        $this->postJson("/api/v1/budgets/{$budgetId}/revise", [
            'allocated_amount' => 15000,
        ], $this->as($this->gmToken))->assertStatus(422);

        $this->assertSame(
            '10000.00',
            DB::table('budgets')->where('budget_id', $budgetId)->value('allocated_amount'),
            'A refused revision must leave the ceiling where it was.'
        );
    }

    public function test_a_revision_records_the_figure_before_and_after(): void
    {
        ['budget_id' => $budgetId] = $this->makeBudget(10000);

        $this->postJson("/api/v1/budgets/{$budgetId}/revise", [
            'allocated_amount' => 16000,
            'reason' => 'Yarn price moved after the second quotation round.',
        ], $this->as($this->gmToken))
            ->assertOk()
            ->assertJsonPath('data.allocated', 16000);

        $revision = DB::table('budget_revisions')->where('budget_id', $budgetId)->first();

        $this->assertNotNull($revision, 'A revision row must exist.');
        $this->assertSame('10000.00', $revision->previous_amount);
        $this->assertSame('16000.00', $revision->new_amount);
        $this->assertNotEmpty($revision->reason);
    }

    public function test_the_database_refuses_a_ceiling_moved_behind_the_procedure(): void
    {
        ['budget_id' => $budgetId] = $this->makeBudget(10000);

        $this->expectExceptionMessageMatches('/sp_revise_budget/');

        DB::table('budgets')->where('budget_id', $budgetId)->update(['allocated_amount' => 99999]);
    }

    // ----------------------------------------------------------- the gate

    public function test_an_approved_invoice_commits_money_against_the_ceiling(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makeSubmittedPi($context, amount: 12000, currency: 'USD');

        $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
            'decision' => 'Approved',
            'remarks' => 'Within the ceiling.',
        ], $this->as($this->gmToken))
            ->assertOk()
            ->assertJsonPath('data.status', 'Approved');

        $budget = DB::table('budgets')->where('budget_id', $context['budget_id'])->first();

        $this->assertSame('12000.00', $budget->committed_amount);
        $this->assertSame('38000.00', $budget->remaining_amount);
    }

    public function test_an_invoice_over_the_remaining_ceiling_is_refused(): void
    {
        $context = $this->makeBudget(5000);
        $piId = $this->makeSubmittedPi($context, amount: 9000, currency: 'USD');

        $response = $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
            'decision' => 'Approved',
        ], $this->as($this->gmToken));

        $this->assertRefused(
            $response,
            'rule_violation',
            'The ceiling is the control; an invoice above it must not pass.'
        );

        $this->assertSame(
            'Submitted',
            DB::table('supplier_pis')->where('pi_id', $piId)->value('status'),
            'A refused approval must leave the invoice waiting, not half-decided.'
        );

        $this->assertSame(
            '0.00',
            DB::table('budgets')->where('budget_id', $context['budget_id'])->value('committed_amount'),
            'Nothing may be committed by an approval that did not happen.'
        );
    }

    public function test_a_merchandiser_cannot_approve_their_own_invoice(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makeSubmittedPi($context, amount: 1000, currency: 'USD');

        $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
            'decision' => 'Approved',
        ], $this->as($this->merchToken))->assertForbidden();
    }

    public function test_a_rejection_must_state_a_reason(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makeSubmittedPi($context, amount: 1000, currency: 'USD');

        $response = $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
            'decision' => 'Rejected',
        ], $this->as($this->gmToken));

        $this->assertRefused(
            $response,
            'rule_violation',
            'A price refused without a reason leaves the merchandiser nothing to negotiate on.'
        );
    }

    public function test_a_rejected_invoice_is_replaced_rather_than_edited(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makeSubmittedPi($context, amount: 20000, currency: 'USD');

        $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
            'decision' => 'Rejected',
            'reason' => 'Price is above the last two rounds. Negotiate.',
        ], $this->as($this->gmToken))->assertOk();

        // Q12 — the refused document is closed.
        $refused = $this->patchJson("/api/v1/supplier-pis/{$piId}", [
            'total_amount' => 16000,
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $refused,
            'pi_not_editable',
            'Editing a rejected invoice would hide the price that was refused.'
        );

        $replacement = $this->postJson("/api/v1/supplier-pis/{$piId}/replacement", [
            'total_amount' => 16000,
        ], $this->as($this->merchToken))->assertCreated();

        $this->assertSame($piId, $replacement->json('data.replaces.id'));
        $this->assertSame('Draft', $replacement->json('data.status'));
        $this->assertNotEmpty(
            $replacement->json('data.lines'),
            'A replacement starts from the refused document lines; only the price is usually renegotiated.'
        );
    }

    public function test_a_submitted_invoice_can_no_longer_be_changed(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makeSubmittedPi($context, amount: 4000, currency: 'USD');

        $response = $this->patchJson("/api/v1/supplier-pis/{$piId}", [
            'total_amount' => 400,
        ], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'pi_not_editable',
            'GM Boss must decide on the document that was sent, not on what it became after.'
        );
    }

    public function test_an_invoice_with_no_lines_cannot_be_sent_for_a_decision(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makePi($context, amount: 4000, currency: 'USD', withLine: false);

        $response = $this->postJson("/api/v1/supplier-pis/{$piId}/submit", [], $this->as($this->merchToken));

        $this->assertRefused(
            $response,
            'no_lines',
            'There would be nothing to check the price of.'
        );
    }

    public function test_the_decision_records_the_rate_and_the_balances(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makeSubmittedPi($context, amount: 12000, currency: 'USD');

        $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
            'decision' => 'Approved',
        ], $this->as($this->gmToken))->assertOk();

        $approval = DB::table('pi_approvals')->where('pi_id', $piId)->first();

        $this->assertSame('Approved', $approval->decision);
        $this->assertSame('12000.00', $approval->pi_amount_usd);
        $this->assertSame('50000.00', $approval->budget_remaining_before);
        $this->assertSame('38000.00', $approval->budget_remaining_after);
        $this->assertNotNull($approval->fx_rate_used);
    }

    public function test_a_decision_cannot_be_altered_afterwards(): void
    {
        $context = $this->makeBudget(50000);
        $piId = $this->makeSubmittedPi($context, amount: 1000, currency: 'USD');

        $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
            'decision' => 'Approved',
        ], $this->as($this->gmToken))->assertOk();

        $this->expectExceptionMessageMatches('/cannot be altered/');

        DB::table('pi_approvals')->where('pi_id', $piId)->update(['decision' => 'Rejected']);
    }

    public function test_the_queue_shows_what_an_invoice_comes_to_against_the_ceiling(): void
    {
        $context = $this->makeBudget(5000);
        $piId = $this->makeSubmittedPi($context, amount: 9000, currency: 'USD');

        // Searched for by its own number rather than read off the first page.
        // The queue shows what is waiting oldest first, and a suite that has run
        // a few times has more waiting than one page holds — at which point a
        // brand new invoice is on the last page, and the test fails for a reason
        // that has nothing to do with the queue.
        $piNo = DB::table('supplier_pis')->where('pi_id', $piId)->value('pi_no');

        $row = collect($this->getJson('/api/v1/pi-approvals?search='.$piNo, $this->as($this->gmToken))
            ->assertOk()
            ->json('data'))
            ->firstWhere('id', $piId);

        $this->assertNotNull($row, 'A submitted invoice must appear in the queue.');
        $this->assertSame('Over budget', $row['budget_check']);
        $this->assertEquals(9000.0, $row['amount_usd_today']);
        $this->assertEquals(5000.0, $row['budget_remaining']);
    }

    // ---------------------------------------------------------- fixtures

    /**
     * A buyer, a style and a ceiling over them.
     */
    private function makeBudget(float $amount, string $type = 'BULK'): array
    {
        $buyerId = $this->makeBuyer();
        $styleId = $this->makeStyle($buyerId);

        $budgetId = $this->postJson('/api/v1/budgets', [
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'budget_type' => $type,
            'allocated_amount' => $amount,
        ], $this->as($this->gmToken))->assertCreated()->json('data.id');

        return ['buyer_id' => $buyerId, 'style_id' => $styleId, 'budget_id' => $budgetId];
    }

    private function makeSupplier(): int
    {
        $code = 'TSUP-'.$this->unique();

        return DB::table('suppliers')->insertGetId([
            'company_id' => 1,
            'supplier_code' => $code,
            'supplier_name' => 'Test Supplier '.$code,
            // supplier_type says what a supplier sells, not where it is. Whether
            // it is foreign — and so paid by credit rather than transfer — is
            // read off the country.
            'supplier_type' => 'Yarn',
            'country' => 'China',
            'default_currency' => 'USD',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function makePi(array $context, float $amount, string $currency, bool $withLine = true): int
    {
        $material = DB::table('materials')->first();

        $payload = [
            'supplier_id' => $this->makeSupplier(),
            'buyer_id' => $context['buyer_id'],
            'style_id' => $context['style_id'],
            'sourcing_stage' => 'BULK',
            'currency_code' => $currency,
            'total_amount' => $amount,
        ];

        if ($withLine) {
            $payload['lines'] = [[
                'material_id' => $material->material_id,
                'uom_id' => $material->uom_id,
                'quantity' => 100,
                'unit_price' => $amount / 100,
            ]];
        }

        return $this->postJson('/api/v1/supplier-pis', $payload, $this->as($this->merchToken))
            ->assertCreated()
            ->json('data.id');
    }

    private function makeSubmittedPi(array $context, float $amount, string $currency): int
    {
        $piId = $this->makePi($context, $amount, $currency);

        $this->postJson("/api/v1/supplier-pis/{$piId}/submit", [], $this->as($this->merchToken))
            ->assertOk();

        return $piId;
    }
}
