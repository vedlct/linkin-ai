<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\Buyer;
use App\Models\BuyerBrand;
use App\Models\Colour;
use App\Models\PoFieldDefinition;
use App\Models\PoStaging;
use App\Models\PoStagingValue;
use App\Models\Size;
use App\Models\SourceFile;
use App\Models\Style;
use App\Services\Ocr\OcrClient;
use App\Services\Ocr\PoExtractor;
use App\Services\Ocr\SpreadsheetReader;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * A buyer's purchase order, from the file they sent to an order in the system.
 *
 * Four steps, and a person between the third and the fourth:
 *
 *   1. The file is kept whole, with its checksum. The same file twice is
 *      recognised as the same file rather than becoming a second order.
 *   2. It is read — by the OCR service if it is a document, by opening it if it
 *      is a spreadsheet. What comes back is kept alongside the file.
 *   3. The extractor reads our form out of it, and everything lands in
 *      po_staging with the confidence it was read at.
 *   4. A merchandiser looks at it and confirms. Only then does a purchase order
 *      exist.
 *
 * Step four is not a formality. Reading these ten documents, OCR turned CELIO's
 * "Origin of Fabric" into "Original of Fabric" and lost a digit from a
 * quantity — and a purchase order is a commitment to knit several thousand
 * garments. Everything up to the confirmation is a proposal.
 */
class PoIngestionService
{
    public function __construct(
        private readonly OcrClient $ocr,
        private readonly SpreadsheetReader $spreadsheets,
    ) {}

    private function disk(): string
    {
        return (string) config('erp.attachment_disk', 'local');
    }

    // ---------------------------------------------------------------- receiving

    /**
     * Take a file in, read it, and stage what it says.
     *
     * @return array{file: SourceFile, staging: ?PoStaging, warnings: array<int, string>}
     */
    public function ingest(UploadedFile $file, ?int $buyerId = null, string $documentKind = 'purchase_order'): array
    {
        $stored = $this->store($file, $buyerId, $documentKind);

        if ($stored['duplicate']) {
            // The same file, sent twice — which happens whenever a buyer resends
            // a mail. Hand back what was made of it the first time rather than
            // making a second order from it.
            $again = $this->readAgainUntouched($stored['file'], $buyerId);

            if ($again !== null) {
                return $again;
            }

            return [
                'file' => $stored['file'],
                'staging' => $stored['file']->staging()->latest('staging_id')->first(),
                'warnings' => ['This file has been uploaded before. Showing what was read from it then.'],
            ];
        }

        return $this->read($stored['file']);
    }

    /**
     * The same file sent again, read again from what the reading service
     * returned the first time — no second trip to the service.
     *
     * The reader gets better; a PO sent again should be read as well as a new
     * one is, not shown as it was read months ago. Only where nobody has
     * touched that first reading: one somebody has corrected, reviewed or
     * confirmed is theirs, and is shown as they left it.
     *
     * @return array{file: SourceFile, staging: ?PoStaging, warnings: array<int, string>}|null
     */
    private function readAgainUntouched(SourceFile $file, ?int $buyerId = null): ?array
    {
        $staging = $file->staging()->latest('staging_id')->first();
        $pages = json_decode((string) $file->ocr_tables, true);

        if ($staging === null || ! is_array($pages) || $pages === []) {
            return null;
        }

        $touched = $staging->isConfirmed()
            || ! in_array($staging->review_status, ['Pending', 'Needs Attention'], true)
            || $staging->reviewed_by !== null
            || $staging->values()->whereNotNull('final_value')->exists();

        if ($touched) {
            return null;
        }

        // The values and the lines go with it — the database cascades them.
        $staging->delete();

        // The buyer is recognised again too, unless this upload named one: the
        // first reading's guess is stored on the file, and was the reader's.
        $file->forceFill(['buyer_id' => $buyerId])->save();

        $result = $this->stage($file, [
            'page_count' => (int) ($file->ocr_page_count ?: count($pages)),
            'token_limit_exceeded' => false,
            'pages' => $pages,
        ]);

        $result['warnings'][] = 'This file has been uploaded before. It was read again with the latest reader.';

        return $result;
    }

