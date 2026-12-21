<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\PoExternalReference;
use App\Models\PurchaseOrder;
use App\Models\SourceFile;
use App\Services\MasterSchedule\ScheduleApprovals;
use App\Services\MasterSchedule\ScheduleOrderRules;
use App\Services\MasterSchedule\ScheduleColours;
use App\Services\MasterSchedule\ScheduleRow;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Creating and amending buyer orders.
 *
 * The order number comes from sp_next_document_no_company rather than from a
 * count here: each company runs its own series, and two merchandisers saving at
 * the same moment must not be handed the same number. That procedure does not
 * commit its own transaction, so unlike most of the others it can be — and
 * should be — called inside one.
 */
class PurchaseOrderService
{
    /**
     * Columns a merchandiser may set. Deliberately not the whole table:
     * shipped_qty is maintained by shipments, status_id by the workflow, and
     * balance_qty and order_value are computed by the database.
     */
    private const EDITABLE = [
        'buyer_id', 'style_id', 'season_id', 'production_unit_id', 'gauge_id',
        'order_type', 'order_qty', 'confirmed_qty', 'currency_code', 'unit_price',
        'order_date', 'delivery_date', 'ccd', 'yarn_eta', 'item_name_code',
        'pp_status', 'shipment_sample', 'remarks', 'total_yarn_kg',
        'total_fabric_kg', 'total_accessories_qty', 'required_yarn_qty',
        // Minutes per piece; total_minutes, what the order books against
        // capacity, is generated from it by the database.
        'costing_minutes',
        // The master schedule's own columns. The GM keeps them on the sheet;
        // they are fields of the order, so the order form can change them too
        // and the sheet shows what was changed.
        'inspection_date', 'yarn_local_status', 'yarn_import_status', 'linking_yarn_status',
        'trims_eta', 'attachment_note', 'elastic_note', 'production_status_note',
        'projected_local_start', 'projected_import_start', 'lead_time_local_days',
        'lead_time_import_days', 'certificate', 'yarn_local_month', 'yarn_import_month',
        'schedule_yarn_composition', 'merchandiser_name',
    ];

