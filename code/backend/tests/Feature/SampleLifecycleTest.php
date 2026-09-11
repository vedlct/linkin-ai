<?php

namespace Tests\Feature;

use App\Models\SampleRound;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The sample lifecycle, tested on its rules rather than its CRUD.
 *
 * What matters here is that rounds are unlimited but warned about, that a
 * rejection opens the next round rather than ending the conversation, that a
 * refusal must say why, and that a bulk order cannot be confirmed without an
 * approved sample behind it.
 */
class SampleLifecycleTest extends TestCase
{
    private int $buyerId;

    private int $styleId;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);

        // Its own buyer and style: without transaction rollback, borrowing a
        // demo row would leave rounds behind for the next test to trip over.
        $this->buyerId = $this->makeBuyer();
        $this->styleId = $this->makeStyle($this->buyerId);
    }

    public function test_opening_a_round_numbers_it_and_records_the_colour_and_size_made(): void
    {
        $colourId = DB::table('colours')->value('colour_id');
        $sizeId = DB::table('sizes')->value('size_id');

        $response = $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'sample_name' => 'Proto',
            'sample_qty' => 2,
            'items' => [
                ['colour_id' => $colourId, 'size_id' => $sizeId, 'quantity' => 2],
            ],
        ], $this->as($this->token));

        $response->assertCreated()
            ->assertJsonPath('data.sample_name', 'Proto')
            ->assertJsonPath('data.status', 'Planned');

        $this->assertGreaterThanOrEqual(1, $response->json('data.round_number'));
        $this->assertCount(
            1,
            $response->json('data.items'),
            'A sample is a whole garment, so the colour and size made must be recorded.'
        );
    }

    public function test_rounds_are_unlimited_and_only_warn_once_past_the_usual_range(): void
    {
        $threshold = (int) DB::table('app_settings')
            ->where('setting_key', 'sample.round_warning_threshold')
            ->value('setting_value');

        $lastWarning = null;

        for ($i = 0; $i < $threshold + 2; $i++) {
            $response = $this->postJson('/api/v1/samples', [
                'buyer_id' => $this->buyerId,
                'style_id' => $this->styleId,
                'sample_qty' => 1,
            ], $this->as($this->token));

            $response->assertCreated(
                "Round {$i} was refused. Rounds are unlimited; the system warns, it does not stop."
            );

            $lastWarning = $response->json('meta.warning');
        }

        $this->assertNotNull(
            $lastWarning,
            "Past {$threshold} rounds the system should warn, so someone notices a style that keeps failing."
        );
    }

    public function test_a_rejection_opens_the_next_round(): void
    {
        $round = $this->openRound();

        $response = $this->postJson("/api/v1/samples/{$round}/decide", [
            'decision' => 'Rejected',
            'decision_date' => now()->toDateString(),
            'remarks' => 'Neckline too tight.',
        ], $this->as($this->token));

        $response->assertOk();

        $this->assertNotNull(
            $response->json('data.next_round.sample_round_id'),
            'A rejection is not the end of the conversation — it opens the next round.'
        );

        // Read straight from the table: the middleware clears the acting
        // context when the request ends, so a scoped model query here would
        // correctly see nothing.
        $this->assertSame(
            $round,
            (int) DB::table('sample_rounds')
                ->where('sample_round_id', $response->json('data.next_round.sample_round_id'))
                ->value('previous_round_id'),
            'The new round must point at the one it supersedes.'
        );
    }

    public function test_an_approval_does_not_open_another_round(): void
    {
        $round = $this->openRound();

        $response = $this->postJson("/api/v1/samples/{$round}/decide", [
            'decision' => 'Approved',
            'decision_date' => now()->toDateString(),
        ], $this->as($this->token));

        $response->assertOk()->assertJsonPath('data.next_round', null);
        $this->assertTrue($response->json('data.round.is_final'));
    }

    public function test_a_rejection_must_say_why(): void
    {
        $round = $this->openRound();

        $response = $this->postJson("/api/v1/samples/{$round}/decide", [
            'decision' => 'Rejected',
            'decision_date' => now()->toDateString(),
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'reason_required',
            'A rejection with no reason cannot be acted on by whoever makes the next sample.'
        );
    }

    public function test_a_decision_cannot_be_changed_only_superseded(): void
    {
        $round = $this->openRound();

        $this->postJson("/api/v1/samples/{$round}/decide", [
            'decision' => 'Approved',
            'decision_date' => now()->toDateString(),
        ], $this->as($this->token))->assertOk();

        $second = $this->postJson("/api/v1/samples/{$round}/decide", [
            'decision' => 'Rejected',
            'decision_date' => now()->toDateString(),
            'remarks' => 'Changed our mind.',
        ], $this->as($this->token));

        $this->assertRefused(
            $second,
            'already_decided',
            'What the buyer actually said must survive; a change of mind is a new round.'
        );
    }

    public function test_a_bulk_order_cannot_be_confirmed_without_an_approved_sample(): void
    {
        $required = DB::table('app_settings')
            ->where('setting_key', 'sample.require_approval_before_bulk')
            ->value('setting_value');

        $this->assertSame('true', $required, 'This test assumes the gate is switched on.');

        // An order whose style has no approved sample round.
        $orderId = DB::table('purchase_orders')
            ->where('company_id', 1)
            ->where('order_type', 'BULK')
            ->whereNull('approved_sample_round_id')
            ->value('po_id');

        $this->assertNotNull($orderId, 'The demo data should have an unconfirmed bulk order.');

        $response = $this->postJson("/api/v1/orders/{$orderId}/confirm", [], $this->as($this->token));

        $this->assertRefused(
            $response,
            'rule_violation',
            'Bulk production must not start on a garment the buyer has not approved.'
        );
    }

    public function test_samples_are_scoped_to_the_acting_company(): void
    {
        $round = $this->openRound();

        ['token' => $disl] = $this->signIn('merch@linkin.ai', companyId: 2);

        $this->assertRefused(
            $this->getJson("/api/v1/samples/{$round}", $this->as($disl)),
            'not_found',
            'A sample raised in one company must not be visible in the other.'
        );
    }

    private function openRound(): int
    {
        return $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'sample_qty' => 1,
        ], $this->as($this->token))->assertCreated()->json('data.sample_round_id');
    }
}