    /**
     * Read a file already on record. Separate from ingest() so a failed reading
     * can be tried again without the buyer having to send the file once more.
     *
     * @return array{file: SourceFile, staging: ?PoStaging, warnings: array<int, string>}
     */
    public function read(SourceFile $file): array
    {
        $absolute = Storage::disk($this->disk())->path($file->storage_path);

        $file->forceFill([
            'ocr_status' => $file->needsOcr() ? 'Running' : 'Not Required',
            'ocr_started_at' => now(),
            'ocr_error' => null,
            'parse_status' => 'Parsing',
        ])->save();

        try {
            $document = $file->needsOcr()
                ? $this->ocr->read($absolute, $file->file_name)
                : $this->spreadsheets->read($absolute);
        } catch (DomainRuleException $e) {
            $file->forceFill([
                'ocr_status' => $file->needsOcr() ? 'Failed' : 'Not Required',
                'ocr_error' => Str::limit($e->getMessage(), 480),
                'parse_status' => 'Failed',
                'error_summary' => Str::limit($e->getMessage(), 480),
            ])->save();

            throw $e;
        }

        $file->forceFill([
            'ocr_status' => $file->needsOcr() ? 'Completed' : 'Not Required',
            'ocr_provider' => $file->needsOcr() ? $this->ocr->endpoint() : 'spreadsheet',
            'ocr_page_count' => $document['page_count'],
            'ocr_text' => $this->plainText($document['pages']),
            'ocr_tables' => json_encode($document['pages'], JSON_UNESCAPED_UNICODE),
            'ocr_completed_at' => now(),
        ])->save();

        return $this->stage($file, $document);
    }