    public function create(array $input): PurchaseOrder
    {
        return DB::transaction(function () use ($input) {
            $companyId = ActingContext::companyId();
            $sourceKeys = $this->unusedBuyerPoSourceKeys($input['buyer_po_sources'] ?? []);

            // A caller may supply their own number — buyers often dictate one —
            // but if they do not, the company's series provides the next.
            $number = $input['po_number'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'PO'],
                ['number']
            )['number'];

            if (PurchaseOrder::query()->where('po_number', $number)->exists()) {
                throw new DomainRuleException(
                    "Order number {$number} already exists in this company.",
                    'duplicate_order_number',
                    409
                );
            }

            $order = new PurchaseOrder;
            $order->company_id = $companyId;
            $order->po_number = $number;
            $order->status_id = $this->openingStatusId();
            $order->created_by = ActingContext::userId();

            $this->apply($order, $input);
            // Raised by somebody who does not keep the schedule: it stays on
            // their PO list, off the GM's master schedule, until they send it
            // from there — sending is what puts it up for approval.
            if (! ScheduleApprovals::keepsTheSchedule(ActingContext::user())) {
                $order->schedule_hidden = 1;
            }
            $order->save();
            ScheduleOrderRules::followProductionStatus($order);

            $this->replaceItems($order, $input['items'] ?? []);
            foreach ($input['buyer_po_numbers'] ?? [] as $buyerNumber) {
                PoExternalReference::query()->firstOrCreate([
                    'po_id' => $order->getKey(),
                    'ref_type' => 'buyer_po',
                    'ref_value' => $buyerNumber,
                ]);
            }
            if ($sourceKeys !== []) {
                DB::table('po_buyer_document_sources')->insert(array_map(fn (string $key) => [
                    'company_id' => $companyId,
                    'source_key' => $key,
                    'po_id' => $order->getKey(),
                ], $sourceKeys));
            }

            return $order->refresh();
        }, 3);
    }

    /** Lock the source files while checking and claiming their styles in the create transaction. */
    private function unusedBuyerPoSourceKeys(array $sources): array
    {
        if ($sources === []) {
            return [];
        }

        $ids = array_unique(array_column($sources, 'file_id'));
        $files = SourceFile::query()
            ->whereIn('file_id', $ids)
            ->whereHas('staging')
            ->withExists(['staging as already_confirmed' => fn ($query) => $query->whereNotNull('confirmed_po_id')])
            ->when(count($sources) > 1, fn ($query) => $query->with(['latestStaging.values', 'latestStaging.style', 'latestStaging.lines']))
            ->orderBy('file_id')
            ->lockForUpdate()
            ->get()
            ->keyBy('file_id');
        if ($files->count() !== count($ids)) {
            throw new DomainRuleException('A source PO file is no longer available. Read the batch again.', 'buyer_po_source_unavailable', 409);
        }

        $keys = [];
        $mergeKey = null;
        foreach ($sources as $source) {
            $file = $files[$source['file_id']];
            if ($file->already_confirmed) {
                throw new DomainRuleException('The file '.$file->file_name.' has already been confirmed as a purchase order.', 'buyer_po_source_used', 409);
            }
            $style = Str::lower(Str::squish((string) $source['style_key']));
            if (count($sources) > 1) {
                $reading = $file->latestStaging;
                $dates = $reading->buyerPoDates();
                $buyer = $reading->buyer_id ? 'id:'.$reading->buyer_id : Str::lower(Str::squish($reading->detected_buyer_text ?? ''));
                $styles = $reading->lines
                    ->filter(fn ($line) => $line->quantity > 0)
                    ->map(fn ($line) => $line->raw_data['style_no'] ?? '')
                    ->filter(fn ($number) => filled($number));
                if ($styles->isEmpty()) {
                    $styles->push($reading->style?->style_no ?: $reading->valueOf('style_no'));
                }
                $styles = $styles->map(fn ($number) => Str::lower(Str::squish((string) $number)));
                $identity = [$buyer, $style, $dates['shipment_date'], $dates['ccd']];
                if (! $buyer || ! $style || ! $dates['shipment_date'] || ! $dates['ccd'] || ! $styles->containsStrict($style)
                    || ($mergeKey !== null && $mergeKey !== $identity)) {
                    throw new DomainRuleException('Buyer POs can only be merged when buyer, style, shipment date and CCD date match.', 'buyer_po_merge_mismatch');
                }
                $mergeKey = $identity;
            }
            $keys[] = hash('sha256', ($file->checksum_sha256 ?? 'file:'.$file->file_id)."\0".$style);
        }

        $existing = DB::table('po_buyer_document_sources as source')
            ->join('purchase_orders as po', 'po.po_id', '=', 'source.po_id')
            ->where('source.company_id', ActingContext::companyId())
            ->whereIn('source.source_key', $keys)
            ->lockForUpdate()
            ->value('po.po_number');
        if ($existing !== null) {
            throw new DomainRuleException('A source PO for this style is already included in order '.$existing.'.', 'buyer_po_source_used', 409);
        }

        return array_values(array_unique($keys));
    }

    /**
     * The changes the last update() held back for the GM, by sheet column.
     *
     * @var array<string, array{old: ?string, new: ?string, payload: array}>
     */
    public array $held = [];

    /**
     * A finished order stays editable: the GM's sheet keeps correcting closed
     * rows, and the form is the same record, so it may do the same.
     *
     * What would change on the master schedule waits for the GM unless the
     * person saving keeps the schedule — see ScheduleApprovals. Everything
     * else on the form is saved as usual.
     */
    public function update(PurchaseOrder $order, array $input): PurchaseOrder
    {
        $this->held = [];

        if (! ScheduleApprovals::keepsTheSchedule(ActingContext::user()) && ScheduleRow::monthOf($order) !== null) {
            $this->held = $this->wouldChangeTheSheet($order, $input);
            // The row's colour is the merchandiser's own to give, within what
            // they may use: it goes straight on, and the GM is told of it.
            unset($this->held['schedule_highlight'], $this->held['schedule_awareness']);
            $input = array_diff_key($input, array_flip(ScheduleApprovals::heldFields($this->held)));
        }

        $wasColour = $order->schedule_highlight;
        $wasAware = (bool) $order->schedule_awareness;

        return DB::transaction(function () use ($order, $input, $wasColour, $wasAware) {
            ScheduleApprovals::ask($order, $this->held, ActingContext::userId());

            $this->apply($order, $input);
            $order->save();

            if (ScheduleRow::monthOf($order) !== null) {
                ScheduleColours::tell($order, $wasColour, $order->schedule_highlight, $wasAware, (bool) $order->schedule_awareness, ActingContext::userId());
            }
            ScheduleOrderRules::followProductionStatus($order);

            if (array_key_exists('items', $input)) {
                $this->replaceItems($order, $input['items']);
            }

            return $order->refresh();
        });
    }

    /**
     * Orders are archived, not deleted.
     *
     * An order that reached production has stock movements, requirements and
     * quality records pointing at it; removing the row would strand all of
     * them. Only an order still in its opening status may be withdrawn at all.
     */
    public function withdraw(PurchaseOrder $order, ?string $reason): void
    {
        // Withdrawable only while the order is still in the first stage. Once
        // it leaves Draft another department has begun work on it — design has
        // a consumption request, yarn has a check request — and the right
        // answer is to take it through the workflow, not to make it vanish.
        if (! $this->isInFirstStage($order)) {
            throw new DomainRuleException(
                'Work has already started on this order, so it cannot be withdrawn. '
                .'Take it through the workflow instead.',
                'order_in_progress'
            );
        }

        $order->forceFill([
            'remarks' => trim(($order->remarks ? $order->remarks.' | ' : '')
                .'Withdrawn: '.($reason ?: 'no reason given')),
        ])->save();

        $order->delete();
    }

    /**
     * The colour and size breakdown. Quantities are rolled up to the header by
     * a trigger, so nothing here writes order_qty.
     */
    private function replaceItems(PurchaseOrder $order, array $items): void
    {
        DB::table('po_items')->where('po_id', $order->getKey())->delete();

        foreach ($items as $item) {
            DB::table('po_items')->insert([
                'po_id' => $order->getKey(),
                'colour_id' => $item['colour_id'] ?? null,
                'size_id' => $item['size_id'] ?? null,
                'order_qty' => $item['order_qty'] ?? 0,
                'unit_price' => $item['unit_price'] ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    /**
     * What this save would do to the order's row on the master schedule.
     *
     * Worked out by doing it: the form is applied to a copy of the order, the
     * same way a save applies it, and the copy's row is compared with the
     * order's. Inside a transaction that is always rolled back, because a few
     * of the rules touch other records — a style both factories order.
     *
     * @return array<string, array{old: ?string, new: ?string, payload: array}>
     */
    private function wouldChangeTheSheet(PurchaseOrder $order, array $input): array
    {
        $order->loadMissing(ScheduleRow::relations());
        $before = ScheduleApprovals::sheetOf($order);

        DB::beginTransaction();

        try {
            $copy = clone $order;
            $this->apply($copy, $input);
            $copy->setRelations([])->load(ScheduleRow::relations());

            return ScheduleApprovals::differences($before, ScheduleApprovals::sheetOf($copy), $input);
        } finally {
            DB::rollBack();
        }
    }

    private function apply(PurchaseOrder $order, array $input): void
    {
        $before = $order->getAttributes();

        foreach (self::EDITABLE as $column) {
            if (array_key_exists($column, $input)) {
                $order->{$column} = $input[$column];
            }
        }

        // The gauge as the sheet writes it — 12, or 12GG — rather than an id.
        if (array_key_exists('gauge', $input) && ! array_key_exists('gauge_id', $input)) {
            $wanted = strtoupper(str_replace(' ', '', (string) $input['gauge']));

            $order->gauge_id = $wanted === '' ? null : DB::table('gauges')
                ->whereIn(DB::raw('UPPER(REPLACE(gauge_code, " ", ""))'), [$wanted, $wanted.'GG'])
                ->value('gauge_id');

            if ($wanted !== '' && $order->gauge_id === null) {
                throw new DomainRuleException(
                    'There is no gauge called '.$input['gauge'].'. The gauges are: '
                    .DB::table('gauges')->orderBy('gauge_id')->pluck('gauge_code')->implode(', ').'.',
                    'no_such_gauge'
                );
            }
        }

        // The form sends back every field it showed. These three are read
        // only when somebody actually changed them: BYR NAME can settle the
        // buyer, and re-reading an untouched one would undo a buyer just
        // chosen from the list.
        $same = fn (?string $a, ?string $b) => mb_strtoupper(trim((string) $a)) === mb_strtoupper(trim((string) $b));

        // BYR NAME as the sheet writes it: the brand, then the merchandiser.
        if (array_key_exists('schedule_buyer_label', $input) && ! $same($input['schedule_buyer_label'], $before['schedule_buyer_label'] ?? null)) {
            ScheduleOrderRules::readBuyerLabel($order, $input['schedule_buyer_label']);
        }

        $brandNow = isset($before['brand_id']) ? DB::table('buyer_brands')->where('brand_id', $before['brand_id'])->value('brand_name') : null;

        if (array_key_exists('brand', $input) && ! $same($input['brand'], $brandNow)
            && ! ScheduleOrderRules::nameBrand($order, $input['brand'])) {
            throw new DomainRuleException(
                'This buyer has no brand called '.$input['brand'].'. Add it under Settings → Buyers first, or leave the brand empty.',
                'no_such_brand'
            );
        }

        // DSIL ORD'S: which factory makes it.
        $factoryNow = isset($before['company_id']) && (int) $before['company_id'] === 2 ? 'DSIL' : 'BWSL';

        if (array_key_exists('factory', $input) && ($input['factory'] ?? '') !== '' && ! $same($input['factory'], $factoryNow)
            && ! ScheduleOrderRules::moveToFactory($order, $input['factory'])) {
            throw new DomainRuleException('The factory is BWSL or DSIL.', 'no_such_factory');
        }

        // Which month sheet of the master schedule the order sits on.
        if (array_key_exists('schedule_month', $input)) {
            $order->schedule_month = $input['schedule_month'] ? date('Y-m-01', strtotime($input['schedule_month'])) : null;
        }

        // A colour chosen on the form is a person's choice, as it is on the sheet
        // — of the colours that person may use: yellow or blue for a merchandiser.
        if (array_key_exists('schedule_highlight', $input)) {
            $colour = $input['schedule_highlight'] ?: null;

            if ($colour !== $order->schedule_highlight && $colour !== null
                && ! in_array($colour, ScheduleColours::allowedFor(ActingContext::user()), true)) {
                throw new DomainRuleException('A merchandiser marks a row YELLOW (new insert) or BLUE (amendment + comments). The other colours are for management, the GM and the administrator.', 'colour_not_yours', 403);
            }

            $order->schedule_highlight = $colour;
            $order->schedule_highlight_is_manual = $order->schedule_highlight !== null;
        }

        if (array_key_exists('schedule_awareness', $input)) {
            $aware = in_array(strtolower((string) $input['schedule_awareness']), ['1', 'yes', 'true'], true);

            if ($aware !== (bool) $order->schedule_awareness && ! ScheduleColours::usesEvery(ActingContext::user())) {
                throw new DomainRuleException('The red lettering (awareness) is for management, the GM and the administrator.', 'colour_not_yours', 403);
            }

            $order->schedule_awareness = $aware;
        }

        // The rest of the order kept in step, by the same rules the sheet
        // follows — but never over a value given on this same form.
        $given = array_intersect_key($input, array_flip(['confirmed_qty', 'delivery_date', 'yarn_eta', 'production_unit_id', 'schedule_buyer_label']));
        ScheduleOrderRules::apply($order, $before);

        foreach ($given as $column => $value) {
            $order->{$column} = $value;
        }

        if ($order->order_date === null) {
            $order->order_date = now()->toDateString();
        }

        if ($order->currency_code === null) {
            $order->currency_code = 'USD';
        }
    }

    private function isInFirstStage(PurchaseOrder $order): bool
    {
        $firstStage = DB::table('po_stages')->orderBy('sequence_order')->value('stage_id');

        return (int) DB::table('po_statuses')
            ->where('status_id', $order->status_id)
            ->value('stage_id') === (int) $firstStage;
    }

    /**
     * The status an order starts in — the first of the first stage, read from
     * the workflow table rather than hardcoded, so a change to the process does
     * not need a change here.
     */
    private function openingStatusId(): int
    {
        return (int) DB::table('po_statuses as s')
            ->join('po_stages as g', 'g.stage_id', '=', 's.stage_id')
            ->orderBy('g.sequence_order')
            ->orderBy('s.sequence_order')
            ->value('s.status_id');
    }
}
