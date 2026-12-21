<?php

namespace App\Http\Controllers;

use App\Models\PoFieldDefinition;
use App\Models\PoStaging;
use App\Models\PoStagingLine;
use App\Models\PurchaseOrder;
use App\Models\SourceFile;
use App\Services\Ocr\OcrClient;
use App\Services\PoIngestionService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Reading a buyer's purchase order, and confirming what was read.
 *
 * Two screens sit on this: the upload, and the review. The review is the one
 * that matters — it is where a person looks at what the machine made of a
 * document and says yes. Everything this returns is shaped for that: each field
 * carries what was read, what it was read from, and how sure the reading was, so
 * the screen can put the doubtful ones in front of the reader first.
 */
class PoIngestionController extends Controller
{
    public function __construct(
        private readonly PoIngestionService $ingestion,
        private readonly OcrClient $ocr,
    ) {}

    /**
     * The form itself.
     *
     * Held as data, so this is a query rather than a constant. A buyer's own
     * fields come back alongside everyone's, which is what lets one screen serve
     * every buyer without showing anybody a box they never fill in.
     */
    public function form(Request $request): JsonResponse
    {
        $data = $request->validate([
            'buyer_id' => ['nullable', 'integer', 'exists:buyers,buyer_id'],
        ]);

        $fields = PoFieldDefinition::formFor($data['buyer_id'] ?? null);

        return ApiResponse::ok(
            $fields->map(fn (PoFieldDefinition $f) => [
                'field_key' => $f->field_key,
                'label' => $f->label,
                'section' => $f->section,
                'data_type' => $f->data_type,
                'is_core' => $f->is_core,
                'is_required' => $f->is_required,
                'is_line_field' => $f->is_line_field,
                'buyer_id' => $f->buyer_id,
                'sort_order' => $f->sort_order,
                'options' => $this->optionsOf($f),
                'help_text' => $f->help_text,
                'maps_to_column' => $f->maps_to_column,
            ])->values(),
            [
                'sections' => ['order', 'style', 'commercial', 'delivery', 'production', 'line'],
                'buyer_id' => $data['buyer_id'] ?? null,
                'ocr_available' => $this->ocr->enabled(),
            ],
        );
    }

    /** Columns whose values the form may offer back as choices. */
    private const SUGGESTED_FROM = ['schedule_buyer_label'];

    /**
     * A field's choices as the form draws them.
     *
     * Most are fixed in the catalogue. One that says suggest_from is offered
     * what the orders already say in that column — BYR NAME as the sheet names
     * the buyer and the merchandiser — most used first, so the common one is
     * picked rather than typed a sixth way.
     */
    private function optionsOf(PoFieldDefinition $f): mixed
    {
        $column = is_array($f->options) ? ($f->options['suggest_from'] ?? null) : null;

        if (! in_array($column, self::SUGGESTED_FROM, true)) {
            return $f->options;
        }

        return [
            'suggest' => PurchaseOrder::query()
                ->whereNotNull($column)
                ->where($column, '<>', '')
                ->groupBy($column)
                ->orderByRaw('COUNT(*) DESC')
                ->limit(300)
                ->pluck($column)
                ->map(fn ($v) => trim((string) $v))
                ->unique()
                ->values(),
        ];
    }