    /**
     * @param  array{page_count: int, token_limit_exceeded: bool, pages: array<int, array<string, mixed>>}  $document
     * @return array{file: SourceFile, staging: ?PoStaging, warnings: array<int, string>}
     */
    private function stage(SourceFile $file, array $document): array
    {
        $text = $this->plainText($document['pages']);

        // Read once with everyone's form, so the brand is known before the buyer
        // is looked for: a CELIO order says CELIO in its brand line and never
        // names the company our own books file it under.
        $read = (new PoExtractor)->read($document['pages']);

        $plain = array_map(fn ($reading) => (string) $reading['value'], $read['fields']);

        // The buyer decides which form is read, because a buyer may have fields
        // of their own. Recognised from the document where the upload did not
        // say — most people upload a file without stopping to pick a buyer.
        $buyer = $file->buyer_id
            ? Buyer::query()->find($file->buyer_id)
            : $this->recogniseBuyer($text, $plain);

        // Read again where that buyer has fields of their own to look for.
        if ($buyer !== null && PoFieldDefinition::query()->where('buyer_id', $buyer->buyer_id)->where('is_active', 1)->exists()) {
            $read = (new PoExtractor($buyer->buyer_id))->read($document['pages']);
            $plain = array_map(fn ($reading) => (string) $reading['value'], $read['fields']);
        }

        $warnings = $read['warnings'];

        // Every page was read; one or more of them was too dense to finish. The
        // reading service transcribes a page at a time and stops at its output
        // limit, so what is lost is the bottom of a crowded page — usually the
        // last rows of a long size table — not the pages after it. Saying "the
        // later pages may be missing" sent people to check page 27 of a
        // 27-page order that had been read perfectly.
        if ($document['token_limit_exceeded']) {
            $warnings[] = 'One or more pages held more text than the reading service '
                .'transcribes in a single pass, so some rows near the bottom of a crowded '
                .'page may be missing. Check the line list against the document before '
                .'confirming.';
        }

        if ($buyer === null) {
            $warnings[] = 'The buyer could not be recognised from the document. Choose one before confirming.';
        }

        $required = PoFieldDefinition::formFor($buyer?->buyer_id)
            ->where('is_required', true)
            ->where('is_line_field', false);

        $missing = $required->filter(fn ($field) => ! isset($read['fields'][$field->field_key]))->count();

        $staging = DB::transaction(function () use ($file, $buyer, $read, $missing, $document, $text, $plain) {
            $fields = $read['fields'];

            $staging = PoStaging::query()->create([
                'company_id' => $file->company_id,
                'file_id' => $file->file_id,
                'template_id' => $file->template_id,
                'raw_data' => ['pages' => $document['page_count'], 'fields' => count($fields)],
                'po_number' => Str::limit($fields['po_number']['value'] ?? '', 39, ''),
                'buyer_id' => $buyer?->buyer_id,
                'detected_buyer_text' => $buyer === null ? $this->buyerHint($text, $plain) : null,
                'style_id' => $this->matchStyle($fields['style_no']['value'] ?? null, $buyer?->buyer_id),
                'order_qty' => $this->decimal($fields['order_qty']['value'] ?? null),
                'unit_price' => $this->decimal($fields['unit_price']['value'] ?? null),
                'currency_code' => $this->currency($fields['currency']['value'] ?? null, $text),
                'order_date' => $fields['order_date']['value'] ?? null,
                'delivery_date' => $fields['delivery_date']['value'] ?? null,
                'review_status' => $missing > 0 ? 'Needs Attention' : 'Pending',
                'match_confidence' => $this->overallConfidence($fields),
                'fields_extracted' => count($fields),
                'fields_required_missing' => $missing,
                'validation_errors' => $read['warnings'] ?: null,
            ]);

            foreach ($fields as $key => $reading) {
                PoStagingValue::query()->create([
                    'staging_id' => $staging->staging_id,
                    'field_key' => $key,
                    'extracted_value' => Str::limit((string) $reading['value'], 999, ''),
                    'confidence' => $reading['confidence'],
                    'source_page' => $reading['page'] ?: null,
                    'source_label' => Str::limit((string) $reading['label'], 159, ''),
                ]);
            }

            foreach ($read['lines'] as $index => $line) {
                $staging->lines()->create([
                    'source_row_no' => $index + 1,
                    'raw_data' => $line,
                    'line_ref' => $line['line_ref'] ?? null,
                    'colour_text' => $line['colour_text'] ?? null,
                    'colour_code' => $line['colour_code'] ?? null,
                    'colour_id' => $this->matchColour($line['colour_text'] ?? null),
                    'size_text' => $line['size_text'] ?? null,
                    'size_id' => $this->matchSize($line['size_text'] ?? null),
                    'quantity' => $line['quantity'] ?? null,
                    'unit_price' => $line['unit_price'] ?? null,
                    'ean_code' => $line['ean_code'] ?? null,
                    'sku_code' => $line['sku_code'] ?? null,
                    'destination' => $line['destination'] ?? null,
                    'pack_qty' => $line['pack_qty'] ?? null,
                    'box_count' => $line['box_count'] ?? null,
                    'line_amount' => $line['line_amount'] ?? null,
                    'confidence' => $line['confidence'] ?? null,
                    'source_page' => $line['source_page'] ?? null,
                ]);
            }

            return $staging;
        });

        $file->forceFill([
            'buyer_id' => $buyer?->buyer_id ?? $file->buyer_id,
            'parse_status' => $missing > 0 ? 'Partially Parsed' : 'Parsed',
            'parsed_at' => now(),
            'rows_detected' => count($read['lines']),
            'rows_parsed' => count($read['lines']),
            'rows_failed' => 0,
            'parse_log' => $warnings ?: null,
        ])->save();

        return [
            'file' => $file->refresh(),
            'staging' => $staging->load(['lines', 'values', 'buyer', 'style']),
            'warnings' => $warnings,
        ];
    }

    // ---------------------------------------------------------------- reviewing

    /**
     * Record what the merchandiser made of a field.
     *
     * The machine's reading is never overwritten. A field the person changed is
     * flagged as changed, and that flag is the whole basis on which the reading
     * gets better: a field corrected on twenty orders is a field whose synonyms
     * are wrong, and the record says so without anyone having to notice.
     *
     * @param  array<string, string|null>  $values
     */
    public function reviseFields(PoStaging $staging, array $values): PoStaging
    {
        if ($staging->isConfirmed()) {
            throw new DomainRuleException(
                'This order has already been confirmed. Change the order itself, not the document it came from.',
                'staging_already_confirmed',
            );
        }

        DB::transaction(function () use ($staging, $values) {
            foreach ($values as $key => $value) {
                $value = $value === null ? null : trim($value);

                $row = PoStagingValue::query()->firstOrNew([
                    'staging_id' => $staging->staging_id,
                    'field_key' => $key,
                ]);

                // A field the document never mentioned, typed in by hand, is not
                // a correction — there was nothing to correct.
                $row->was_corrected = $row->exists
                    && $row->extracted_value !== null
                    && $row->extracted_value !== $value;

                $row->final_value = $value;
                $row->save();
            }

            $this->syncHeader($staging);
        });

        return $staging->refresh()->load(['lines', 'values', 'buyer', 'style']);
    }

