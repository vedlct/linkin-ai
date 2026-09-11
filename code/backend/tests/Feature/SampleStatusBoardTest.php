<?php

namespace Tests\Feature;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * The sample status board — the workbook the merchandising team circulates.
 *
 * The client's file is one sheet per buyer/brand with thirteen columns, re-typed
 * by hand every few days. What is tested here is the part a spreadsheet cannot
 * do for them: that the sheets come out cut the same way, that a promise of yarn
 * is not counted as yarn in the building, that a cleared field actually clears,
 * and that the two facts the sheet leaves to the reader — how late a submission
 * was, and what is overdue now — are worked out rather than typed.
 */
class SampleStatusBoardTest extends TestCase
{
    private int $buyerId;

    private int $styleId;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->buyerId = $this->makeBuyer();
        $this->styleId = $this->makeStyle($this->buyerId);
    }

    public function test_a_round_carries_the_whole_status_line(): void
    {
        $type = DB::table('sample_types')->where('type_code', 'PP')->value('sample_type_id');

        $response = $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'brand' => 'VEROMODA',
            'sample_type_id' => $type,
            'sample_name' => '3 COMBO PP SAMPLE',
            'sample_qty' => 6,
            'merchandiser_name' => 'SHAZAL/MAHFUZ',
            'designer_name' => 'Mr.Tofiz',
            'yarn_position' => 'IN-HOUSE',
            'trims_position' => 'IN-HOUSE',
            'required_by_date' => '2026-03-18',
            'priority' => 'Urgent',
        ], $this->as($this->token));

        $response->assertCreated()
            ->assertJsonPath('data.brand', 'VEROMODA')
            ->assertJsonPath('data.sample_type', 'PP Sample')
            ->assertJsonPath('data.merchandiser', 'SHAZAL/MAHFUZ')
            ->assertJsonPath('data.designer', 'Mr.Tofiz')
            ->assertJsonPath('data.priority', 'Urgent')
            // The buyer's own wording survives beside the tidied type: "3 COMBO
            // PP" says something "PP Sample" does not.
            ->assertJsonPath('data.sample_name', '3 COMBO PP SAMPLE');
    }

    public function test_yarn_in_house_is_read_from_the_position_but_a_promise_does_not_count(): void
    {
        $inHouse = $this->openRound(['yarn_position' => 'AVAILABLE IN-HOUSE']);
        $promised = $this->openRound(['yarn_position' => 'YARN WILL INHOUSE 7-2-26']);

        $this->assertTrue(
            $this->show($inHouse)->json('data.yarn_in_house'),
            'Yarn stated as in-house should count as in-house without anyone ticking a second box.'
        );

        $this->assertFalse(
            $this->show($promised)->json('data.yarn_in_house'),
            'A date the yarn will arrive is a promise. Counting it as stock reports a factory ready to knit when it is waiting.'
        );
    }

    public function test_the_board_is_revised_without_touching_the_buyer_decision(): void
    {
        $round = $this->openRound([
            'yarn_position' => 'NEED YARN',
            'priority' => 'Urgent',
            'priority_note' => 'Buyer meeting on the 15th',
        ]);

        $response = $this->patchJson("/api/v1/samples/{$round}", [
            'yarn_position' => 'IN-HOUSE',
            'received_date' => '2026-03-20',
            'merchandiser_comment' => 'APPROVED',
            // No longer urgent: the note goes, and an explicit null is how it
            // goes. An omitted key means "leave it alone".
            'priority' => 'Normal',
            'priority_note' => null,
        ], $this->as($this->token));

        $response->assertOk()
            ->assertJsonPath('data.yarn_position', 'IN-HOUSE')
            ->assertJsonPath('data.yarn_in_house', true)
            ->assertJsonPath('data.merchandiser_comment', 'APPROVED')
            ->assertJsonPath('data.priority', 'Normal')
            ->assertJsonPath('data.priority_note', null)
            // A position report is not a verdict.
            ->assertJsonPath('data.status', 'Planned')
            ->assertJsonPath('data.decision', null);
    }

    public function test_a_late_submission_reports_its_own_delay(): void
    {
        $round = $this->openRound(['required_by_date' => '2026-03-18']);

        $response = $this->patchJson("/api/v1/samples/{$round}", [
            'received_date' => '2026-03-21',
        ], $this->as($this->token));

        $response->assertOk()->assertJsonPath('data.delay_days', 3);

        $this->assertFalse(
            $response->json('data.is_overdue'),
            'A sample that has landed is late, not outstanding. Only what is still owed is overdue.'
        );
    }

    public function test_what_is_still_owed_past_its_date_is_overdue(): void
    {
        $round = $this->openRound([
            'required_by_date' => now()->subWeek()->toDateString(),
        ]);

        $this->assertTrue(
            $this->show($round)->json('data.is_overdue'),
            'A sample past its ex-factory date with nothing received is what the board exists to surface.'
        );
    }

    public function test_the_board_is_cut_by_brand_where_a_buyer_runs_several(): void
    {
        $this->openRound(['brand' => 'VEROMODA']);
        $this->openRound(['brand' => 'VEROMODA']);
        $this->openRound(['brand' => 'REBEL']);

        $groups = collect($this->getJson(
            '/api/v1/samples/status-report?buyer_id='.$this->buyerId,
            $this->as($this->token)
        )->assertOk()->json('data'))
            ->keyBy('group');

        $this->assertSame(
            2,
            $groups['VEROMODA']['totals']['samples'] ?? null,
            'One buyer with two brands is two sheets, exactly as the workbook is circulated.'
        );
        $this->assertSame(1, $groups['REBEL']['totals']['samples'] ?? null);
    }

    public function test_two_buyers_selling_the_same_brand_keep_separate_sheets(): void
    {
        $otherBuyer = $this->makeBuyer();
        $otherStyle = $this->makeStyle($otherBuyer);

        // Unique per run: the suite does not roll back, so a fixed brand would
        // pick up the sheets left by the last run and count four.
        $brand = 'SHARED LABEL '.$this->unique();

        $this->openRound(['brand' => $brand]);

        $this->postJson('/api/v1/samples', [
            'buyer_id' => $otherBuyer,
            'style_id' => $otherStyle,
            'sample_qty' => 1,
            'brand' => $brand,
        ], $this->as($this->token))->assertCreated();

        $sheets = collect($this->getJson(
            '/api/v1/samples/status-report?brand='.urlencode($brand),
            $this->as($this->token)
        )->assertOk()->json('data'));

        $this->assertCount(
            2,
            $sheets,
            'A brand name is not an identity. Two buyers selling under the same one must not have their samples merged onto one sheet.'
        );
    }

    public function test_a_buyer_with_no_brand_prints_under_its_own_name(): void
    {
        $this->openRound();

        $buyerName = DB::table('buyers')->where('buyer_id', $this->buyerId)->value('buyer_name');

        $groups = collect($this->getJson(
            '/api/v1/samples/status-report?buyer_id='.$this->buyerId,
            $this->as($this->token)
        )->assertOk()->json('data'))
            ->pluck('group');

        $this->assertTrue(
            $groups->contains($buyerName),
            'A buyer that runs one label still gets a sheet — under its own name.'
        );
    }

    public function test_outstanding_only_leaves_out_what_has_already_landed(): void
    {
        $landed = $this->openRound(['required_by_date' => '2026-03-18']);
        $this->patchJson("/api/v1/samples/{$landed}", [
            'received_date' => '2026-03-19',
        ], $this->as($this->token))->assertOk();

        $owed = $this->openRound(['required_by_date' => '2026-03-18']);

        $ids = collect($this->getJson(
            '/api/v1/samples/status-report?outstanding_only=1&buyer_id='.$this->buyerId,
            $this->as($this->token)
        )->assertOk()->json('data'))
            ->flatMap(fn ($group) => collect($group['rows'])->pluck('sample_round_id'))
            ->all();

        $this->assertContains($owed, $ids);
        $this->assertNotContains(
            $landed,
            $ids,
            'The board is asked what is still being waited on; a sample already received is not.'
        );
    }

    public function test_the_next_round_inherits_who_is_chasing_it_but_not_the_old_dates(): void
    {
        $round = $this->openRound([
            'brand' => 'VEROMODA',
            'merchandiser_name' => 'SHAZAL/MAHFUZ',
            'designer_name' => 'Mr.Tofiz',
            'yarn_position' => 'IN-HOUSE',
            'required_by_date' => '2026-03-18',
        ]);

        $this->patchJson("/api/v1/samples/{$round}", [
            'received_date' => '2026-03-19',
            'merchandiser_comment' => 'REJECT FROM ECI OFFICE, HAND FEEL PROBLEM',
        ], $this->as($this->token))->assertOk();

        $next = $this->postJson("/api/v1/samples/{$round}/decide", [
            'decision' => 'Rejected',
            'decision_date' => now()->toDateString(),
            'remarks' => 'Hand feel.',
        ], $this->as($this->token))->assertOk()->json('data.next_round.sample_round_id');

        $carried = $this->show($next);

        $carried->assertJsonPath('data.brand', 'VEROMODA')
            ->assertJsonPath('data.merchandiser', 'SHAZAL/MAHFUZ')
            ->assertJsonPath('data.designer', 'Mr.Tofiz')
            ->assertJsonPath('data.yarn_in_house', true)
            // The dates and the comment belong to the round the buyer ruled on.
            // Copied forward, a fresh round would look already answered.
            ->assertJsonPath('data.received_date', null)
            ->assertJsonPath('data.merchandiser_comment', null);
    }

    public function test_a_sample_belongs_to_whoever_raised_it_unless_told_otherwise(): void
    {
        $round = $this->openRound();

        $this->assertSame(
            'Merchandising User',
            $this->show($round)->json('data.merchandiser'),
            'A sample raised by someone is theirs to chase. Asked for every time, the field is left blank and the board shows work nobody owns.'
        );
    }

    public function test_a_brand_is_chosen_from_the_buyer_s_own_list(): void
    {
        $brandId = DB::table('buyer_brands')->insertGetId([
            'buyer_id' => $this->buyerId,
            'brand_code' => 'VM-'.$this->unique(),
            'brand_name' => 'Vero Moda',
        ]);

        $round = $this->openRound(['brand_id' => $brandId]);

        $this->show($round)
            ->assertJsonPath('data.brand', 'Vero Moda')
            ->assertJsonPath('data.report_group', 'Vero Moda');
    }

    public function test_a_sample_cannot_wear_another_buyer_s_brand(): void
    {
        $otherBuyer = $this->makeBuyer();

        $foreignBrand = DB::table('buyer_brands')->insertGetId([
            'buyer_id' => $otherBuyer,
            'brand_code' => 'OTH-'.$this->unique(),
            'brand_name' => 'Somebody Else',
        ]);

        $this->assertRefused(
            $this->postJson('/api/v1/samples', [
                'buyer_id' => $this->buyerId,
                'style_id' => $this->styleId,
                'sample_qty' => 1,
                'brand_id' => $foreignBrand,
            ], $this->as($this->token)),
            'brand_not_of_buyer',
            'The board is cut by brand, so a sample filed under another buyer\'s brand would print on a sheet that goes to the wrong people.'
        );
    }

    public function test_a_pair_of_merchandisers_reads_as_a_pair(): void
    {
        $second = DB::table('users')->where('email', 'management@linkin.ai')->value('user_id');
        $first = DB::table('users')->where('email', 'merch@linkin.ai')->value('user_id');

        $round = $this->openRound([
            'merchandiser_id' => $first,
            'merchandiser_2_id' => $second,
        ]);

        $this->assertSame(
            'Merchandising User / Management User',
            $this->show($round)->json('data.merchandiser'),
            'The sheets are owned by two people as often as by one — "SHAZAL/MAHFUZ" — and the board should say so.'
        );
    }

    public function test_a_typed_name_still_owns_a_row_when_the_person_has_no_login(): void
    {
        $round = $this->openRound(['merchandiser_name' => 'SHAZAL/MAHFUZ']);

        $this->assertSame(
            'SHAZAL/MAHFUZ',
            $this->show($round)->json('data.merchandiser'),
            'An imported sheet names people who have no account. A row with no owner at all is worse than one owned by a name.'
        );
    }

    public function test_the_board_says_how_many_rounds_a_style_has_run_to(): void
    {
        $first = $this->openRound();

        $this->postJson("/api/v1/samples/{$first}/decide", [
            'decision' => 'Rejected',
            'decision_date' => now()->toDateString(),
            'remarks' => 'Measurements.',
        ], $this->as($this->token))->assertOk();

        $this->assertSame(
            2,
            $this->show($first)->json('data.total_rounds'),
            'A sample on its fourth attempt is not going well — and that is the one thing a spreadsheet row cannot show, because it does not know about its siblings.'
        );
    }

    public function test_a_photograph_can_be_attached_read_back_and_removed(): void
    {
        $round = $this->openRound();

        $upload = $this->postJson("/api/v1/samples/{$round}/attachments", [
            'file' => UploadedFile::fake()->image('IMG_2451.jpg'),
            'kind' => 'Buyer Comment',
            'caption' => 'Buyer marked the neckline',
        ], $this->as($this->token));

        $upload->assertCreated()
            ->assertJsonPath('data.file_name', 'IMG_2451.jpg')
            ->assertJsonPath('data.kind', 'Buyer Comment')
            ->assertJsonPath('data.is_image', true);

        $attachmentId = $upload->json('data.attachment_id');
        $stored = DB::table('sample_attachments')
            ->where('attachment_id', $attachmentId)
            ->first(['storage_path', 'checksum_sha256']);

        $this->assertStringNotContainsString(
            'IMG_2451',
            $stored->storage_path,
            'What lands in the file store is generated. A buyer file called "comments (2).pdf" must not become a path.'
        );

        $this->assertMatchesRegularExpression(
            '/^[0-9a-f]{64}$/',
            (string) $stored->checksum_sha256,
            'A file replaced beneath its record should be detectable by an integrity sweep, which needs a checksum to sweep against.'
        );

        $this->get("/api/v1/samples/{$round}/attachments/{$attachmentId}", $this->as($this->token))
            ->assertOk()
            ->assertDownload('IMG_2451.jpg');

        $this->assertCount(1, $this->show($round)->json('data.attachments'));

        $this->deleteJson(
            "/api/v1/samples/{$round}/attachments/{$attachmentId}",
            [],
            $this->as($this->token)
        )->assertNoContent();

        $this->assertFalse(
            Storage::disk(config('erp.attachment_disk'))->exists($stored->storage_path),
            'Removing an attachment should take the file with it, not leave it on the disk forever.'
        );
    }

    public function test_another_company_cannot_read_a_sample_photograph(): void
    {
        $round = $this->openRound();

        $attachmentId = $this->postJson("/api/v1/samples/{$round}/attachments", [
            'file' => UploadedFile::fake()->image('sample.jpg'),
        ], $this->as($this->token))->assertCreated()->json('data.attachment_id');

        ['token' => $disl] = $this->signIn('merch@linkin.ai', companyId: 2);

        $this->assertRefused(
            $this->getJson("/api/v1/samples/{$round}/attachments/{$attachmentId}", $this->as($disl)),
            'not_found',
            'A photograph of an unreleased garment must be no more visible across companies than the sample itself.'
        );
    }

    /**
     * @param  array<string, mixed>  $board
     */
    private function openRound(array $board = []): int
    {
        return $this->postJson('/api/v1/samples', [
            'buyer_id' => $this->buyerId,
            'style_id' => $this->styleId,
            'sample_qty' => 1,
        ] + $board, $this->as($this->token))->assertCreated()->json('data.sample_round_id');
    }

    private function show(int $round)
    {
        return $this->getJson("/api/v1/samples/{$round}", $this->as($this->token))->assertOk();
    }
}