    /**
     * Add a field the buyers started sending and we have nowhere to put.
     *
     * Deliberately easy. The alternative — a merchandiser typing it into the
     * remarks box — is what makes a field unreportable forever.
     */
    public function addField(Request $request): JsonResponse
    {
        $data = $request->validate([
            'label' => ['required', 'string', 'max:80'],
            'section' => ['required', 'in:order,style,commercial,delivery,production,line'],
            'data_type' => ['required', 'in:text,number,date,money,boolean,longtext'],
            'buyer_id' => ['nullable', 'integer', 'exists:buyers,buyer_id'],
            'is_required' => ['nullable', 'boolean'],
            // What the buyers call it, so the extractor finds it next time
            // without anybody editing code.
            'synonyms' => ['nullable', 'array'],
            'synonyms.*' => ['string', 'max:80'],
            'help_text' => ['nullable', 'string', 'max:255'],
        ]);

        $field = PoFieldDefinition::query()->create([
            'field_key' => $this->keyFor($data['label'], $data['section']),
            'label' => $data['label'],
            'section' => $data['section'],
            'data_type' => $data['data_type'],
            'buyer_id' => $data['buyer_id'] ?? null,
            'is_core' => false,
            'is_required' => (bool) ($data['is_required'] ?? false),
            'is_line_field' => $data['section'] === 'line',
            'is_active' => true,
            // After the fields that came with the system, in the order they were
            // added — which is the order the person who added them expects.
            'sort_order' => (int) PoFieldDefinition::query()->max('sort_order') + 10,
            'synonyms' => $data['synonyms'] ?? [$data['label']],
            'help_text' => $data['help_text'] ?? null,
            'created_by' => \App\Support\ActingContext::userId(),
        ]);

        return response()->json(['data' => [
            'field_key' => $field->field_key,
            'label' => $field->label,
            'section' => $field->section,
            'data_type' => $field->data_type,
            'is_core' => false,
            'is_required' => $field->is_required,
            'is_line_field' => $field->is_line_field,
            'buyer_id' => $field->buyer_id,
            'sort_order' => $field->sort_order,
            'options' => null,
            'help_text' => $field->help_text,
            'maps_to_column' => null,
        ]], 201);
    }

    public function removeField(int $fieldId): JsonResponse
    {
        $field = PoFieldDefinition::query()->findOrFail($fieldId);

        if ($field->is_core) {
            return ApiResponse::error(
                'core_field',
                'That field came with the system and every buyer uses it. It cannot be removed.',
                422,
            );
        }

        // Retired, not deleted. Orders already read under it keep their values,
        // and a field removed by mistake can come back.
        $field->forceFill(['is_active' => false])->save();

        return ApiResponse::ok(['field_key' => $field->field_key, 'is_active' => false]);
    }

    // ---------------------------------------------------------------- documents

    /** Upload a purchase order and have it read. */
    public function upload(Request $request): JsonResponse
    {
        $data = $request->validate([
            'file' => [
                'required', 'file',
                'mimes:pdf,png,jpg,jpeg,webp,tif,tiff,xlsx,xlsm,csv',
                'max:'.((int) config('erp.ocr.max_file_mb', 25) * 1024),
            ],
            'buyer_id' => ['nullable', 'integer', 'exists:buyers,buyer_id'],
            'document_kind' => ['nullable', 'in:purchase_order,invoice,packing_list,other'],
        ]);

        $result = $this->ingestion->ingest(
            $request->file('file'),
            $data['buyer_id'] ?? null,
            $data['document_kind'] ?? 'purchase_order',
        );

        return response()->json([
            'data' => [
                'file' => $this->fileOf($result['file']),
                'staging' => $result['staging'] ? $this->detail($result['staging']) : null,
            ],
            'meta' => array_filter(['warnings' => $result['warnings']]),
        ], 201);
    }

    /** Read a file again — after a failure, or after the service was fixed. */
    public function reread(int $fileId): JsonResponse
    {
        $file = SourceFile::query()->findOrFail($fileId);

        $result = $this->ingestion->read($file);

        return ApiResponse::ok([
            'file' => $this->fileOf($result['file']),
            'staging' => $result['staging'] ? $this->detail($result['staging']) : null,
        ], array_filter(['warnings' => $result['warnings']]));
    }

    /**
     * Can the reading service read anything at the moment?
     *
     * Asked by the upload screen before a merchandiser drops twenty files into
     * something that will refuse all twenty. Cheap, and answered from the
     * service's own readiness rather than ours.
     */
    public function serviceStatus(): JsonResponse
    {
        return ApiResponse::ok($this->ocr->status());
    }