    /**
     * Copy the fields that have a home on po_staging into their columns.
     *
     * They are duplicated on purpose: the queue is sorted and filtered by buyer,
     * date and quantity, and asking that of a table of key-value rows would be
     * slow and unreadable. po_staging_values stays the record of what was read.
     */
    private function syncHeader(PoStaging $staging): void
    {
        // Never a confirmed document. This used to reset review_status to
        // Pending on its way past, which handed a second confirmation to
        // anyone who pressed the button twice — and the only thing that stopped
        // a second purchase order being written was the order number's unique
        // key. The database refuses a confirmed row; this must not un-confirm it
        // first.
        if ($staging->isConfirmed()) {
            return;
        }

        $staging->load('values');

        $value = fn (string $key) => $staging->valueOf($key);

        $staging->forceFill(array_filter([
            'po_number' => Str::limit((string) $value('po_number'), 39, '') ?: null,
            'order_qty' => $this->decimal($value('order_qty')),
            'unit_price' => $this->decimal($value('unit_price')),
            'order_date' => $value('order_date'),
            'delivery_date' => $value('delivery_date'),
            'currency_code' => $this->currency($value('currency'), ''),
        ], fn ($v) => $v !== null))->save();

        $required = PoFieldDefinition::formFor($staging->buyer_id)
            ->where('is_required', true)
            ->where('is_line_field', false);

        $missing = $required->filter(fn ($field) => blank($value($field->field_key)))->count();

        $staging->forceFill([
            'fields_required_missing' => $missing,
            'review_status' => $missing > 0 ? 'Needs Attention' : 'Pending',
        ])->save();
    }

    /**
     * Turn a reviewed document into a purchase order.
     *
     * sp_confirm_staged_po does the work, and it is the only path from a read
     * document into purchase_orders. Every refusal — already confirmed, no
     * buyer, a required field empty, no line whose colour and size we recognise
     * — is its refusal, not this method's. Two implementations of one rule drift,
     * and the database is the one that an import or a second client also meets.
     *
     * What is left here is what the procedure cannot see: writing the fields
     * that have a column of their own onto po_staging first, so it has something
     * to copy.
     */
    public function confirm(PoStaging $staging, ?string $remarks = null): PoStaging
    {
        $staging->load(['values', 'lines']);

        $this->syncHeader($staging);
        $this->applyMappedColumns($staging);

        $result = StoredProcedure::callReturning(
            'sp_confirm_staged_po',
            [$staging->staging_id, ActingContext::userId()],
            ['po_id'],
        );

        if ($remarks !== null) {
            $staging->forceFill(['review_remarks' => $remarks])->save();
        }

        // The procedure knows the order's own columns; the buyer's own fields it
        // copies wholesale. What it does not do is name the order's file, which
        // is how a figure is traced back to the document six months later.
        DB::table('purchase_order_extras')
            ->where('po_id', $result['po_id'])
            ->whereNull('source_file_id')
            ->update(['source_file_id' => $staging->file_id]);

        return $staging->refresh()->load(['lines', 'values', 'buyer', 'style', 'confirmedOrder']);
    }

    /**
     * Put the confirmed values into the po_staging columns the procedure reads.
     *
     * A field with a maps_to_column is one of the order's own — the price, the
     * dates, the remarks — and the staging row carries those as columns so the
     * queue can be sorted by them. This copies the person's answers across
     * before the procedure looks.
     */
    private function applyMappedColumns(PoStaging $staging): void
    {
        $mapped = PoFieldDefinition::formFor($staging->buyer_id)
            ->where('is_line_field', false)
            ->filter(fn ($field) => $field->isMapped());

        $attributes = [];

        foreach ($mapped as $field) {
            $value = $staging->valueOf($field->field_key);

            if (blank($value)) {
                continue;
            }

            // Only the columns po_staging actually has. remarks and the rest
            // belong to purchase_orders and are carried by the procedure.
            if (in_array($field->maps_to_column, ['po_number', 'order_qty', 'unit_price', 'order_date', 'delivery_date', 'currency_code'], true)) {
                $attributes[$field->maps_to_column] = $value;
            }
        }

        if ($attributes !== []) {
            $staging->forceFill($attributes)->save();
        }
    }

