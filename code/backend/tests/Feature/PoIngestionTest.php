<?php

namespace Tests\Feature;

use App\Models\PoStaging;
use App\Models\SourceFile;
use App\Models\User;
use App\Services\MasterSchedule\ScheduleOrderRules;
use App\Support\ActingContext;
use App\Services\PoIngestionService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * A buyer's document, from the file to a purchase order.
 *
 * What is tested here is the part a person meets: that a reading is a proposal
 * and not an order, that the refusals refuse, and that what a merchandiser
 * corrects is what the order ends up carrying.
 *
 * The reading itself is tested against the real documents in PoExtractionTest.
 * These tests stage the same fixtures directly, so they exercise the pipeline
 * without depending on the OCR service being reachable — which it will not be
 * on a build machine.
 */
class PoIngestionTest extends TestCase
{
    private string $token;

    private User $actor;

    private int $buyerId;

    private int $styleId;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token, 'user' => $this->actor] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->buyerId = $this->makeBuyer();
        $this->styleId = $this->makeStyle($this->buyerId);
    }

    // ---------------------------------------------------------------- the form

    public function test_batch_order_requires_matching_shipment_and_ccd_dates(): void
    {
        $first = $this->stage('bestseller-jackjones');
        $second = $this->stage('bestseller-jackjones');
        foreach ([$first, $second] as $reading) {
            $reading->values()->updateOrCreate(['field_key' => 'shipment_date'], ['extracted_value' => '2027-02-15']);
            $reading->values()->updateOrCreate(['field_key' => 'ccd'], ['extracted_value' => '2027-02-10']);
        }
        $second->values()->where('field_key', 'ccd')->update(['extracted_value' => '2027-02-11']);
        $style = $first->lines->first(fn ($line) => $line->quantity > 0 && filled($line->raw_data['style_no'] ?? null))?->raw_data['style_no']
            ?? $first->style->style_no;
        $payload = [
            'buyer_id' => $this->buyerId, 'style_id' => $this->styleId,
            'order_type' => 'BULK', 'order_qty' => 100, 'delivery_date' => '2027-02-15', 'ccd' => '2027-02-10',
            'buyer_po_sources' => [
                ['file_id' => $first->file_id, 'style_key' => $style],
                ['file_id' => $second->file_id, 'style_key' => $style],
            ],
        ];
        $this->postJson('/api/v1/orders', $payload, $this->as($this->token))->assertStatus(422);
        $second->values()->where('field_key', 'ccd')->update(['extracted_value' => '2027-02-10']);
        $id = $this->postJson('/api/v1/orders', $payload, $this->as($this->token))->assertCreated()
            ->assertJsonPath('data.delivery_date', '2027-02-15')->assertJsonPath('data.ccd', '2027-02-10')->json('data.po_id');
        $this->assertSame(2, DB::table('po_buyer_document_sources')->where('po_id', $id)->count());
    }

    public function test_the_form_is_data_and_comes_back_in_sections(): void
    {
        $response = $this->getJson('/api/v1/po-documents/form', $this->as($this->token))->assertOk();

        $keys = array_column($response->json('data'), 'field_key');

        foreach (['po_number', 'order_date', 'delivery_date', 'line_colour', 'line_size'] as $expected) {
            $this->assertContains(
                $expected,
                $keys,
                "Every buyer studied says {$expected} in some words or other; it is part of the common form."
            );
        }

        $this->assertContains('order', $response->json('meta.sections'));
    }

    public function test_the_schedule_columns_are_filled_as_the_field_sheet_says(): void
    {
        $poId = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->buyerId,
            'order_type' => 'BULK',
            'order_qty' => 100,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $this->as($this->token))->assertCreated()->json('data.po_id');
        DB::table('purchase_orders')->where('po_id', $poId)->update(['schedule_buyer_label' => 'ONLY- UZZAL']);

        $fields = collect($this->getJson('/api/v1/po-documents/form', $this->as($this->token))->assertOk()->json('data'))
            ->keyBy('field_key');

        // LOC and IMP are a month picked from the list.
        $this->assertSame('JAN', $fields['yarn_local_month']['options'][0]);

        // CRTFCTE is several certificates picked together.
        $certificates = $fields['certificate']['options']['compose'][0];
        $this->assertTrue($certificates['multi']);
        $this->assertContains('GRS', $certificates['options']);

        // The yarn columns are a status, three dates and a comment.
        $yarn = collect($fields['yarn_local_status']['options']['compose']);
        $this->assertSame(3, $yarn->where('type', 'date')->count());
        $this->assertContains('IN-HOUSE', $yarn->firstWhere('type', 'choice')['options']);

        // BYR NAME offers what the orders already say.
        $this->assertContains('ONLY- UZZAL', $fields['schedule_buyer_label']['options']['suggest']);

        // PROD STATUS is the field sheet's three states.
        $this->assertSame(
            ['PRODUCTION START', 'PRODUCTION ONGOING', 'PRODUCTION CLOSE'],
            $fields['production_status_note']['options']['compose'][0]['options'],
        );
    }

    public function test_the_field_sheets_prod_status_moves_the_order_like_the_sheets_own_words(): void
    {
        $this->assertSame('COMPLETED', ScheduleOrderRules::statusCode('PRODUCTION CLOSE (4TH MAY)'));
        $this->assertSame('KNITTING_IN_PROGRESS', ScheduleOrderRules::statusCode('PRODUCTION ONGOING'));
        $this->assertSame('KNITTING_IN_PROGRESS', ScheduleOrderRules::statusCode('PRODUCTION START'));
        $this->assertSame('COMPLETED', ScheduleOrderRules::statusCode('CLOSE'));
        $this->assertSame('KNITTING_IN_PROGRESS', ScheduleOrderRules::statusCode('RUNNING BW'));
        $this->assertSame('DRAFT', ScheduleOrderRules::statusCode('PO NOT RCV'));
    }

    public function test_a_buyer_can_be_given_a_field_of_their_own(): void
    {
        $response = $this->postJson('/api/v1/po-fields', [
            'label' => 'Floorset Date',
            'section' => 'delivery',
            'data_type' => 'date',
            'buyer_id' => $this->buyerId,
            'synonyms' => ['floorset date', 'floorset'],
        ], $this->as($this->token))->assertCreated();

        // The suite does not roll back, so a key may already be taken by an
        // earlier run and the second one is suffixed. What matters is that it
        // was derived from the label rather than invented by the person.
        $this->assertStringStartsWith('floorset_date', $response->json('data.field_key'));

        $fieldKey = $response->json('data.field_key');

        $mine = array_column(
            $this->getJson('/api/v1/po-documents/form?buyer_id='.$this->buyerId, $this->as($this->token))
                ->json('data'),
            'field_key'
        );

        $this->assertContains($fieldKey, $mine);

        $everyone = array_column(
            $this->getJson('/api/v1/po-documents/form', $this->as($this->token))->json('data'),
            'field_key'
        );

        $this->assertNotContains(
            $fieldKey,
            $everyone,
            'One buyer\'s extra field must not appear on every other buyer\'s form, or the form fills with boxes nobody uses.'
        );
    }

    public function test_a_field_that_came_with_the_system_cannot_be_removed(): void
    {
        $fieldId = DB::table('po_field_definitions')->where('field_key', 'po_number')->value('field_id');

        $this->assertRefused(
            $this->deleteJson('/api/v1/po-fields/'.$fieldId, [], $this->as($this->token)),
            'core_field',
            'Every buyer sends an order number. Removing the box for it would break every document.'
        );
    }

    // ---------------------------------------------------------------- reviewing

    public function test_a_read_document_waits_for_a_person(): void
    {
        $staging = $this->stage('celio');

        $this->assertSame(
            '60129278',
            $staging->po_number,
            'CELIO writes it as "Purchase Order Nr", which is a synonym on the field rather than a parser of its own.'
        );

        $this->assertNotSame('Confirmed', $staging->review_status);

        $this->assertSame(
            0,
            DB::table('purchase_orders')->where('buyer_id', $this->buyerId)->count(),
            'Nothing reaches purchase_orders without a person confirming it. That is the whole design.'
        );
    }

    public function test_a_correction_is_recorded_as_a_correction(): void
    {
        $staging = $this->stage('celio');

        $this->patchJson("/api/v1/po-documents/{$staging->staging_id}", [
            'fields' => ['po_number' => '60129279'],
        ], $this->as($this->token))->assertOk();

        $row = DB::table('po_staging_values')
            ->where('staging_id', $staging->staging_id)
            ->where('field_key', 'po_number')
            ->first();

        $this->assertSame('60129278', $row->extracted_value, 'What the machine read never changes.');
        $this->assertSame('60129279', $row->final_value);
        $this->assertSame(
            1,
            (int) $row->was_corrected,
            'A field corrected on twenty orders is a field whose synonyms are wrong, and only the record says so.'
        );
    }

    public function test_an_order_with_no_recognised_lines_is_refused(): void
    {
        $staging = $this->stage('celio');
        $this->completeRequiredFields($staging);

        DB::table('po_staging_lines')->where('staging_id', $staging->staging_id)->delete();

        $this->assertRefused(
            $this->postJson("/api/v1/po-documents/{$staging->staging_id}/confirm", [], $this->as($this->token)),
            'rule_violation',
            'An order with no colour and size lines is an order for nothing.'
        );
    }

    public function test_an_order_whose_colours_are_all_unknown_is_refused(): void
    {
        $staging = $this->stage('celio');

        $this->completeRequiredFields($staging);

        // The lines were read but nothing matched our colours, which is the
        // normal state of a first order from a new buyer.
        DB::table('po_staging_lines')
            ->where('staging_id', $staging->staging_id)
            ->update(['colour_id' => null, 'size_id' => null]);

        $this->assertRefused(
            $this->postJson("/api/v1/po-documents/{$staging->staging_id}/confirm", [], $this->as($this->token)),
            'rule_violation',
            'The older version of this wrote the order anyway and left it empty, which is worse than refusing.'
        );
    }

    public function test_a_required_field_the_document_never_answered_is_refused(): void
    {
        // The client marks a field required and no document answers it. Which
        // fields are required is data, so the refusal comes from the database
        // rather than from whichever screen happens to be calling.
        $fieldKey = $this->postJson('/api/v1/po-fields', [
            'label' => 'Shipping Mark '.$this->unique(),
            'section' => 'production',
            'data_type' => 'text',
            'buyer_id' => $this->buyerId,
            'is_required' => true,
        ], $this->as($this->token))->assertCreated()->json('data.field_key');

        $staging = $this->stage('celio');

        // Everything else filled in, so the refusal can only be about this one.
        $this->resolveLines($staging, [$fieldKey]);

        $response = $this->postJson("/api/v1/po-documents/{$staging->staging_id}/confirm", [], $this->as($this->token));

        $this->assertRefused(
            $response,
            'rule_violation',
            'Which fields are required is data, so the check belongs where the data is.'
        );

        $this->assertStringContainsString(
            'Shipping Mark',
            (string) $response->json('error.message'),
            'The refusal has to name what is missing, or the merchandiser has to guess.'
        );
    }

    public function test_a_confirmed_document_becomes_an_order_with_its_lines(): void
    {
        $staging = $this->stage('celio');
        $this->resolveLines($staging);

        $response = $this->postJson(
            "/api/v1/po-documents/{$staging->staging_id}/confirm",
            [],
            $this->as($this->token)
        )->assertOk();

        $poId = $response->json('data.confirmed_po_id');

        $this->assertNotNull($poId);
        $this->assertSame('Confirmed', $response->json('data.review_status'));

        $order = DB::table('purchase_orders')->where('po_id', $poId)->first();

        $this->assertSame($this->buyerId, (int) $order->buyer_id);
        $this->assertSame($this->styleId, (int) $order->style_id);

        $this->assertSame(
            DB::table('po_staging_lines')->where('staging_id', $staging->staging_id)->count(),
            DB::table('po_items')->where('po_id', $poId)->count(),
            'Every line read is a line to knit.'
        );

        $this->assertEqualsWithDelta(
            (float) DB::table('po_staging_lines')->where('staging_id', $staging->staging_id)->sum('quantity'),
            (float) $order->order_qty,
            0.01,
            'The order quantity is the sum of its items, maintained by the database rather than by whoever last typed it.'
        );
    }

    public function test_the_buyers_own_fields_survive_the_confirmation(): void
    {
        $staging = $this->stage('celio');
        $this->resolveLines($staging);

        $this->patchJson("/api/v1/po-documents/{$staging->staging_id}", [
            'fields' => ['incoterm' => 'FOB CHITTAGONG'],
        ], $this->as($this->token))->assertOk();

        $poId = $this->postJson("/api/v1/po-documents/{$staging->staging_id}/confirm", [], $this->as($this->token))
            ->assertOk()
            ->json('data.confirmed_po_id');

        $this->assertSame(
            'FOB CHITTAGONG',
            DB::table('purchase_order_extras')
                ->where('po_id', $poId)
                ->where('field_key', 'incoterm')
                ->value('field_value'),
            'A field with no column of its own is still why somebody books a vessel. Losing it on confirmation would be worse than never reading it.'
        );
    }

    public function test_a_document_cannot_be_confirmed_twice(): void
    {
        $staging = $this->stage('celio');
        $this->resolveLines($staging);

        $this->postJson("/api/v1/po-documents/{$staging->staging_id}/confirm", [], $this->as($this->token))->assertOk();

        $this->assertRefused(
            $this->postJson("/api/v1/po-documents/{$staging->staging_id}/confirm", [], $this->as($this->token)),
            'rule_violation',
            'A buyer resending the same mail must not become a second order for the same goods.'
        );
    }

    public function test_the_queue_puts_the_least_certain_first(): void
    {
        $this->stage('celio');
        $this->stage('strauss');

        $queue = $this->getJson('/api/v1/po-documents', $this->as($this->token))->assertOk();

        $this->assertNotEmpty($queue->json('data'));

        $statuses = array_column($queue->json('data'), 'review_status');

        $this->assertNotContains(
            'Confirmed',
            array_slice($statuses, 0, 1),
            'The queue exists to be worked through; what is finished belongs at the bottom of it.'
        );
    }