    /**
     * Files that were taken in but never became a reading.
     *
     * The queue lists documents that were read. A file the service could not
     * read has nothing in the queue to stand for it, so before this it simply
     * disappeared: uploaded, failed, and invisible — which is what the day the
     * reading service went down looked like from the merchandiser's side.
     *
     * They are listed here with what went wrong, so they can be read again once
     * the service is answering rather than sent up a second time.
     */
    public function unreadFiles(): JsonResponse
    {
        $files = SourceFile::query()
            ->whereDoesntHave('staging')
            ->whereIn('parse_status', ['Failed', 'Pending'])
            ->orderByDesc('file_id')
            ->limit(100)
            ->get();

        return ApiResponse::ok(
            $files->map(fn (SourceFile $f) => $this->fileOf($f))->values(),
            ['total' => $files->count()],
        );
    }

    // ---------------------------------------------------------------- the queue

    /**
     * What is waiting for a person.
     *
     * Least certain first by default, because the queue exists to be worked
     * through and the reading that most needs a human eye should be at the top
     * of it.
     */
    public function queue(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'review_status' => ['nullable', 'in:Pending,Needs Attention,Confirmed,Rejected,Duplicate'],
            'buyer_id' => ['nullable', 'integer'],
            'search' => ['nullable', 'string', 'max:80'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = PoStaging::query()
            ->with(['file:file_id,file_name,file_type,document_kind,ocr_status,ocr_page_count', 'buyer:buyer_id,buyer_name', 'style:style_id,style_no'])
            ->withCount('lines')
            ->when($filters['review_status'] ?? null, fn ($q, $v) => $q->where('review_status', $v))
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where('po_number', 'like', '%'.$v.'%'))
            ->orderByRaw("FIELD(review_status, 'Needs Attention', 'Pending', 'Duplicate', 'Confirmed', 'Rejected')")
            ->orderBy('match_confidence')
            ->orderByDesc('staging_id')
            ->paginate($filters['per_page'] ?? 25);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn (PoStaging $s) => $this->summary($s))->values(),
        );
    }

    public function show(int $stagingId): JsonResponse
    {
        $staging = PoStaging::query()
            ->with(['lines', 'values', 'buyer', 'style', 'file', 'reviewer:user_id,full_name', 'confirmedOrder:po_id,po_number'])
            ->findOrFail($stagingId);

        return ApiResponse::ok($this->detail($staging));
    }

    /** The text the reading service returned, for checking a value against. */
    public function text(int $stagingId): JsonResponse
    {
        $staging = PoStaging::query()->with('file')->findOrFail($stagingId);

        return ApiResponse::ok([
            'file_name' => $staging->file?->file_name,
            'page_count' => $staging->file?->ocr_page_count,
            'text' => $staging->file?->ocr_text,
        ]);
    }

    // ---------------------------------------------------------------- reviewing

    public function revise(int $stagingId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'fields' => ['nullable', 'array'],
            'fields.*' => ['nullable', 'string', 'max:1000'],
            'buyer_id' => ['nullable', 'integer', 'exists:buyers,buyer_id'],
            'style_id' => ['nullable', 'integer', 'exists:styles,style_id'],
        ]);

        $staging = PoStaging::query()->findOrFail($stagingId);

        // The buyer and the style are references rather than form fields: the
        // rest of the system joins on them, and a typed name would not join.
        $staging->forceFill(array_filter([
            'buyer_id' => $data['buyer_id'] ?? null,
            'style_id' => $data['style_id'] ?? null,
        ], fn ($v) => $v !== null))->save();

        $staging = $this->ingestion->reviseFields($staging, $data['fields'] ?? []);

        return ApiResponse::ok($this->detail($staging));
    }

    /** Correct a line, or resolve the colour and size the parser could not. */
    public function reviseLine(int $stagingId, int $lineId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'colour_id' => ['nullable', 'integer', 'exists:colours,colour_id'],
            'size_id' => ['nullable', 'integer', 'exists:sizes,size_id'],
            'colour_text' => ['nullable', 'string', 'max:80'],
            'size_text' => ['nullable', 'string', 'max:40'],
            'quantity' => ['nullable', 'numeric', 'min:0'],
            'unit_price' => ['nullable', 'numeric', 'min:0'],
            'destination' => ['nullable', 'string', 'max:120'],
        ]);

        $line = PoStagingLine::query()
            ->where('staging_id', $stagingId)
            ->findOrFail($lineId);

        $line->forceFill($data)->save();

        return ApiResponse::ok($this->lineOf($line->refresh()));
    }

    public function addLine(int $stagingId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'colour_id' => ['nullable', 'integer', 'exists:colours,colour_id'],
            'size_id' => ['nullable', 'integer', 'exists:sizes,size_id'],
            'colour_text' => ['nullable', 'string', 'max:80'],
            'size_text' => ['nullable', 'string', 'max:40'],
            'quantity' => ['required', 'numeric', 'min:0.01'],
            'unit_price' => ['nullable', 'numeric', 'min:0'],
            'destination' => ['nullable', 'string', 'max:120'],
        ]);

        $staging = PoStaging::query()->findOrFail($stagingId);

        $line = $staging->lines()->create($data + ['raw_data' => ['added_by_hand' => true], 'confidence' => 100]);

        return response()->json(['data' => $this->lineOf($line)], 201);
    }

    public function deleteLine(int $stagingId, int $lineId): JsonResponse
    {
        PoStagingLine::query()
            ->where('staging_id', $stagingId)
            ->findOrFail($lineId)
            ->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    public function confirm(int $stagingId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $staging = PoStaging::query()->findOrFail($stagingId);
        $staging = $this->ingestion->confirm($staging, $data['remarks'] ?? null);

        return ApiResponse::ok($this->detail($staging));
    }

    /**
     * Remove a reading from the queue.
     *
     * For the file that should never have been here — the wrong document, a
     * page scanned twice, somebody's test. Rejecting is the other thing: a
     * decision about an order, kept with its reason.
     */
    public function destroy(int $stagingId): JsonResponse
    {
        $staging = PoStaging::query()->with(['file', 'confirmedOrder:po_id,po_number'])->findOrFail($stagingId);

        $this->ingestion->discard($staging);

        return ApiResponse::ok(['deleted' => true, 'staging_id' => $stagingId]);
    }

    public function reject(int $stagingId, Request $request): JsonResponse
    {
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
        ]);

        $staging = PoStaging::query()->findOrFail($stagingId);
        $staging = $this->ingestion->reject($staging, $data['reason']);

        return ApiResponse::ok($this->summary($staging));
    }

    // ---------------------------------------------------------------- shapes

    private function summary(PoStaging $s): array
    {
        return [
            'staging_id' => $s->staging_id,
            'file_id' => $s->file_id,
            'file_name' => $s->file?->file_name,
            'file_type' => $s->file?->file_type,
            'ocr_status' => $s->file?->ocr_status,
            'page_count' => $s->file?->ocr_page_count,
            'po_number' => $s->po_number,
            'buyer' => $s->buyer?->buyer_name,
            'buyer_id' => $s->buyer_id,
            'detected_buyer_text' => $s->detected_buyer_text,
            'style_no' => $s->style?->style_no,
            'style_id' => $s->style_id,
            'order_qty' => $s->order_qty,
            'unit_price' => $s->unit_price,
            'currency_code' => $s->currency_code,
            'order_date' => $s->order_date?->toDateString(),
            'delivery_date' => $s->delivery_date?->toDateString(),
            'review_status' => $s->review_status,
            'confidence' => $s->match_confidence,
            'fields_extracted' => $s->fields_extracted,
            'fields_required_missing' => $s->fields_required_missing,
            'line_count' => $s->lines_count ?? $s->lines()->count(),
            'confirmed_po_id' => $s->confirmed_po_id,
            'created_at' => $s->created_at,
        ];
    }

    private function detail(PoStaging $s): array
    {
        $s->loadMissing(['lines', 'values', 'buyer', 'style', 'file']);

        $definitions = PoFieldDefinition::formFor($s->buyer_id)->where('is_line_field', false);
        $read = $s->values->keyBy('field_key');

        return $this->summary($s) + $s->buyerPoDates() + [
            'warnings' => $s->validation_errors ?? [],
            'review_remarks' => $s->review_remarks,
            'confirmed_po_number' => $s->confirmedOrder?->po_number,
            // The form and its answers together. The screen needs both in one
            // place: a field with nothing against it still has to be shown.
            'fields' => $definitions->map(function (PoFieldDefinition $f) use ($read) {
                $value = $read->get($f->field_key);

                return [
                    'field_key' => $f->field_key,
                    'label' => $f->label,
                    'section' => $f->section,
                    'data_type' => $f->data_type,
                    'is_core' => $f->is_core,
                    'is_required' => $f->is_required,
                    'is_line_field' => false,
                    'buyer_id' => $f->buyer_id,
                    'sort_order' => $f->sort_order,
                    'options' => $f->options,
                    'help_text' => $f->help_text,
                    'maps_to_column' => $f->maps_to_column,
                    'extracted_value' => $value?->extracted_value,
                    'final_value' => $value?->final_value,
                    'value' => $value?->value(),
                    'confidence' => $value?->confidence === null ? null : (float) $value->confidence,
                    'source_page' => $value?->source_page,
                    'source_label' => $value?->source_label,
                    'was_corrected' => (bool) $value?->was_corrected,
                ];
            })->values(),
            'lines' => $s->lines->map(fn (PoStagingLine $l) => $this->lineOf($l))->values(),
            'line_qty_total' => $s->lineQuantity(),
        ];
    }

    private function lineOf(PoStagingLine $l): array
    {
        return [
            'staging_line_id' => $l->staging_line_id,
            'line_ref' => $l->line_ref,
            // The style the line's own table gave it. One order can carry
            // several — KARIBAN's lists PK903 and PK910 — and each is a row of
            // its own on the master schedule.
            'style_no' => is_array($l->raw_data) && isset($l->raw_data['style_no']) ? (string) $l->raw_data['style_no'] : null,
            'colour_text' => $l->colour_text,
            'colour_code' => $l->colour_code,
            'colour_id' => $l->colour_id,
            'size_text' => $l->size_text,
            'size_id' => $l->size_id,
            'quantity' => $l->quantity === null ? null : (float) $l->quantity,
            'unit_price' => $l->unit_price === null ? null : (float) $l->unit_price,
            'ean_code' => $l->ean_code,
            'sku_code' => $l->sku_code,
            'destination' => $l->destination,
            'pack_qty' => $l->pack_qty === null ? null : (float) $l->pack_qty,
            'box_count' => $l->box_count === null ? null : (float) $l->box_count,
            'line_amount' => $l->line_amount === null ? null : (float) $l->line_amount,
            'source_page' => $l->source_page,
            'confidence' => $l->confidence === null ? null : (float) $l->confidence,
            // What still needs a person: a colour or size we do not know yet.
            'is_resolved' => $l->isResolved(),
        ];
    }

    private function fileOf(SourceFile $f): array
    {
        return [
            'file_id' => $f->file_id,
            'file_name' => $f->file_name,
            'file_type' => $f->file_type,
            'document_kind' => $f->document_kind,
            'file_size_bytes' => $f->file_size_bytes,
            'ocr_status' => $f->ocr_status,
            'ocr_page_count' => $f->ocr_page_count,
            'ocr_error' => $f->ocr_error,
            'parse_status' => $f->parse_status,
            'buyer_id' => $f->buyer_id,
            'received_at' => $f->received_at,
        ];
    }

    /**
     * A stable key for a field somebody just named.
     *
     * Derived from the label because a person adding "Floorset Date" should not
     * also have to invent floorset_date, and suffixed where that name is taken —
     * two buyers will eventually add a field with the same name meaning
     * different things.
     */
    private function keyFor(string $label, string $section): string
    {
        $base = trim(preg_replace('/_+/', '_', preg_replace('/[^a-z0-9]+/', '_', mb_strtolower($label))) ?? '', '_');
        $base = $base === '' ? 'field' : $base;

        if ($section === 'line' && ! str_starts_with($base, 'line_')) {
            $base = 'line_'.$base;
        }

        $key = mb_substr($base, 0, 55);
        $suffix = 2;

        while (PoFieldDefinition::query()->where('field_key', $key)->exists()) {
            $key = mb_substr($base, 0, 52).'_'.$suffix++;
        }

        return $key;
    }
}