    /**
     * Remove a reading that should never have been in the queue.
     *
     * Distinct from rejecting it. A rejection is a decision — we saw this order
     * and we are not making it — and it stays on the record with a reason.
     * Discarding is for the file that was uploaded by mistake: the wrong
     * document, somebody's test, a page scanned twice. Keeping those forever
     * makes the queue a place people stop reading.
     *
     * Never a confirmed one. That row is where a live purchase order came from,
     * and an order whose document cannot be produced six months later is an
     * order nobody can defend.
     *
     * The file goes with it when nothing else was read from it. It has to: the
     * same file is recognised by its checksum, so a file left behind with no
     * reading against it would answer every future upload of the same document
     * with "this has been uploaded before" and nothing to show.
     */
    public function discard(PoStaging $staging): void
    {
        if ($staging->isConfirmed()) {
            throw new DomainRuleException(
                'This document became purchase order '
                .($staging->confirmedOrder?->po_number ?? '#'.$staging->confirmed_po_id)
                .', so it is the record of where that order came from and cannot be removed. '
                .'Withdraw the order instead.',
                'staging_already_confirmed',
            );
        }

        $file = $staging->file;

        DB::transaction(function () use ($staging, $file) {
            // The values and the lines go with it — the database cascades them.
            $staging->delete();

            if ($file === null) {
                return;
            }

            $othersRead = PoStaging::query()
                ->where('file_id', $file->file_id)
                ->exists();

            if ($othersRead) {
                return;
            }

            $path = $file->storage_path;

            $file->delete();

            // Last, and outside the row's own deletion: a file removed from disk
            // cannot be put back if the transaction rolls up behind it.
            if ($path) {
                Storage::disk($this->disk())->delete($path);
            }
        });
    }

    public function reject(PoStaging $staging, string $reason): PoStaging
    {
        if ($staging->isConfirmed()) {
            throw new DomainRuleException(
                'This document has already become an order and cannot be rejected. Cancel the order instead.',
                'staging_already_confirmed',
            );
        }

        $staging->forceFill([
            'review_status' => 'Rejected',
            'reviewed_by' => ActingContext::userId(),
            'reviewed_at' => now(),
            'review_remarks' => $reason,
        ])->save();

        return $staging->refresh();
    }

    // ---------------------------------------------------------------- storing

    /**
     * @return array{file: SourceFile, duplicate: bool}
     */
    private function store(UploadedFile $file, ?int $buyerId, string $documentKind): array
    {
        $limit = (int) config('erp.ocr.max_file_mb', 25) * 1024 * 1024;

        if ($file->getSize() > $limit) {
            throw new DomainRuleException(
                sprintf('That file is larger than the %d MB limit.', (int) config('erp.ocr.max_file_mb', 25)),
                'file_too_large',
            );
        }

        // Taken before the move: afterwards the upload is gone, and a checksum
        // of the stored copy would only prove the store agrees with itself.
        $checksum = hash_file('sha256', $file->getRealPath()) ?: null;
        $companyId = ActingContext::companyId();

        $existing = SourceFile::query()
            ->where('company_id', $companyId)
            ->where('checksum_sha256', $checksum)
            ->first();

        if ($existing !== null) {
            return ['file' => $existing, 'duplicate' => true];
        }

        $extension = strtolower($file->getClientOriginalExtension() ?: 'bin');

        $path = $file->storeAs(
            sprintf('buyer-documents/%d/%s', $companyId, now()->format('Y-m')),
            sprintf('%s.%s', Str::uuid(), $extension),
            $this->disk(),
        );

        if ($path === false) {
            throw new DomainRuleException(
                'The file could not be saved. Try again, or ask an administrator to check the storage.',
                'file_not_stored',
            );
        }

        return [
            'file' => SourceFile::query()->create([
                'company_id' => $companyId,
                'buyer_id' => $buyerId,
                'file_name' => $file->getClientOriginalName(),
                'storage_path' => $path,
                'file_type' => $this->fileType($extension),
                'document_kind' => $documentKind,
                'file_size_bytes' => $file->getSize() ?: 0,
                'checksum_sha256' => $checksum,
                'received_via' => 'upload',
                'uploaded_by' => ActingContext::userId(),
                'parse_status' => 'Pending',
                'ocr_status' => in_array($extension, ['xlsx', 'xlsm', 'csv'], true) ? 'Not Required' : 'Pending',
            ]),
            'duplicate' => false,
        ];
    }

