<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The sample development cycle, as the client actually runs it.
 *
 * The buyer gives the merchandiser an idea. The merchandiser passes it to the
 * designer team. The designer team makes a sample and hands it back. The
 * merchandiser sends it to the buyer. The buyer comments on style, size and
 * colour. Round two begins. When the design finally settles, the SMS product is
 * made from it — and the designer team has no part in that conversation.
 *
 * What is tested here is that shape: that each phase counts its own rounds, that
 * the sample's whereabouts are always answerable, that the designer team cannot
 * be handed work that is not theirs, and that what the buyer said survives every
 * round until the goods ship.
 */
class SampleCycleTest extends TestCase
{
    private int $buyerId;

    private int $styleId;

    private string $token;

    private int $designPhase;

    private int $developmentPhase;

    private int $smsPhase;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->buyerId = $this->makeBuyer();
        $this->styleId = $this->makeStyle($this->buyerId);

        $this->designPhase = DB::table('sample_phases')
            ->where('phase_code', 'DESIGN')->value('phase_id');
        $this->developmentPhase = DB::table('sample_phases')
            ->where('phase_code', 'DEVELOPMENT')->value('phase_id');
        $this->smsPhase = DB::table('sample_phases')
            ->where('phase_code', 'SMS')->value('phase_id');
    }

    public function test_a_sample_starts_in_design_with_the_merchandiser(): void
    {
        $response = $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'sample_qty' => 1,
        ], $this->as($this->token));

        $response->assertCreated()
            // A style begins where the work begins: with the design, before
            // anything is knitted. Naming no phase asks for the first one.
            ->assertJsonPath('data.phase_code', 'DESIGN')
            ->assertJsonPath('data.custody', 'Merchandiser')
            ->assertJsonPath('data.round_number', 1);

        $this->assertSame(
            'Designer',
            $response->json('data.phase_made_by'),
            'Design and Development are both the designer team\'s; everything after them is not.'
        );
    }

    public function test_design_comes_before_development(): void
    {
        $order = DB::table('sample_phases')
            ->where('is_active', 1)
            ->orderBy('sequence_order')
            ->pluck('phase_code')
            ->all();

        $this->assertSame(
            ['DESIGN', 'DEVELOPMENT', 'SMS', 'PRE_PROD', 'PRODUCTION', 'SHIPMENT'],
            $order,
            'The design is settled on paper before a garment is knitted from it, and the phases run in that order.'
        );
    }

    public function test_the_sample_travels_merchandiser_to_designer_to_merchandiser_to_buyer(): void
    {
        $round = $this->openRound();

        $this->handOver($round, 'Designer', 'Buyer idea passed on')
            ->assertOk()
            ->assertJsonPath('data.custody', 'Designer')
            ->assertJsonPath('data.status', 'In Development');

        $this->handOver($round, 'Merchandiser', 'Sample made')
            ->assertOk()
            ->assertJsonPath('data.custody', 'Merchandiser');

        $sent = $this->handOver($round, 'Buyer', 'Couriered');

        $sent->assertOk()
            ->assertJsonPath('data.custody', 'Buyer')
            // Reaching the buyer is what submitted has always meant here.
            ->assertJsonPath('data.status', 'Submitted');

        $this->assertNotNull(
            $sent->json('data.submitted_date'),
            'The date it went to the buyer is the date it was submitted.'
        );

        $this->assertCount(
            3,
            $this->show($round)->json('data.handovers'),
            'Every pass between hands is kept: it is what makes a delay attributable to a leg of the journey.'
        );
    }

    public function test_a_sample_can_be_confirmed_or_sent_on_without_waiting_for_the_steps_between(): void
    {
        // Straight from the maker to the buyer — no stop at the merchandiser.
        $sent = $this->openRound();
        $this->handOver($sent, 'Designer')->assertOk();
        $this->handOver($sent, 'Buyer')->assertOk()->assertJsonPath('data.custody', 'Buyer');

        // Confirmed while still with the designer: the buyer said yes on a call.
        $confirmed = $this->openRound();
        $this->handOver($confirmed, 'Designer')->assertOk();
        $this->decide($confirmed, 'Approved');

        $this->assertSame('Approved', $this->show($confirmed)->json('data.status'));
    }

    public function test_a_sample_cannot_be_handed_to_the_hands_already_holding_it(): void
    {
        $round = $this->openRound();

        $this->assertRefused(
            $this->handOver($round, 'Merchandiser'),
            'rule_violation',
            'A handover has to move the sample; recording one that does not would make the days in custody meaningless.'
        );
    }

    public function test_the_designer_team_is_not_handed_work_from_another_phase(): void
    {
        // Settle development first, so an SMS round can exist at all.
        $development = $this->openRound();
        $this->decide($development, 'Approved');

        $sms = $this->openRound($this->smsPhase);

        $this->assertRefused(
            $this->handOver($sms, 'Designer'),
            'rule_violation',
            'The client was explicit: the designer team has no part in the SMS conversation.'
        );
    }

    public function test_each_phase_counts_its_own_rounds(): void
    {
        $first = $this->openRound($this->developmentPhase);
        $this->decide($first, 'Rejected', 'Neckline.');

        // The rejection opened development round 2, in the same phase; settle it.
        $second = DB::table('sample_rounds')
            ->where('style_id', $this->styleId)
            ->where('phase_id', $this->developmentPhase)
            ->orderByDesc('round_number')->value('sample_round_id');
        $this->decide((int) $second, 'Approved');

        $sms = $this->openRound($this->smsPhase);

        $this->assertSame(
            1,
            $this->show($sms)->json('data.round_number'),
            'The SMS conversation starts at one. Numbering it 3 would put a strange figure on a sample whose conversation had barely begun.'
        );
    }

    public function test_an_sms_sample_carries_the_development_design_it_was_made_from(): void
    {
        // Explicitly the development phase: a round opened without one now
        // lands in Design, which is the phase before the garment exists.
        $development = $this->openRound($this->developmentPhase);
        $this->decide($development, 'Approved');

        $sms = $this->openRound($this->smsPhase);

        $this->assertSame(
            $development,
            $this->show($sms)->json('data.development_round_id'),
            'The SMS product is made from the development design, and reading a sample back to the design the buyer settled on is the point of recording it.'
        );
    }

    public function test_the_buyer_is_recorded_as_judging_style_size_and_colour(): void
    {
        $round = $this->openRound();
        $this->handOver($round, 'Designer');
        $this->handOver($round, 'Merchandiser');
        $this->handOver($round, 'Buyer');

        $response = $this->postJson("/api/v1/samples/{$round}/feedback", [
            'aspects' => [
                ['aspect' => 'Style', 'verdict' => 'Accepted'],
                ['aspect' => 'Size', 'verdict' => 'Change Requested', 'comment' => 'Body length 2cm long'],
                ['aspect' => 'Colour', 'verdict' => 'Change Requested', 'comment' => 'Navy too dark'],
            ],
        ], $this->as($this->token));

        $response->assertOk();

        $this->assertEqualsCanonicalizing(
            ['Size', 'Colour'],
            $response->json('data.open_aspects'),
            'A round can pass on one aspect and fail on another; the next sample is made by someone who needs to know which.'
        );

        $this->assertSame(
            'Merchandiser',
            $response->json('data.custody'),
            'A buyer who has commented has finished with the sample; custody follows the fact.'
        );
    }

    public function test_feedback_that_is_not_an_acceptance_must_say_why(): void
    {
        $round = $this->openRound();

        $response = $this->postJson("/api/v1/samples/{$round}/feedback", [
            'aspects' => [
                ['aspect' => 'Size', 'verdict' => 'Change Requested'],
            ],
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'database_error',
            'A change asked for without saying what to change cannot be acted on by whoever makes the next sample.'
        );
    }

    public function test_the_whole_cycle_reads_back_in_the_order_it_happened(): void
    {
        $development = $this->openRound();
        $this->handOver($development, 'Designer');
        $this->handOver($development, 'Merchandiser');
        $this->handOver($development, 'Buyer');
        $this->postJson("/api/v1/samples/{$development}/feedback", [
            'aspects' => [['aspect' => 'Style', 'verdict' => 'Accepted']],
        ], $this->as($this->token))->assertOk();
        $this->decide($development, 'Approved');

        $this->openRound($this->smsPhase);

        $cycle = $this->getJson(
            '/api/v1/samples/cycle?style_id='.$this->styleId.'&buyer_id='.$this->buyerId,
            $this->as($this->token)
        )->assertOk();

        // One style asked for is a list of one style, so the screen has a single
        // shape to draw whether it was given a style or not.
        $this->assertCount(1, $cycle->json('data'));

        $this->assertSame(
            ['DESIGN', 'SMS'],
            array_column($cycle->json('data.0.phases'), 'phase_code'),
            'The history reads in the order sampling actually runs, so it can be shown to a buyer or a manager as a story.'
        );

        $this->assertSame(
            'SMS / Sales',
            $cycle->json('data.0.current_phase'),
            'Where the conversation stands is the first phase that has not settled.'
        );
    }


    public function test_the_history_answers_without_being_told_a_style(): void
    {
        $first = $this->openRound();
        $this->decide($first, 'Approved');

        $otherStyle = $this->makeStyle($this->buyerId);

        $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $otherStyle,
            'sample_qty' => 1,
        ], $this->as($this->token))->assertCreated();

        $cycle = $this->getJson('/api/v1/samples/cycle', $this->as($this->token))->assertOk();

        $styles = array_column($cycle->json('data'), 'style_id');

        $this->assertContains(
            $this->styleId,
            $styles,
            'Asking what is going on should not require knowing which style to ask about first.'
        );
        $this->assertContains($otherStyle, $styles);

        $this->assertGreaterThanOrEqual(2, $cycle->json('meta.styles'));
    }

    public function test_the_history_is_newest_first(): void
    {
        $this->openRound();

        $later = $this->makeStyle($this->buyerId);

        $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $later,
            'sample_qty' => 1,
        ], $this->as($this->token))->assertCreated();

        $styles = array_column(
            $this->getJson('/api/v1/samples/cycle', $this->as($this->token))->assertOk()->json('data'),
            'style_id'
        );

        $this->assertSame(
            $later,
            $styles[0],
            'A style last worked on in January is not what somebody opening this in July is looking for.'
        );
    }

    public function test_the_history_narrows_to_what_is_still_undecided(): void
    {
        $settled = $this->openRound();
        $this->decide($settled, 'Approved');

        $open = $this->makeStyle($this->buyerId);

        $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $open,
            'sample_qty' => 1,
        ], $this->as($this->token))->assertCreated();

        $styles = array_column(
            $this->getJson('/api/v1/samples/cycle?outcome=open', $this->as($this->token))
                ->assertOk()->json('data'),
            'style_id'
        );

        $this->assertContains($open, $styles);

        $this->assertNotContains(
            $this->styleId,
            $styles,
            'A round the buyer has ruled on is the archive, not the queue.'
        );
    }

    public function test_the_history_narrows_to_whose_hands_it_is_in(): void
    {
        $round = $this->openRound();
        $this->handOver($round, 'Designer');

        $withDesigner = array_column(
            $this->getJson('/api/v1/samples/cycle?custody=Designer', $this->as($this->token))
                ->assertOk()->json('data'),
            'style_id'
        );

        $this->assertContains($this->styleId, $withDesigner);

        $withBuyer = array_column(
            $this->getJson('/api/v1/samples/cycle?custody=Buyer', $this->as($this->token))
                ->assertOk()->json('data'),
            'style_id'
        );

        $this->assertNotContains(
            $this->styleId,
            $withBuyer,
            'It is with the designer; asking what the buyer is holding must not return it.'
        );
    }

    public function test_the_history_says_when_there_is_more_of_it(): void
    {
        $this->openRound();

        $second = $this->makeStyle($this->buyerId);

        $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $second,
            'sample_qty' => 1,
        ], $this->as($this->token))->assertCreated();

        $cycle = $this->getJson('/api/v1/samples/cycle?limit=1', $this->as($this->token))->assertOk();

        $this->assertCount(1, $cycle->json('data'));

        $this->assertTrue(
            $cycle->json('meta.truncated'),
            'A page that quietly stops looks like a page with nothing more on it.'
        );
    }

    // ------------------------------------------------- sampling runs to the shipment

    public function test_an_approved_round_says_which_category_comes_next(): void
    {
        $design = $this->openRound();

        $this->assertNull(
            $this->show($design)->json('data.next_phase'),
            'Nothing comes next until the buyer has settled this one.'
        );

        $this->decide($design, 'Approved');

        $this->assertSame(
            'Development',
            $this->show($design)->json('data.next_phase.phase'),
            'A settled design is what the first garment is knitted from — approval ends a category, not the sampling.'
        );

        $development = $this->openRound($this->developmentPhase);
        $this->decide($development, 'Approved');

        $this->assertSame(
            'SMS / Sales',
            $this->show($development)->json('data.next_phase.phase'),
            'And an approved development sample is what the SMS product is made from.'
        );
    }

    public function test_the_next_category_opens_from_the_settled_one_at_round_one(): void
    {
        $development = $this->openRound($this->developmentPhase);
        $this->decide($development, 'Approved');

        $response = $this->postJson(
            "/api/v1/samples/{$development}/advance-phase",
            [],
            $this->as($this->token)
        );

        $response->assertCreated()
            ->assertJsonPath('data.phase_code', 'SMS')
            ->assertJsonPath('data.round_number', 1)
            ->assertJsonPath('data.custody', 'Merchandiser');

        $this->assertSame(
            $development,
            $response->json('data.development_round_id'),
            'The SMS product is made from the development design, and the new round says which one.'
        );

        $this->assertSame(
            $this->styleId,
            $response->json('data.style_id'),
            'It is the same style; only the conversation is new.'
        );
    }

    public function test_a_category_cannot_be_opened_from_a_sample_the_buyer_has_not_settled(): void
    {
        $development = $this->openRound();

        $this->assertRefused(
            $this->postJson("/api/v1/samples/{$development}/advance-phase", [], $this->as($this->token)),
            'phase_not_settled',
            'Making the SMS product from a design still being argued about is the mistake this exists to prevent.'
        );
    }

    public function test_sampling_only_runs_forwards(): void
    {
        $development = $this->openRound();
        $this->decide($development, 'Approved');

        $sms = $this->openRound($this->smsPhase);
        $this->decide($sms, 'Approved');

        $this->assertRefused(
            $this->postJson("/api/v1/samples/{$sms}/advance-phase", [
                'phase_id' => $this->developmentPhase,
            ], $this->as($this->token)),
            'phase_not_forward',
            'Reopening development from an SMS sample would put a settled design back in question.'
        );
    }

    public function test_a_category_may_be_skipped_when_the_buyer_does_not_run_it(): void
    {
        $preProduction = DB::table('sample_phases')
            ->where('phase_code', 'PRE_PROD')->value('phase_id');

        $development = $this->openRound();
        $this->decide($development, 'Approved');

        $this->postJson("/api/v1/samples/{$development}/advance-phase", [
            'phase_id' => $preProduction,
        ], $this->as($this->token))
            ->assertCreated()
            ->assertJsonPath('data.phase_code', 'PRE_PROD');
    }

    public function test_the_status_board_counts_the_sampling_by_category(): void
    {
        $development = $this->openRound($this->developmentPhase);
        $this->decide($development, 'Approved');
        $this->openRound($this->smsPhase);

        $board = $this->getJson(
            '/api/v1/samples/status-report?buyer_id='.$this->buyerId,
            $this->as($this->token)
        )->assertOk();

        $counts = collect($board->json('meta.phases'))->keyBy('phase_code');

        $this->assertSame(
            ['DEVELOPMENT' => 1, 'SMS' => 1, 'PRE_PROD' => 0],
            [
                'DEVELOPMENT' => $counts['DEVELOPMENT']['samples'],
                'SMS' => $counts['SMS']['samples'],
                'PRE_PROD' => $counts['PRE_PROD']['samples'],
            ],
            'Sampling runs to the shipment, so the empty categories are part of the reading: they say how far this style has got.'
        );

        $this->assertSame(
            1,
            $counts['SMS']['outstanding'],
            'What is still owed in each category is the question the board is opened for.'
        );

        $this->assertSame(
            array_sum(array_column($board->json('meta.phases'), 'samples')),
            $board->json('meta.samples'),
            'The categories have to add up to the board, or one of the two is lying.'
        );
    }


    // ------------------------------------------------- what went where, and when

    public function test_opening_a_round_starts_its_dated_trail(): void
    {
        $round = $this->openRound();

        $trail = DB::table('sample_status_history')
            ->where('sample_round_id', $round)
            ->orderBy('history_id')
            ->get();

        $this->assertCount(1, $trail);
        $this->assertNull($trail[0]->from_status, 'Nothing came before the first row.');
        $this->assertSame('Planned', $trail[0]->to_status);
        $this->assertNotNull($trail[0]->changed_at, 'A trail with no date on it answers nothing.');
    }

    public function test_every_move_is_recorded_with_its_date(): void
    {
        $round = $this->openRound();

        $this->handOver($round, 'Designer');
        $this->handOver($round, 'Merchandiser');
        $this->handOver($round, 'Buyer');
        $this->decide($round, 'Approved');

        $trail = DB::table('sample_status_history')
            ->where('sample_round_id', $round)
            ->orderBy('changed_at')->orderBy('history_id')
            ->get();

        $this->assertGreaterThanOrEqual(
            5,
            $trail->count(),
            'Opened, three handovers and a verdict are five things that happened, and each is a row.'
        );

        $this->assertSame(
            'Approved',
            $trail->last()->to_status,
            'The last thing that happened is the state it is in.'
        );

        $custody = $trail->pluck('to_custody')->filter()->values()->all();

        $this->assertSame(
            ['Merchandiser', 'Designer', 'Merchandiser', 'Buyer', 'Buyer'],
            $custody,
            'The trail is the journey, not a list of statuses: custody moves that leave the status alone are still '
            .'moves, and a verdict that leaves custody alone still gets its own row. The sample is with the buyer '
            .'until somebody records it coming back, which recording an approval does not.'
        );
    }

    public function test_the_trail_says_how_long_each_step_took(): void
    {
        $round = $this->openRound();
        $this->handOver($round, 'Designer');

        $step = DB::table('sample_status_history')
            ->where('sample_round_id', $round)
            ->orderByDesc('history_id')
            ->first();

        $this->assertNotNull(
            $step->duration_seconds,
            'Time spent in the status just left is what turns a list of dates into "eleven days with the designer".'
        );
    }

    public function test_a_trail_row_cannot_be_edited_or_removed(): void
    {
        $round = $this->openRound();

        $id = DB::table('sample_status_history')->where('sample_round_id', $round)->value('history_id');

        try {
            DB::table('sample_status_history')->where('history_id', $id)->update(['remarks' => 'rewritten']);
            $this->fail('An audit trail that can be edited is a document, not an audit trail.');
        } catch (\Illuminate\Database\QueryException $e) {
            $this->assertStringContainsString('append-only', $e->getMessage());
        }

        try {
            DB::table('sample_status_history')->where('history_id', $id)->delete();
            $this->fail('An audit trail that can be deleted from is worse than none: it looks complete.');
        } catch (\Illuminate\Database\QueryException $e) {
            $this->assertStringContainsString('append-only', $e->getMessage());
        }
    }

    public function test_the_cycle_carries_the_dated_trail(): void
    {
        $round = $this->openRound();
        $this->handOver($round, 'Designer');

        $cycle = $this->getJson(
            '/api/v1/samples/cycle?style_id='.$this->styleId,
            $this->as($this->token)
        )->assertOk();

        $trail = $cycle->json('data.0.phases.0.rounds.0.status_trail');

        $this->assertNotEmpty($trail, 'The screen that answers "why is this late" needs the dates on it.');
        $this->assertArrayHasKey('changed_on', $trail[0]);
        $this->assertArrayHasKey('days_in_previous', $trail[0]);
    }

    public function test_editing_the_board_does_not_write_a_status_row(): void
    {
        $round = $this->openRound();

        $before = DB::table('sample_status_history')->where('sample_round_id', $round)->count();

        $this->patchJson("/api/v1/samples/{$round}", [
            'yarn_position' => 'IN-HOUSE',
            'remarks' => 'Filled in on a Tuesday',
        ], $this->as($this->token))->assertOk();

        $this->assertSame(
            $before,
            DB::table('sample_status_history')->where('sample_round_id', $round)->count(),
            'A merchandiser filling in a yarn position touches this row weekly and none of it is a status change.'
        );
    }

    private function openRound(?int $phaseId = null): int
    {
        return $this->postJson('/api/v1/samples', array_filter([
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'sample_qty' => 1,
            'phase_id' => $phaseId,
        ]), $this->as($this->token))->assertCreated()->json('data.sample_round_id');
    }

    private function handOver(int $round, string $to, ?string $remarks = null)
    {
        return $this->postJson("/api/v1/samples/{$round}/hand-over", array_filter([
            'to' => $to,
            'remarks' => $remarks,
        ]), $this->as($this->token));
    }

    private function decide(int $round, string $decision, ?string $remarks = null): void
    {
        $this->postJson("/api/v1/samples/{$round}/decide", array_filter([
            'decision' => $decision,
            'decision_date' => now()->toDateString(),
            'remarks' => $remarks,
        ]), $this->as($this->token))->assertOk();
    }

    private function show(int $round)
    {
        return $this->getJson("/api/v1/samples/{$round}", $this->as($this->token))->assertOk();
    }
}
