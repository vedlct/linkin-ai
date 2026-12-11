<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Opening a sample round refuses what the form used to let through.
 *
 * Reported from the Sample Rounds screen: "Open a Round" did nothing, and Qty
 * Required took a negative number. The server was refusing the negative figure
 * with a message that named no field. Looking into it also showed a round could
 * be opened under one buyer for another buyer's style.
 */
class SampleOpenRoundRulesTest extends TestCase
{
    private string $merch;

    private int $buyerId;

    private int $styleId;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->merch] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->buyerId = $this->makeBuyer();
        $this->styleId = $this->makeStyleFor($this->buyerId);
    }

    private function makeStyleFor(int $buyerId): int
    {
        return (int) DB::table('styles')->insertGetId([
            'company_id' => 1,
            'style_no' => 'SR-'.$this->unique(),
            'style_name' => 'Crew neck pullover',
            'buyer_id' => $buyerId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_a_round_opens_for_the_buyers_own_style(): void
    {
        $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'sample_qty' => 2,
            'priority' => 'Normal',
        ], $this->as($this->merch))->assertCreated();
    }

    public function test_another_buyers_style_is_refused_before_a_round_is_numbered(): void
    {
        $otherStyle = $this->makeStyleFor($this->makeBuyer());

        $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $otherStyle,
        ], $this->as($this->merch))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'style_not_of_buyer');

        $this->assertFalse(
            DB::table('sample_rounds')->where('style_id', $otherStyle)->exists(),
            'A refused round must not leave a numbered round behind.'
        );
    }

    public function test_a_negative_quantity_is_refused_and_the_field_is_named(): void
    {
        $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'sample_qty' => -2,
        ], $this->as($this->merch))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['details' => ['sample_qty']]]);
    }
}