    private function fileType(string $extension): string
    {
        return match ($extension) {
            'xlsx', 'xlsm', 'xls' => 'excel',
            'csv' => 'csv',
            'pdf' => 'pdf',
            default => 'other',
        };
    }

    // ---------------------------------------------------------------- matching

    /**
     * Which buyer sent this.
     *
     * By name, by code, and by the brands they run — CELIO's order says CELIO in
     * its letterhead and its brand line and never says the name of the company
     * we file it under, and a buyer that sells three labels is recognised by any
     * of them.
     *
     * A document names its buyer many times, so each mention counts and the
     * buyer with the most evidence wins — added up over everything that names
     * them, so MGF (Victoria's Secret), named as MGF and as PINK, beats plain
     * MGF, named only as MGF. Short names are matched on a word boundary:
     * "H&M" inside "SHOP H&MART" is not H&M, and a two-letter code matches
     * almost anything.
     *
     * The buyer's own name counts three times a brand. Brands are often plain
     * words — BESTSELLER sells ONLY and OBJECT — and "only the French courts"
     * in KARIBAN's terms, or "Object: Material certificate" in a GMS order, is
     * not BESTSELLER. A brand that is a single plain word is taken only where
     * the document prints it as a brand is printed, in capitals.
     *
     * A name written as initials — GMS — is also found spelled out: "Global
     * Management Services Ltd." is what GMS puts at the top of its orders.
     *
     * @param  array<string, string>  $read  fields the extractor already found
     */
    private function recogniseBuyer(string $text, array $read = []): ?Buyer
    {
        $haystack = mb_strtolower($text);
        $brand = mb_strtolower(trim((string) ($read['brand'] ?? '')));

        $count = function (string $needle) use ($haystack): int {
            $needle = mb_strtolower(trim($needle));

            if (mb_strlen($needle) < 3) {
                return 0;
            }

            return mb_strlen($needle) >= 6
                ? substr_count($haystack, $needle)
                // Short enough to appear inside another word by accident.
                : (int) preg_match_all('/(?<![\p{L}\p{N}])'.preg_quote($needle, '/').'(?![\p{L}\p{N}])/u', $haystack);
        };

        $best = null;
        $bestScore = 0;

        foreach (Buyer::query()->where('status', 'active')->get() as $buyer) {
            $score = 0;

            // The name, the code, and each part of a name like "GMS / P&C" or
            // "MGF (Victoria's Secret)".
            $names = [$buyer->buyer_name, $buyer->buyer_code];

            foreach (preg_split('/[\/()]+/u', (string) $buyer->buyer_name) ?: [] as $part) {
                $names[] = $part;
            }

            foreach (array_unique(array_filter(array_map('trim', $names))) as $name) {
                $score += 3 * $count($name);

                // Initials, spelled out in the document: GMS as Global Management Services.
                if (preg_match('/^[A-Z]{2,5}$/', $name)) {
                    $spelled = implode('\s+', array_map(fn ($letter) => $letter.'[a-z]+', str_split($name)));
                    $score += 3 * (int) preg_match_all('/'.$spelled.'/u', $text);
                }
            }

            foreach (BuyerBrand::query()->where('buyer_id', $buyer->buyer_id)->get() as $label) {
                foreach (array_filter([$label->brand_name, $label->brand_code]) as $needle) {
                    $needle = trim($needle);

                    // A brand named in the document's own brand field is worth
                    // more than the same word appearing in an address.
                    if ($brand !== '' && $brand === mb_strtolower($needle)) {
                        $score += 10;

                        continue;
                    }

                    $score += preg_match('/^\p{L}+$/u', $needle)
                        ? (int) preg_match_all('/(?<![\p{L}\p{N}])'.preg_quote(mb_strtoupper($needle), '/').'(?![\p{L}\p{N}])/u', $text)
                        : $count($needle);
                }
            }

            if ($score > $bestScore) {
                $best = $buyer;
                $bestScore = $score;
            }
        }

        return $best;
    }

