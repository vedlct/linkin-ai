<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Paying the supplier, and taking the goods in.
 *
 * The rule that matters is that money and the budget cannot come apart.
 * Approving an invoice commits the amount against the ceiling; paying it turns
 * that commitment into spend. If either half could happen without the other,
 * the remaining balance GM Boss approves against would be fiction.
 *
 * The rest is the shape the client described: a foreign supplier under a letter
 * of credit, a local one by transfer, instalments against one invoice, and
 * several deliveries against one invoice — with only the accepted quantity
 * reaching the store.
 */
class CommercialPaymentTest extends TestCase
{
    private string $gmToken;

    private string $merchToken;

    private string $commercialToken;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->gmToken] = $this->signIn('gm@linkin.ai', companyId: 1);
        ['token' => $this->merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $this->commercialToken] = $this->signIn('commercial@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------------------- payments

    public function test_paying_an_invoice_turns_committed_budget_into_spend(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 12000);

        $before = DB::table('budgets')->where('budget_id', $context['budget_id'])->first();

        $this->assertSame('12000.00', $before->committed_amount, 'Approval commits.');
        $this->assertSame('0.00', $before->spent_amount);

        $paymentId = $this->planPayment($context['pi_id'], 12000, 'RTGS');

        $this->postJson("/api/v1/payments/{$paymentId}/pay", [
            'bank_ref_no' => 'RTGS-778812',
        ], $this->as($this->commercialToken))
            ->assertOk()
            ->assertJsonPath('data.status', 'Paid');

        $after = DB::table('budgets')->where('budget_id', $context['budget_id'])->first();

        $this->assertSame('0.00', $after->committed_amount, 'Paying releases the commitment.');
        $this->assertSame('12000.00', $after->spent_amount);
        $this->assertSame('38000.00', $after->remaining_amount, 'The ceiling is unchanged by the payment.');
    }

    public function test_an_invoice_nobody_approved_cannot_be_paid(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 4000, approve: false);

        $response = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 4000,
            'payment_method' => 'RTGS',
        ], $this->as($this->commercialToken));

        $this->assertRefused(
            $response,
            'pi_not_approved',
            'The approval is what authorises the money to leave.'
        );
    }

    public function test_instalments_cannot_add_up_to_more_than_the_invoice(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 10000);

        $this->planPayment($context['pi_id'], 6000, 'RTGS');

        $response = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 5000,
            'payment_method' => 'RTGS',
        ], $this->as($this->commercialToken));

        $this->assertRefused(
            $response,
            'over_payment',
            'Paying an invoice one and a half times is not an instalment.'
        );
    }

    public function test_an_advance_and_a_balance_are_two_instalments(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 10000);

        $advance = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 3000,
            'payment_method' => 'RTGS',
            'payment_type' => 'Advance',
        ], $this->as($this->commercialToken))->assertCreated()->json('data');

        $balance = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 7000,
            'payment_method' => 'RTGS',
            'payment_type' => 'Balance',
        ], $this->as($this->commercialToken))->assertCreated()->json('data');

        $this->assertEquals(1, $advance['instalment_no']);
        $this->assertEquals(2, $balance['instalment_no']);
    }

    public function test_a_released_payment_needs_its_bank_reference(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 5000);
        $paymentId = $this->planPayment($context['pi_id'], 5000, 'RTGS');

        $response = $this->postJson("/api/v1/payments/{$paymentId}/pay", [], $this->as($this->commercialToken));

        $this->assertRefused(
            $response,
            'bank_reference_required',
            'A transfer with no reference cannot be traced afterwards.'
        );
    }

    public function test_a_payment_cannot_be_released_twice(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 5000);
        $paymentId = $this->planPayment($context['pi_id'], 5000, 'RTGS');

        $this->postJson("/api/v1/payments/{$paymentId}/pay", [
            'bank_ref_no' => 'RTGS-1',
        ], $this->as($this->commercialToken))->assertOk();

        $response = $this->postJson("/api/v1/payments/{$paymentId}/pay", [
            'bank_ref_no' => 'RTGS-1',
        ], $this->as($this->commercialToken));

        $this->assertRefused($response, 'already_paid', 'The budget would be charged twice.');

        $this->assertSame(
            '5000.00',
            DB::table('budgets')->where('budget_id', $context['budget_id'])->value('spent_amount')
        );
    }

    public function test_a_paid_payment_cannot_be_cancelled(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 5000);
        $paymentId = $this->planPayment($context['pi_id'], 5000, 'RTGS');

        $this->postJson("/api/v1/payments/{$paymentId}/pay", [
            'bank_ref_no' => 'RTGS-2',
        ], $this->as($this->commercialToken))->assertOk();

        $response = $this->postJson("/api/v1/payments/{$paymentId}/cancel", [
            'reason' => 'Changed our minds.',
        ], $this->as($this->commercialToken));

        $this->assertRefused(
            $response,
            'already_paid',
            'The money has left; a correction is a new record.'
        );
    }

    // -------------------------------------------------------- the credit

    public function test_a_payment_under_a_credit_must_name_one(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 5000);

        $response = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 5000,
            'payment_method' => 'LC',
        ], $this->as($this->commercialToken));

        $this->assertRefused($response, 'credit_required', 'An LC payment has to say which LC.');
    }

    public function test_a_credit_cannot_be_drawn_beyond_what_is_left_on_it(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 20000);
        $lcId = $this->openCredit($context['supplier_id'], 8000);

        $response = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 12000,
            'payment_method' => 'LC',
            'lc_id' => $lcId,
        ], $this->as($this->commercialToken));

        $this->assertRefused($response, 'credit_exhausted', 'The bank would refuse it too.');
    }

    public function test_paying_under_a_credit_draws_it_down(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 20000);
        $lcId = $this->openCredit($context['supplier_id'], 25000);

        $paymentId = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 20000,
            'payment_method' => 'LC',
            'lc_id' => $lcId,
        ], $this->as($this->commercialToken))->assertCreated()->json('data.id');

        $this->postJson("/api/v1/payments/{$paymentId}/pay", [
            'bank_ref_no' => 'NEG-0091',
        ], $this->as($this->commercialToken))->assertOk();

        $credit = DB::table('letters_of_credit')->where('lc_id', $lcId)->first();

        $this->assertSame('20000.00', $credit->utilised_amount);
        $this->assertSame('5000.00', $credit->available_amount);
        $this->assertSame('Partially Utilised', $credit->status);
    }

    public function test_an_amendment_moves_the_credit_and_stays_on_the_record(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 5000);
        $lcId = $this->openCredit($context['supplier_id'], 10000);

        $this->postJson("/api/v1/letters-of-credit/{$lcId}/amendments", [
            'amendment_type' => 'Amount',
            'new_amount' => 14000,
            'reason' => 'Second shipment added to the same credit.',
            'status' => 'Accepted',
        ], $this->as($this->commercialToken))->assertOk();

        $credit = DB::table('letters_of_credit')->where('lc_id', $lcId)->first();

        $this->assertSame('14000.00', $credit->lc_amount);
        $this->assertSame('10000.00', $credit->original_amount, 'What the bank first issued is kept.');
        $this->assertEquals(1, (int) $credit->amendment_count);

        $amendment = DB::table('lc_amendments')->where('lc_id', $lcId)->first();

        $this->assertSame('10000.00', $amendment->previous_amount);
        $this->assertSame('14000.00', $amendment->new_amount);
    }

    public function test_an_amendment_cannot_be_deleted(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 5000);
        $lcId = $this->openCredit($context['supplier_id'], 10000);

        $this->postJson("/api/v1/letters-of-credit/{$lcId}/amendments", [
            'amendment_type' => 'Expiry',
            'new_expiry' => now()->addMonths(3)->toDateString(),
            'reason' => 'Shipment slipped.',
            'status' => 'Accepted',
        ], $this->as($this->commercialToken))->assertOk();

        $this->expectExceptionMessageMatches('/retained as history/');

        DB::table('lc_amendments')->where('lc_id', $lcId)->delete();
    }

    public function test_a_credit_cannot_be_amended_below_what_was_drawn(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 9000);
        $lcId = $this->openCredit($context['supplier_id'], 10000);

        $paymentId = $this->postJson('/api/v1/payments', [
            'pi_id' => $context['pi_id'],
            'amount' => 9000,
            'payment_method' => 'LC',
            'lc_id' => $lcId,
        ], $this->as($this->commercialToken))->assertCreated()->json('data.id');

        $this->postJson("/api/v1/payments/{$paymentId}/pay", [
            'bank_ref_no' => 'NEG-1',
        ], $this->as($this->commercialToken))->assertOk();

        $response = $this->postJson("/api/v1/letters-of-credit/{$lcId}/amendments", [
            'amendment_type' => 'Amount',
            'new_amount' => 5000,
            'reason' => 'Trying to cut it.',
            'status' => 'Accepted',
        ], $this->as($this->commercialToken));

        $this->assertRefused($response, 'below_utilised', 'Money already drawn cannot be un-drawn.');
    }

    // --------------------------------------------------------- the goods

    public function test_a_delivery_books_only_the_accepted_quantity_into_stock(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 10000);
        $locationId = $this->yarnStore();

        $piLineId = (int) DB::table('supplier_pi_lines')->where('pi_id', $context['pi_id'])->value('line_id');

        $receipt = $this->postJson('/api/v1/goods-receipts', [
            'pi_id' => $context['pi_id'],
            'location_id' => $locationId,
            'challan_no' => 'CH-9001',
            'lines' => [[
                'pi_line_id' => $piLineId,
                // Unique per run: a lot is keyed by material, location and lot
                // number, so a fixed one would accumulate across runs of the
                // suite and the quantity asserted below would grow each time.
                'lot_no' => 'LOT-'.$this->unique(),
                'received_qty' => 100,
                'accepted_qty' => 90,
                'rejected_qty' => 10,
            ]],
        ], $this->as($this->commercialToken))->assertCreated()->json('data');

        $this->assertEquals(90.0, $receipt['lines'][0]['accepted_qty']);
        $this->assertNotNull($receipt['lines'][0]['stock_item_id'], 'The accepted quantity became a lot.');

        $lot = DB::table('stock_items')->where('stock_item_id', $receipt['lines'][0]['stock_item_id'])->first();

        $this->assertSame('90.000', $lot->qty_on_hand, 'Rejected material is in the building but is not stock.');

        $this->assertSame(
            '90.000',
            DB::table('supplier_pi_lines')->where('line_id', $piLineId)->value('received_qty'),
            'The invoice line follows the delivery.'
        );
    }

    public function test_several_deliveries_against_one_invoice_are_numbered(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 10000);
        $locationId = $this->yarnStore();
        $piLineId = (int) DB::table('supplier_pi_lines')->where('pi_id', $context['pi_id'])->value('line_id');

        $first = $this->receive($context['pi_id'], $locationId, $piLineId, 40, 'LOT-'.$this->unique());
        $second = $this->receive($context['pi_id'], $locationId, $piLineId, 60, 'LOT-'.$this->unique());

        $this->assertEquals(1, $first['delivery_no']);
        $this->assertEquals(2, $second['delivery_no']);

        $this->assertSame(
            '100.000',
            DB::table('supplier_pi_lines')->where('line_id', $piLineId)->value('received_qty'),
            'Both deliveries count against the same line.'
        );
    }

    public function test_goods_are_not_booked_against_an_unapproved_invoice(): void
    {
        $context = $this->approvedInvoice(ceiling: 50000, amount: 4000, approve: false);
        $piLineId = (int) DB::table('supplier_pi_lines')->where('pi_id', $context['pi_id'])->value('line_id');

        $response = $this->postJson('/api/v1/goods-receipts', [
            'pi_id' => $context['pi_id'],
            'location_id' => $this->yarnStore(),
            'lines' => [[
                'pi_line_id' => $piLineId,
                'received_qty' => 10,
                'accepted_qty' => 10,
            ]],
        ], $this->as($this->commercialToken));

        $this->assertRefused(
            $response,
            'pi_not_approved',
            'Goods booked in against a price nobody agreed cost the company money nobody sanctioned.'
        );
    }

    // ---------------------------------------------------------- fixtures

    /**
     * A budget, an invoice against it, and — unless told otherwise — GM Boss's
     * approval of the price.
     *
     * @return array<string, int>
     */
    private function approvedInvoice(float $ceiling, float $amount, bool $approve = true): array
    {
        $buyerId = $this->makeBuyer();
        $styleId = $this->makeStyle($buyerId);
        $supplierId = $this->makeSupplier();
        $material = DB::table('materials')->first();

        $budgetId = $this->postJson('/api/v1/budgets', [
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'budget_type' => 'BULK',
            'allocated_amount' => $ceiling,
        ], $this->as($this->gmToken))->assertCreated()->json('data.id');

        $piId = $this->postJson('/api/v1/supplier-pis', [
            'supplier_id' => $supplierId,
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
            'currency_code' => 'USD',
            'total_amount' => $amount,
            'lines' => [[
                'material_id' => $material->material_id,
                'uom_id' => $material->uom_id,
                'quantity' => 100,
                'unit_price' => $amount / 100,
            ]],
        ], $this->as($this->merchToken))->assertCreated()->json('data.id');

        if ($approve) {
            $this->postJson("/api/v1/supplier-pis/{$piId}/submit", [], $this->as($this->merchToken))->assertOk();

            $this->postJson("/api/v1/pi-approvals/{$piId}/decide", [
                'decision' => 'Approved',
            ], $this->as($this->gmToken))->assertOk();
        }

        return [
            'budget_id' => $budgetId,
            'pi_id' => $piId,
            'supplier_id' => $supplierId,
            'buyer_id' => $buyerId,
            'style_id' => $styleId,
        ];
    }

    private function planPayment(int $piId, float $amount, string $method): int
    {
        return $this->postJson('/api/v1/payments', [
            'pi_id' => $piId,
            'amount' => $amount,
            'payment_method' => $method,
        ], $this->as($this->commercialToken))->assertCreated()->json('data.id');
    }

    private function openCredit(int $supplierId, float $amount): int
    {
        return $this->postJson('/api/v1/letters-of-credit', [
            'supplier_id' => $supplierId,
            'currency_code' => 'USD',
            'lc_amount' => $amount,
            'issue_date' => now()->toDateString(),
            'expiry_date' => now()->addMonths(6)->toDateString(),
        ], $this->as($this->commercialToken))->assertCreated()->json('data.id');
    }

    /** @return array<string, mixed> */
    private function receive(int $piId, int $locationId, int $piLineId, float $quantity, string $lot): array
    {
        return $this->postJson('/api/v1/goods-receipts', [
            'pi_id' => $piId,
            'location_id' => $locationId,
            'lines' => [[
                'pi_line_id' => $piLineId,
                'lot_no' => $lot,
                'received_qty' => $quantity,
                'accepted_qty' => $quantity,
            ]],
        ], $this->as($this->commercialToken))->assertCreated()->json('data');
    }

    private function yarnStore(): int
    {
        return (int) DB::table('stock_locations')
            ->where('company_id', 1)
            ->where('location_type', 'yarn_store')
            ->value('location_id');
    }

    private function makeSupplier(): int
    {
        $code = 'TSUP-'.$this->unique();

        return DB::table('suppliers')->insertGetId([
            'company_id' => 1,
            'supplier_code' => $code,
            'supplier_name' => 'Test Supplier '.$code,
            'supplier_type' => 'Yarn',
            'country' => 'China',
            'default_currency' => 'USD',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