// ------------------------------------------------- knowing who sent it

    public function test_a_buyer_is_recognised_by_the_brand_they_run(): void
    {
        // CELIO's order says CELIO in its brand line and never names the company
        // our own books file it under, which is the ordinary case: we file by
        // the company and the document is printed by the label.
        // The suite does not roll back, so an earlier run's label would be
        // recognised instead of this one's. There is only one brand in the
        // document to test with.
        $this->forgetBrand('CELIO');

        $brandBuyer = $this->makeBuyer();

        DB::table('buyers')->where('buyer_id', $brandBuyer)->update(['buyer_name' => 'Celio Sourcing '.$this->unique()]);

        DB::table('buyer_brands')->insert([
            'buyer_id' => $brandBuyer,
            'brand_code' => 'CELIO',
            'brand_name' => 'CELIO',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $staging = $this->stage('celio', matchBuyer: true);

        $this->assertSame(
            $brandBuyer,
            (int) $staging->buyer_id,
            'A buyer that sells three labels is recognised by any of them, or every first order from them is filed by hand.'
        );
    }

    public function test_an_unrecognised_buyer_is_hinted_at_by_the_brand_not_the_country(): void
    {
        $this->forgetBrand('CELIO');

        $staging = $this->stage('celio', matchBuyer: true);

        $this->assertNull($staging->buyer_id, 'No buyer on file sells this label.');

        $this->assertSame(
            'CELIO',
            $staging->detected_buyer_text,
            'The hint used to be the first line of capitals in the letterhead, which on a French order is "FRANCE". '
            .'A country is never the buyer, and offering one as a guess reads as a system that cannot read.'
        );
    }

// ------------------------------------------------- taking it out of the queue

    public function test_a_reading_can_be_removed_from_the_queue(): void
    {
        $staging = $this->stage('celio');
        $fileId = $staging->file_id;

        $this->deleteJson("/api/v1/po-documents/{$staging->staging_id}", [], $this->as($this->token))
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        $this->assertDatabaseMissing('po_staging', ['staging_id' => $staging->staging_id]);

        $this->assertSame(
            0,
            DB::table('po_staging_values')->where('staging_id', $staging->staging_id)->count(),
            'What was read goes with the reading.'
        );

        $this->assertDatabaseMissing('source_files', ['file_id' => $fileId]);
    }

    public function test_the_file_goes_too_so_the_same_document_can_be_read_again(): void
    {
        $staging = $this->stage('celio');
        $checksum = DB::table('source_files')->where('file_id', $staging->file_id)->value('checksum_sha256');

        $this->deleteJson("/api/v1/po-documents/{$staging->staging_id}", [], $this->as($this->token))->assertOk();

        $this->assertSame(
            0,
            DB::table('source_files')->where('checksum_sha256', $checksum)->count(),
            'A file left behind with no reading against it answers every future upload of the same document with '
            .'"this has been uploaded before" and nothing to show for it.'
        );
    }

    public function test_the_same_file_sent_again_is_read_again_unless_somebody_worked_on_it(): void
    {
        $first = $this->stage('celio');
        $document = json_decode(file_get_contents(base_path('tests/Fixtures/po/celio.json')), true);
        DB::table('source_files')->where('file_id', $first->file_id)->update(['ocr_tables' => json_encode($document['pages'])]);

        $again = (new \ReflectionClass(PoIngestionService::class))->getMethod('readAgainUntouched');
        $again->setAccessible(true);
        ActingContext::set($this->actor, 1, 'test');

        $result = $again->invoke(app(PoIngestionService::class), SourceFile::query()->find($first->file_id));

        $this->assertNotNull($result, 'A reading nobody touched is read again with the reader as it is now.');
        $this->assertNotSame($first->staging_id, $result['staging']->staging_id);
        $this->assertDatabaseMissing('po_staging', ['staging_id' => $first->staging_id]);
        $this->assertSame('60129278', $result['staging']->po_number);

        // Somebody corrects it: from then on it is theirs.
        DB::table('po_staging_values')->where('staging_id', $result['staging']->staging_id)->limit(1)->update(['final_value' => 'CORRECTED']);

        $this->assertNull(
            $again->invoke(app(PoIngestionService::class), SourceFile::query()->find($first->file_id)),
            'A reading a merchandiser corrected is never thrown away for a fresh one.'
        );
    }

    public function test_a_confirmed_document_cannot_be_removed(): void
    {
        $staging = $this->stage('celio');
        $this->resolveLines($staging);

        $this->postJson("/api/v1/po-documents/{$staging->staging_id}/confirm", [], $this->as($this->token))->assertOk();

        $response = $this->deleteJson("/api/v1/po-documents/{$staging->staging_id}", [], $this->as($this->token));

        $this->assertRefused(
            $response,
            'staging_already_confirmed',
            'This row is where a live order came from. An order whose document cannot be produced six months later '
            .'is an order nobody can defend.'
        );

        $this->assertDatabaseHas('po_staging', ['staging_id' => $staging->staging_id]);
    }

    // ---------------------------------------------------------------- fixtures

    /**
     * Remove a label left behind by an earlier run of the suite.
     *
     * The suite starts from a fresh database but does not roll back between
     * tests, so a brand created by one test is still there for the next. Names
     * that have to match a real document cannot be made unique.
     */
    private function forgetBrand(string $code): void
    {
        DB::table('buyer_brands')->where('brand_code', $code)->delete();
    }

    /**
     * Stage one of the real documents without calling the reading service.
     *
     * The service is the client's own machine and is not reachable from a build
     * machine. What it returned for these ten documents is on file, which is the
     * part that matters: the pipeline is exercised against real output rather
     * than against something invented to suit it.
     */
    public function test_a_page_cut_short_is_reported_as_a_page_not_as_lost_pages(): void
    {
        // The service sets one document-level flag when any single page hit its
        // output limit. Every page is still read; what is lost is the bottom of
        // a crowded one. The first wording sent people to check the last page
        // of an order that had been read perfectly.
        $document = json_decode(
            file_get_contents(base_path('tests/Fixtures/po/gms.json')),
            true
        );
        $document['token_limit_exceeded'] = true;

        $file = SourceFile::query()->create([
            'company_id' => 1,
            'buyer_id' => $this->buyerId,
            'file_name' => 'dense-'.$this->unique().'.pdf',
            'storage_path' => 'buyer-documents/test/dense.pdf',
            'file_type' => 'pdf',
            'document_kind' => 'purchase_order',
            'file_size_bytes' => 4096,
            'checksum_sha256' => hash('sha256', 'dense'.microtime()),
            'received_via' => 'upload',
            'parse_status' => 'Pending',
            'ocr_status' => 'Completed',
            'ocr_page_count' => $document['page_count'],
        ]);

        ActingContext::set($this->actor, 1, 'test');

        $stage = (new \ReflectionClass(PoIngestionService::class))->getMethod('stage');
        $stage->setAccessible(true);
        $result = $stage->invoke(app(PoIngestionService::class), $file, $document);

        $warning = collect($result['warnings'])
            ->first(fn (string $w) => str_contains($w, 'single pass'));

        $this->assertNotNull($warning, 'A truncated page has to be said out loud.');
        $this->assertStringNotContainsString(
            'later pages',
            $warning,
            'The later pages are read. Sending somebody to look for them wastes their time.'
        );
    }

    public function test_the_service_status_is_not_read_as_a_document_id(): void
    {
        // A literal path declared after po-documents/{id} is swallowed by it,
        // and the screen gets a 500 instead of an answer. It happened.
        Http::fake([
            '*/ready' => Http::response(['status' => 'ready', 'ocr' => 'ready'], 200),
        ]);

        $this->getJson('/api/v1/po-documents/service-status', $this->as($this->token))
            ->assertOk()
            ->assertJsonPath('data.ready', true);
    }

    // ------------------------------------------------- a file that never read

    public function test_a_file_the_service_could_not_read_is_still_findable(): void
    {
        // Exactly the state the reading service's outage left behind: a file
        // taken in, marked failed, with no reading to stand for it.
        $file = SourceFile::query()->create([
            'company_id' => 1,
            'buyer_id' => $this->buyerId,
            'file_name' => 'unread-'.$this->unique().'.pdf',
            'storage_path' => 'buyer-documents/test/unread.pdf',
            'file_type' => 'pdf',
            'document_kind' => 'purchase_order',
            'file_size_bytes' => 2048,
            'checksum_sha256' => hash('sha256', 'unread'.microtime()),
            'received_via' => 'upload',
            'parse_status' => 'Failed',
            'ocr_status' => 'Failed',
            'ocr_error' => 'The reading service is running but cannot read anything at the moment.',
        ]);

        // The queue is readings, and there is no reading — so it is not there.
        $queue = $this->getJson('/api/v1/po-documents', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertNotContains(
            $file->file_id,
            array_column($queue, 'file_id'),
            'A file that never became a reading has nothing to show in the queue.'
        );

        // It must still be somewhere, or the merchandiser has to upload again.
        $unread = $this->getJson('/api/v1/po-documents/files/unread', $this->as($this->token))
            ->assertOk()->json('data');

        $mine = collect($unread)->firstWhere('file_id', $file->file_id);

        $this->assertNotNull($mine, 'An uploaded file must never simply disappear.');
        $this->assertSame('Failed', $mine['parse_status']);
        $this->assertNotEmpty($mine['ocr_error'], 'Say why, so somebody knows whether to wait or to fix it.');
    }

    public function test_a_file_that_read_is_not_listed_as_unread(): void
    {
        $staging = $this->stage('gms');

        $unread = $this->getJson('/api/v1/po-documents/files/unread', $this->as($this->token))
            ->assertOk()->json('data');

        $this->assertNotContains(
            $staging->file_id,
            array_column($unread, 'file_id'),
            'A file that was read is in the queue, not on the list of things still to read.'
        );
    }

    private function stage(string $fixture, bool $matchBuyer = false): PoStaging
    {
        $document = json_decode(
            file_get_contents(base_path("tests/Fixtures/po/{$fixture}.json")),
            true
        );

        $file = SourceFile::query()->create([
            'company_id' => 1,
            // Left empty where the test is about recognising the buyer.
            'buyer_id' => $matchBuyer ? null : $this->buyerId,
            'file_name' => $fixture.'.pdf',
            'storage_path' => 'buyer-documents/test/'.$fixture.'.pdf',
            'file_type' => 'pdf',
            'document_kind' => 'purchase_order',
            'file_size_bytes' => 1024,
            'checksum_sha256' => hash('sha256', $fixture.microtime()),
            'received_via' => 'upload',
            'parse_status' => 'Pending',
            'ocr_status' => 'Completed',
            'ocr_page_count' => $document['page_count'],
        ]);

        // Outside a request there is no acting company, and every buyer lookup
        // is scoped to one. Established here so the recognition being tested
        // has the same view of the books that a signed-in person would.
        ActingContext::set($this->actor, 1, 'test');

        $stage = (new \ReflectionClass(PoIngestionService::class))->getMethod('stage');
        $stage->setAccessible(true);

        $result = $stage->invoke(app(PoIngestionService::class), $file, $document);

        $staging = $result['staging'];

        // The buyer and style are references the rest of the system joins on.
        // Staging runs outside a request here, so the company scope that
        // resolves the buyer has no acting company to work from, and these
        // fixtures name real buyers' styles rather than this test's.
        $staging->forceFill(array_filter([
            'buyer_id' => $matchBuyer ? null : $this->buyerId,
            'style_id' => $this->styleId,
        ], fn ($v) => $v !== null))->save();

        return $staging->refresh();
    }

    /**
     * Fill in the required fields the document did not answer.
     *
     * Which is the ordinary case, not a contrived one: CELIO's order states its
     * price per line and never as a heading, so the merchandiser types it once.
     * The screen will not let them confirm until they have.
     */
    private function completeRequiredFields(PoStaging $staging, array $skip = []): void
    {
        $required = \App\Models\PoFieldDefinition::formFor($staging->buyer_id)
            ->where('is_required', true)
            ->where('is_line_field', false);

        $answers = [];

        foreach ($required as $field) {
            if (in_array($field->field_key, $skip, true)) {
                continue;
            }

            if (blank($staging->fresh()->load('values')->valueOf($field->field_key))) {
                $answers[$field->field_key] = match ($field->data_type) {
                    'date' => now()->addMonth()->toDateString(),
                    'number', 'money' => '10',
                    default => 'Filled in by the merchandiser',
                };
            }
        }

        if ($answers !== []) {
            $this->patchJson("/api/v1/po-documents/{$staging->staging_id}", [
                'fields' => $answers,
            ], $this->as($this->token))->assertOk();
        }
    }

    /** Give every line a colour and a size, as a merchandiser would on the screen. */
    private function resolveLines(PoStaging $staging, array $skip = []): void
    {
        $colourId = DB::table('colours')->value('colour_id');
        $sizeId = DB::table('sizes')->value('size_id');

        DB::table('po_staging_lines')
            ->where('staging_id', $staging->staging_id)
            ->update(['colour_id' => $colourId, 'size_id' => $sizeId]);

        // One colour and one size across every line would collide on po_items'
        // unique key, so only the first line is kept for the confirmation tests.
        $keep = DB::table('po_staging_lines')
            ->where('staging_id', $staging->staging_id)
            ->orderBy('staging_line_id')
            ->value('staging_line_id');

        DB::table('po_staging_lines')
            ->where('staging_id', $staging->staging_id)
            ->where('staging_line_id', '!=', $keep)
            ->delete();

        // A purchase order number is unique per company and these tests confirm
        // the same document several times over, which no two real orders do.
        $unique = $staging->po_number.'-'.$this->unique();

        $staging->forceFill(['po_number' => $unique])->save();

        DB::table('po_staging_values')
            ->where('staging_id', $staging->staging_id)
            ->where('field_key', 'po_number')
            ->update(['final_value' => $unique]);

        $this->completeRequiredFields($staging, $skip);
    }
}