    /**
     * The words that looked most like a buyer, for a person to judge.
     *
     * The brand first, because a document that says "Brand: CELIO" has named the
     * buyer whatever our own books call them. Then the letterhead — but not the
     * country sitting under it, which is what this used to offer: an order from
     * CELIO came back saying the buyer might be "FRANCE".
     *
     * @param  array<string, string>  $read
     */
    private function buyerHint(string $text, array $read = []): ?string
    {
        $brand = trim((string) ($read['brand'] ?? ''));

        if ($brand !== '') {
            return Str::limit($brand, 159, '');
        }

        foreach (preg_split('/\R/u', $text) ?: [] as $line) {
            $line = trim($line);

            if ($line === '' || mb_strlen($line) > 60) {
                continue;
            }

            // A letterhead is short and in capitals — and so is the country
            // beneath it, and the word FAX, and the page number.
            if ($line !== mb_strtoupper($line) || ! preg_match('/[A-Z]{3}/', $line)) {
                continue;
            }

            if ($this->isNotACompany($line)) {
                continue;
            }

            return Str::limit($line, 159, '');
        }

        return null;
    }

    /**
     * Words that appear in a letterhead and never name the buyer.
     *
     * Countries above all: every one of the studied orders prints one in capitals
     * within three lines of the company that sent it.
     */
    private function isNotACompany(string $line): bool
    {
        $flat = mb_strtolower(preg_replace('/[^a-z ]/i', '', $line) ?? $line);
        $flat = trim(preg_replace('/\s+/', ' ', $flat) ?? $flat);

        $notNames = [
            'france', 'denmark', 'germany', 'italy', 'spain', 'belgium', 'sweden', 'austria',
            'bangladesh', 'china', 'hong kong', 'turkey', 'great britain', 'united kingdom',
            'usa', 'united states', 'netherlands', 'poland', 'portugal', 'switzerland',
            'purchase order', 'order sheet', 'invoice', 'fax', 'tel', 'phone', 'email',
            'page', 'master', 'bestellung', 'total', 'address', 'headquarters',
        ];

        foreach ($notNames as $word) {
            if ($flat === $word || str_starts_with($flat, $word.' ')) {
                return true;
            }
        }

        return false;
    }

    private function matchStyle(?string $styleNo, ?int $buyerId): ?int
    {
        if (blank($styleNo)) {
            return null;
        }

        return Style::query()
            ->when($buyerId, fn ($q) => $q->where('buyer_id', $buyerId))
            ->where('style_no', trim($styleNo))
            ->value('style_id');
    }

    private function matchColour(?string $text): ?int
    {
        if (blank($text)) {
            return null;
        }

        $needle = trim($text);

        return Colour::query()
            ->where(fn ($q) => $q->where('colour_name', $needle)->orWhere('colour_code', $needle))
            ->value('colour_id');
    }

    private function matchSize(?string $text): ?int
    {
        if (blank($text)) {
            return null;
        }

        return Size::query()->where('size_label', trim($text))->value('size_id');
    }

    // ---------------------------------------------------------------- values

    /**
     * How well the document was read, in one figure.
     *
     * The average of the field confidences, which is a blunt measure and is
     * meant to be: it decides the order of the review queue, not whether
     * anything is believed. What is believed is decided by a person.
     *
     * @param  array<string, array{confidence: float}>  $fields
     */
    private function overallConfidence(array $fields): ?float
    {
        if ($fields === []) {
            return 0.0;
        }

        return round(array_sum(array_column($fields, 'confidence')) / count($fields), 2);
    }

    private function decimal(?string $value): ?float
    {
        if (blank($value)) {
            return null;
        }

        $clean = preg_replace('/[^\d.\-]/', '', $value) ?? '';

        return is_numeric($clean) ? (float) $clean : null;
    }

    /**
     * The currency, which every one of the studied orders states somewhere even
     * where it never labels it.
     */
    private function currency(?string $value, string $text): ?string
    {
        // Only a currency the books hold: an order priced in one we have no row
        // for would fail to save at all, and the whole reading would be lost.
        // BESTSELLER's sample orders are priced in DKK.
        $known = DB::table('currencies')->pluck('currency_code')
            ->map(fn ($code) => preg_quote(strtoupper((string) $code), '/'))
            ->all();

        if ($known === []) {
            return null;
        }

        $pattern = '/\b('.implode('|', $known).')\b/';
        $candidate = strtoupper(trim((string) $value));

        if (preg_match($pattern, $candidate, $m)) {
            return $m[1];
        }

        if ($text !== '' && preg_match($pattern, $text, $m)) {
            return $m[1];
        }

        return null;
    }


    /** @param  array<int, array<string, mixed>>  $pages */
    private function plainText(array $pages): string
    {
        return implode("\n\n", array_map(
            fn ($page) => (string) ($page['full_page_text'] ?? ''),
            $pages
        ));
    }
}
