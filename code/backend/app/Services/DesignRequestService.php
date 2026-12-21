<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\Colour;
use App\Models\DesignConsumptionRequest;
use App\Models\Material;
use App\Models\PurchaseOrder;
use App\Models\Size;
use App\Models\Style;
use App\Models\UnitOfMeasure;
use App\Support\ActingContext;
use App\Support\Notify;
use Illuminate\Database\QueryException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;

/**
 * Merchandising asks Design what one garment takes; Design answers.
 *
 * Four states and three people. Merchandising raises the request, Design fills
 * in the lines and submits, and merchandising approves it or sends it back —
 * and a sheet sent back is not finished work, so it returns to Design's queue
 * exactly as a fresh request does.
 *
 * Revisions are kept rather than overwritten. Sourcing buys against the sheet,
 * and "we ordered 4,200 kilos because it said 1.4" is an answer only while the
 * sheet that said 1.4 still exists. What changes is which revision is current;
 * the others stay, numbered.
 *
 * Nothing here computes a gross consumption. The database generates it from the
 * net figure and the wastage allowance, so a sheet cannot state a total its own
 * two numbers do not support.
 */
class DesignRequestService
{
    public function __construct(private readonly MasterDataService $master) {}

    /**
     * Merchandising asks for a sheet.
     *
     * One outstanding request per order: asking twice does not get an answer
     * twice, it gets two queues with the same job in both. Where a sheet has
     * already been approved, asking again means asking for a revision, and that
     * is a different method.
     */
    public function raise(int $poId, ?string $remarks = null, bool $tell = true): DesignConsumptionRequest
    {
        $order = PurchaseOrder::query()->find($poId);

        if (! $order) {
            throw new DomainRuleException('No such order.', 'not_found', 404);
        }

        $existing = DesignConsumptionRequest::query()
            ->where('po_id', $poId)
            ->current()
            ->first();

        $forStyle = $order->style_id === null ? null : $this->styleSheet((int) $order->style_id);

        if ($existing === null && $forStyle !== null) {
            throw new DomainRuleException(
                "This order's style already has a consumption sheet ({$forStyle->state()}). The order uses it.",
                'request_exists',
                409
            );
        }

        if ($existing) {
            throw new DomainRuleException(
                $existing->status === 'Approved'
                    ? 'This order already has an approved consumption sheet. Ask Design to revise '
                      .'it rather than raising a second request.'
                    : "A consumption sheet for this order is already {$existing->state()}.",
                'request_exists',
                409
            );
        }

        $request = DB::transaction(function () use ($order, $poId, $remarks) {
            $request = DesignConsumptionRequest::query()->create([
                'po_id' => $poId,
                'style_id' => $order->style_id,
                'company_id' => $order->company_id,
                'revision_no' => 1,
                'is_current' => true,
                'status' => 'Draft',
                'requested_by' => ActingContext::userId(),
                'requested_at' => now(),
                'remarks' => $remarks,
            ]);
            ConsumptionAudit::sheet($request, 'requested', 'create', null, $request->getAttributes());

            return $request;
        }, 3);

        // Asked for while the order has not been handed to Design yet: hand it
        // over, which tells Design. Otherwise tell Design here.
        if ($this->statusOf($order) === 'CREATED' && $this->move($order, 'SENT_TO_DESIGN')) {
            return $request->refresh();
        }

        if (! $tell) {
            return $request->refresh();
        }

        Notify::role('design_user', 'Consumption sheet needed',
            $this->nameOf($order).' needs its consumption sheet: what one garment takes, and the yarn count.',
            '/design/request-consumption', (int) $order->po_id, 'warning');

        return $request->refresh();
    }

    /**
     * Merchandising asks for a style's sheet as soon as the style is fixed —
     * the order may come before it, with it, or after it. Every order of the
     * style that has no sheet of its own uses this one.
     */
    public function raiseForStyle(int $styleId, ?string $remarks = null): DesignConsumptionRequest
    {
        return DB::transaction(function () use ($styleId, $remarks) {
            $style = Style::query()->lockForUpdate()->find($styleId);
            if (! $style) {
                throw new DomainRuleException('No such style.', 'not_found', 404);
            }

            $existing = $this->styleSheet($styleId, lock: true);
            if ($existing) {
                throw new DomainRuleException(
                    $existing->status === 'Approved'
                        ? 'This style already has an approved consumption sheet. Ask Design to revise it '
                          .'rather than raising a second request.'
                        : "A consumption sheet for this style is already {$existing->state()}.",
                    'request_exists',
                    409
                );
            }

            return $this->createStyleRequest($style, $remarks);
        }, 3);
    }

    public function raiseForStyles(array $styleIds, array $newNumbers, ?int $buyerId, ?string $remarks): array
    {
        return DB::transaction(function () use ($styleIds, $newNumbers, $buyerId, $remarks) {
            $numbers = array_unique(array_map(fn (string $number) => strtoupper(trim($number)), $newNumbers));
            sort($numbers, SORT_STRING);
            foreach ($numbers as $number) {
                $style = Style::query()->where('style_no', $number)->first();
                if ($style === null) {
                    try {
                        $style = $this->master->createStyle([
                            'style_no' => $number,
                            'style_name' => $number,
                            'buyer_id' => $buyerId,
                        ]);
                    } catch (UniqueConstraintViolationException $error) {
                        throw new DomainRuleException("Style {$number} is already in use. Refresh the style list before adding it again.", 'code_exists', 409, $error);
                    }
                }
                if ((int) $style->buyer_id !== $buyerId) {
                    throw new DomainRuleException("Style {$number} already exists. Choose it from the style list.", 'code_exists', 409);
                }
                $styleIds[] = $style->getKey();
            }

            $ids = array_unique(array_map('intval', $styleIds));
            $styles = Style::query()->whereKey($ids)->orderBy('style_id')->lockForUpdate()->get();
            if ($styles->count() !== count($ids)) {
                throw new DomainRuleException('One or more selected styles are no longer available.', 'not_found', 404);
            }

            $result = ['created' => [], 'already_requested' => []];
            foreach ($styles as $style) {
                if ($this->styleSheet((int) $style->getKey(), lock: true)) {
                    $result['already_requested'][] = $style->style_no;
                    continue;
                }
                $this->createStyleRequest($style, $remarks);
                $result['created'][] = $style->style_no;
            }

            return $result;
        }, 3);
    }

    private function createStyleRequest(Style $style, ?string $remarks): DesignConsumptionRequest
    {
        $request = new DesignConsumptionRequest;
        $request->fill([
            'po_id' => null,
            'style_id' => $style->getKey(),
            'company_id' => ActingContext::companyId(),
            'revision_no' => 1,
            'is_current' => true,
            'status' => 'Draft',
            'requested_by' => ActingContext::userId(),
            'requested_at' => now(),
            'remarks' => $remarks,
        ]);
        $request->save();
        ConsumptionAudit::sheet($request, 'requested', 'create', null, $request->getAttributes());

        Notify::role('design_user', 'Consumption sheet needed',
            'Style '.$style->style_no.' needs its consumption sheet: what one garment takes, and the yarn count.',
            '/design/request-consumption', null, 'warning');

        return $request->refresh();
    }

    /** The style's own current sheet — the one asked for without an order. */
    public function styleSheet(int $styleId, bool $lock = false): ?DesignConsumptionRequest
    {
        return DesignConsumptionRequest::query()
            ->whereNull('po_id')
            ->where('style_id', $styleId)
            ->current()
            ->when($lock, fn ($query) => $query->lockForUpdate())
            ->first();
    }

    /**
     * The sheet an order goes by: its own, or else its style's.
     */
    public function sheetFor(PurchaseOrder $order): ?DesignConsumptionRequest
    {
        $own = DesignConsumptionRequest::query()->where('po_id', $order->getKey())->current()->first();

        if ($own !== null || $order->style_id === null) {
            return $own;
        }

        return $this->styleSheet((int) $order->style_id);
    }

    /**
     * Each order's sheet, for a list of orders read at once: its own, or else
     * its style's. Keyed by po_id; each value has request_id and status.
     */
    public static function sheetsFor(array $poIds): \Illuminate\Support\Collection
    {
        $poIds = array_values(array_unique(array_map('intval', $poIds)));

        if ($poIds === []) {
            return collect();
        }

        $own = DB::table('design_consumption_requests')
            ->whereIn('po_id', $poIds)->where('is_current', 1)
            ->get(['po_id', 'request_id', 'status'])->keyBy(fn ($r) => (int) $r->po_id);

        $orders = DB::table('purchase_orders')->whereIn('po_id', $poIds)->whereNotNull('style_id')
            ->get(['po_id', 'style_id', 'company_id']);

        $styleSheets = DB::table('design_consumption_requests')
            ->whereNull('po_id')->where('is_current', 1)
            ->whereIn('style_id', $orders->pluck('style_id')->unique()->values())
            ->get(['style_id', 'company_id', 'request_id', 'status']);

        foreach ($orders as $order) {
            if ($own->has((int) $order->po_id)) {
                continue;
            }

            $sheet = $styleSheets->first(fn ($s) => (int) $s->style_id === (int) $order->style_id
                && (int) $s->company_id === (int) $order->company_id);

            if ($sheet !== null) {
                $own[(int) $order->po_id] = (object) ['po_id' => (int) $order->po_id, 'request_id' => $sheet->request_id, 'status' => $sheet->status];
            }
        }

        return $own;
    }

    /**
     * The orders a sheet speaks for: an order sheet's one order, or every
     * order of the style that has no sheet of its own.
     *
     * @return \Illuminate\Support\Collection<int, PurchaseOrder>
     */
    private function ordersOf(DesignConsumptionRequest $request, ?string $poNumber = null): \Illuminate\Support\Collection
    {
        $orders = PurchaseOrder::query()->withoutCompanyScope()
            ->when($poNumber !== null, fn ($query) => $query->where('po_number', $poNumber));
        if (! $request->isForStyle()) {
            $order = $orders->find($request->po_id);

            return $order ? collect([$order]) : collect();
        }

        return $orders
            ->where('company_id', $request->company_id)
            ->where('style_id', $request->style_id)
            ->whereNotIn('po_id', DB::table('design_consumption_requests')
                ->whereNotNull('po_id')->where('is_current', 1)->select('po_id'))
            ->get();
    }

    /** How a sheet is named in a message: the style, or the order. */
    private function labelOf(DesignConsumptionRequest $request): string
    {
        if ($request->isForStyle()) {
            return 'Style '.(DB::table('styles')->where('style_id', $request->style_id)->value('style_no') ?? '#'.$request->style_id);
        }

        $order = PurchaseOrder::query()->withoutCompanyScope()->find($request->po_id);

        return $order ? $this->nameOf($order) : 'Order #'.$request->po_id;
    }

    /**
     * Move the order on as the sheet moves on, when the workflow allows it.
     * A move the workflow refuses — made by somebody whose step it is not —
     * leaves the order where it is; the sheet's own state still stands.
     */
    private function move(PurchaseOrder $order, string $to): bool
    {
        try {
            app(WorkflowService::class)->advance($order, $to, null);

            return true;
        } catch (DomainRuleException|QueryException) {
            return false;
        }
    }

    /**
     * The Design block of the PO list, worked out from the sheet: the yarn and
     * fabric the whole order takes, in kilograms, and how many trims.
     *
     * A line for one colour or one size is that colour's or size's quantity;
     * a line for neither is the whole order's.
     */
    private function totalTheOrder(DesignConsumptionRequest $request): void
    {
        foreach ($this->ordersOf($request) as $order) {
            $this->totalOne($request, (int) $order->po_id);
        }
    }

    private function totalOne(DesignConsumptionRequest $request, int $poId): void
    {
        $order = DB::table('purchase_orders')->where('po_id', $poId)->first(['po_id', 'po_number', 'order_qty']);

        if ($order === null) {
            return;
        }

        $lines = DB::table('design_consumption_items as i')
            ->join('materials as m', 'm.material_id', '=', 'i.material_id')
            ->join('units_of_measure as u', 'u.uom_id', '=', 'i.uom_id')
            ->where('i.request_id', $request->getKey())
            ->get(['i.item_id', 'i.colour_id', 'i.size_id', 'i.combo_name', 'i.consumption_per_unit', 'i.wastage_pct', 'i.gross_per_unit', 'm.material_category', 'u.uom_code', 'u.uom_family', 'u.factor_to_base']);

        $hasCombos = $lines->contains(fn ($line) => $line->combo_name !== null);
        $quantities = $hasCombos ? YarnConsumptionSheet::quantitiesFor((int) $request->getKey(), $order->po_number) : null;
        if ($hasCombos && ! YarnConsumptionSheet::hasCompleteQuantities($lines, $quantities)) {
            return;
        }
        $pieces = $hasCombos ? collect() : DB::table('po_items')->where('po_id', $order->po_id)
            ->get(['colour_id', 'size_id', 'order_qty']);

        $toKg = ['KG' => 1.0, 'GM' => 0.001, 'LBS' => 0.45359237];
        $totals = ['Yarn' => null, 'Fabric' => null, 'Accessory' => null];

        foreach ($lines as $line) {
            if ($hasCombos) {
                $qty = YarnConsumptionSheet::lineQuantity($line, $quantities);
            } else {
                $qty = $pieces->isEmpty()
                    ? (float) $order->order_qty
                    : (float) $pieces
                        ->filter(fn ($p) => ($line->colour_id === null || (int) $p->colour_id === (int) $line->colour_id)
                            && ($line->size_id === null || (int) $p->size_id === (int) $line->size_id))
                        ->sum('order_qty');
            }

            $amount = $hasCombos
                ? (float) $line->consumption_per_unit * $qty * (1 + (float) $line->wastage_pct / 100)
                : (float) $line->gross_per_unit * $qty;

            if ($line->material_category === 'Yarn' || $line->material_category === 'Fabric') {
                $factor = $hasCombos
                    ? ($line->uom_family === 'weight' ? (float) $line->factor_to_base : null)
                    : ($toKg[$line->uom_code] ?? null);
                if ($factor === null) {
                    continue;
                }
                $amount *= $factor;
            } elseif ($line->material_category === 'Packaging') {
                $line->material_category = 'Accessory';
            }

            $totals[$line->material_category] = ($totals[$line->material_category] ?? 0) + $amount;
        }

        DB::table('purchase_orders')->where('po_id', $order->po_id)->update(array_filter([
            'total_yarn_kg' => $totals['Yarn'] === null ? null : round($totals['Yarn'], 3),
            'total_fabric_kg' => $totals['Fabric'] === null ? null : round($totals['Fabric'], 3),
            'total_accessories_qty' => $totals['Accessory'] === null ? null : round($totals['Accessory'], 3),
        ], fn ($v) => $v !== null));
    }

    public function saveBreakdown(
        DesignConsumptionRequest $request,
        string $poNumber,
        ?string $calculationDate,
        array $quantities,
        array $suppliers,
    ): array {
        return DB::transaction(function () use ($request, $poNumber, $calculationDate, $quantities, $suppliers) {
            $request = $this->lockCurrent($request);
            if (DB::table('consumption_handovers')->where('request_id', $request->getKey())->where('po_number', $poNumber)->exists()) {
                throw new DomainRuleException('This breakdown has been sent to Yarn. Create a sheet revision to change it.', 'already_sent', 409);
            }
            if (! in_array($request->status, ['Submitted', 'Approved'], true)) {
                throw new DomainRuleException('Design must hand over the consumption sheet before quantities can be saved.', 'not_submitted');
            }

            $order = $poNumber === '' ? null : $this->ordersOf($request, $poNumber)->first();
            $number = $order?->po_number ?? $poNumber;
            $previous = YarnConsumptionSheet::breakdowns((int) $request->getKey(), $number)->first();
            $breakdown = YarnConsumptionSheet::saveBreakdown($request, $number, $calculationDate, $quantities, $suppliers);
            $auditValues = fn (array $value) => [
                'po_number' => $value['po_number'],
                'calculation_date' => $value['calculation_date'],
                'quantities' => (array) $value['quantities'],
                'suppliers' => (array) $value['suppliers'],
            ];
            ConsumptionAudit::sheet($request, 'breakdown_saved', $previous === null ? 'create' : 'update',
                $previous === null ? null : $auditValues($previous), $auditValues($breakdown));
            if ($order !== null) {
                $this->totalOne($request, (int) $order->getKey());
            }

            return $breakdown;
        }, 3);
    }

    private function lockCurrent(DesignConsumptionRequest $request): DesignConsumptionRequest
    {
        $request = DesignConsumptionRequest::query()->lockForUpdate()->findOrFail($request->getKey());
        if (! $request->is_current) {
            throw new DomainRuleException('This revision has been superseded. Open the current consumption sheet.', 'superseded', 409);
        }

        return $request;
    }

    private function statusOf(PurchaseOrder $order): ?string
    {
        return DB::table('po_statuses')->where('status_id', $order->refresh()->status_id)->value('status_code');
    }

    private function nameOf(PurchaseOrder $order): string
    {
        $style = $order->style_id === null ? null : DB::table('styles')->where('style_id', $order->style_id)->value('style_no');

        return $style ?: (string) $order->po_number;
    }

    /**
     * Design fills in what a garment takes.
     *
     * The lines are replaced whole: a sheet is prepared and reviewed as a
     * document, and patching one line of a submitted sheet would leave nobody
     * sure what was actually approved.
     *
     * A sheet is editable until Design hands it over or after Merchandising
     * returns it. Approved corrections go in a new revision.
     */
    public function replaceLines(DesignConsumptionRequest $request, array $lines, ?array $sheetDetails = null): DesignConsumptionRequest
    {
        if ($lines === []) {
            throw new DomainRuleException(
                'A consumption sheet with no lines says a garment takes nothing.',
                'lines_required'
            );
        }

        return DB::transaction(function () use ($request, $lines, $sheetDetails) {
            $request = $this->lockCurrent($request);
            if ($request->status === 'Approved') {
                throw new DomainRuleException('This sheet has been approved. Create a revision to correct it.', 'already_approved');
            }
            if ($request->status === 'Submitted') {
                throw new DomainRuleException('Merchandising must send this sheet back before Design can edit it.', 'already_submitted');
            }
            $lines = $this->resolveSheetLineReferences($lines);
            $this->assertValidLines($lines);

            $previousItems = $request->items()->orderBy('item_id')->get();
            $previousById = $previousItems->keyBy('item_id');
            $renamedItems = [];
            $before = ConsumptionAudit::recipe($request, $previousItems);
            $request->items()->delete();

            foreach ($lines as $line) {
                $item = $request->items()->create([
                    'material_id' => $line['material_id'],
                    'colour_id' => $line['colour_id'] ?? null,
                    'size_id' => $line['size_id'] ?? null,
                    'uom_id' => $line['uom_id'],
                    'yarn_count' => isset($line['yarn_count']) && trim((string) $line['yarn_count']) !== '' ? trim((string) $line['yarn_count']) : null,
                    'combo_name' => $this->trimmed($line['combo_name'] ?? null),
                    'yarn_colour_name' => $this->trimmed($line['yarn_colour_name'] ?? null),
                    'yarn_colour_code' => $this->trimmed($line['yarn_colour_code'] ?? null),
                    'yarn_composition' => $this->trimmed($line['yarn_composition'] ?? null),
                    'consumption_per_unit' => $line['consumption_per_unit'],
                    'wastage_pct' => $line['wastage_pct'] ?? 0,
                    'remarks' => $line['remarks'] ?? null,
                ]);
                $previous = $previousById->get($line['source_item_id'] ?? null);
                if ($previous && $previous->combo_name && $item->combo_name
                    && $previous->combo_name !== $item->combo_name
                    && YarnConsumptionSheet::lineIdentity($item->getAttributes())
                        === YarnConsumptionSheet::lineIdentity(array_replace($previous->getAttributes(), ['combo_name' => $item->combo_name]))) {
                    $renamedItems[$previous->getKey()] = $item->getKey();
                }
            }

            // Filling in a sheet that was sent back puts it back in play; the
            // rejection reason stays until somebody looks at it again.
            if ($previousItems->isNotEmpty()) {
                YarnConsumptionSheet::reconcileBreakdowns($request, $previousItems, renamedItems: $renamedItems);
            }
            if ($request->status === 'Rejected') {
                $request->status = 'Draft';
            }
            if ($sheetDetails !== null) {
                $request->sheet_details = $sheetDetails;
            }
            if ($request->isDirty()) {
                $request->save();
            }
            ConsumptionAudit::sheet($request, 'design_saved', 'update', $before,
                ConsumptionAudit::recipe($request, $request->items()->orderBy('item_id')->get()));

            return $request->refresh();
        }, 3);
    }

    private function trimmed(?string $value): ?string
    {
        $value = trim($value ?? '');

        return $value === '' ? null : $value;
    }

    /**
     * Design hands the sheet over for approval.
     */
    public function submit(DesignConsumptionRequest $request): DesignConsumptionRequest
    {
        $request = DB::transaction(function () use ($request) {
            $request = $this->lockCurrent($request);
            if ($request->status === 'Submitted') {
                throw new DomainRuleException('This sheet is already with merchandising.', 'already_submitted');
            }
            if ($request->status === 'Approved') {
                throw new DomainRuleException('This sheet has already been approved.', 'already_approved');
            }
            if (! $request->items()->exists()) {
                throw new DomainRuleException('There is nothing on this sheet to approve.', 'lines_required');
            }

            $before = $request->getAttributes();
            $request->forceFill([
                'status' => 'Submitted',
                'prepared_by' => ActingContext::userId(),
                'submitted_at' => now(),
                'rejection_reason' => null,
            ])->save();
            ConsumptionAudit::sheet($request, 'design_submitted', 'status_change', $before, $request->getAttributes());
            $this->totalTheOrder($request);

            return $request;
        }, 3);

        // Handing the sheet over is what completes Design; the move tells the
        // merchandiser. Where the order cannot move — it already has — they are
        // told here.
        if ($request->isForStyle()) {
            foreach ($this->ordersOf($request) as $order) {
                if ($this->statusOf($order) === 'SENT_TO_DESIGN') {
                    $this->move($order, 'DESIGN_COMPLETED');
                }
            }

            if ($request->requested_by) {
                Notify::user($request->requested_by, 'Consumption sheet ready to approve',
                    $this->labelOf($request).' has its consumption sheet from Design. Approve it and the yarn can be ordered.',
                    '/merchandise/consumption', null, 'success');
            }

            return $request->refresh();
        }

        $order = PurchaseOrder::query()->withoutCompanyScope()->find($request->po_id);

        if ($order && ! ($this->statusOf($order) === 'SENT_TO_DESIGN' && $this->move($order, 'DESIGN_COMPLETED'))) {
            Notify::user($request->requested_by ?? $order->created_by, 'Consumption sheet ready to approve',
                $this->nameOf($order).' has its consumption sheet from Design. Approve it and the order goes to Yarn.',
                '/merchandise/consumption', (int) $order->po_id, 'success');
        }

        return $request->refresh();
    }

    /**
     * Merchandising accepts the sheet.
     *
     * From here the figures are what sourcing buys against, which is why
     * editing stops and revising begins.
     */
    public function approve(DesignConsumptionRequest $request): DesignConsumptionRequest
    {
        $request = DB::transaction(function () use ($request) {
            $request = $this->lockCurrent($request);
            if ($request->status !== 'Submitted') {
                throw new DomainRuleException(
                    "This sheet is {$request->state()} — only a submitted sheet can be approved.",
                    'not_submitted'
                );
            }

            $before = $request->getAttributes();
            $request->forceFill([
                'status' => 'Approved',
                'approved_by' => ActingContext::userId(),
                'approved_at' => now(),
                'rejection_reason' => null,
            ])->save();
            ConsumptionAudit::sheet($request, 'approved', 'status_change', $before, $request->getAttributes());
            $this->totalTheOrder($request);

            return $request;
        }, 3);

        // The approved sheet is what Yarn buys against: the order goes to Yarn,
        // and the move tells them.
        foreach ($this->ordersOf($request) as $order) {
            if ($this->statusOf($order) === 'DESIGN_COMPLETED') {
                $this->move($order, 'SENT_TO_YARN');
            }
        }

        Notify::role('design_user', 'Consumption sheet approved',
            'The consumption sheet for '.$this->labelOf($request).' was approved.',
            '/design/submitted-po-list', $request->po_id === null ? null : (int) $request->po_id, 'success');

        return $request->refresh();
    }

    /**
     * Merchandising sends it back.
     *
     * With a reason, always: "rejected" on its own tells Design to guess, and
     * the next version comes back wrong in a different way.
     */
    public function reject(DesignConsumptionRequest $request, string $reason): DesignConsumptionRequest
    {
        if (! filled($reason)) {
            throw new DomainRuleException(
                'Say what is wrong with it. "Rejected" on its own tells Design to guess.',
                'reason_required'
            );
        }

        $request = DB::transaction(function () use ($request, $reason) {
            $request = $this->lockCurrent($request);
            if ($request->status !== 'Submitted') {
                throw new DomainRuleException(
                    "This sheet is {$request->state()} — only a submitted sheet can be sent back.",
                    'not_submitted'
                );
            }

            $before = $request->getAttributes();
            $request->forceFill([
                'status' => 'Rejected',
                'rejection_reason' => $reason,
            ])->save();
            ConsumptionAudit::sheet($request, 'returned_to_design', 'status_change', $before, $request->getAttributes());

            return $request;
        }, 3);

        Notify::role('design_user', 'Consumption sheet sent back',
            'The consumption sheet for '.$this->labelOf($request).' was sent back: '.$reason,
            '/design/request-consumption', $request->po_id === null ? null : (int) $request->po_id, 'danger');

        return $request->refresh();
    }

    /**
     * Ask for a corrected sheet, keeping the one that was approved.
     *
     * The new revision starts from the old one's lines, because a correction is
     * usually one figure in twelve and retyping the other eleven is how the
     * other eleven change too.
     */
    public function revise(DesignConsumptionRequest $request, string $reason): DesignConsumptionRequest
    {
        if (! filled($reason)) {
            throw new DomainRuleException(
                'Say why the approved figures are being replaced — sourcing may have bought '
                .'against them.',
                'reason_required'
            );
        }

        return DB::transaction(function () use ($request, $reason) {
            $request = $this->lockCurrent($request);
            if ($request->status !== 'Approved') {
                throw new DomainRuleException(
                    'Only an approved sheet is revised. This one can still be corrected where it is.',
                    'not_approved'
                );
            }

            // The approved revision stops being current but stays exactly as it
            // was: it is what somebody bought against.
            $before = $request->getAttributes();
            $request->forceFill(['is_current' => false])->save();
            ConsumptionAudit::sheet($request, 'revision_superseded', 'status_change', $before, $request->getAttributes());

            $revision = new DesignConsumptionRequest;
            $revision->fill([
                'po_id' => $request->po_id,
                'style_id' => $request->style_id,
                'company_id' => $request->company_id,
                'revision_no' => (int) $request->revision_no + 1,
                'is_current' => true,
                'status' => 'Draft',
                'requested_by' => ActingContext::userId(),
                'requested_at' => now(),
                'remarks' => $reason,
                'sheet_details' => $request->sheet_details,
            ]);
            $revision->save();

            $previousItems = $request->items()->orderBy('item_id')->get();
            foreach ($previousItems as $item) {
                $revision->items()->create([
                    'material_id' => $item->material_id,
                    'colour_id' => $item->colour_id,
                    'size_id' => $item->size_id,
                    'uom_id' => $item->uom_id,
                    'yarn_count' => $item->yarn_count,
                    'combo_name' => $item->combo_name,
                    'yarn_colour_name' => $item->yarn_colour_name,
                    'yarn_colour_code' => $item->yarn_colour_code,
                    'yarn_composition' => $item->yarn_composition,
                    'consumption_per_unit' => $item->consumption_per_unit,
                    'wastage_pct' => $item->wastage_pct,
                    'remarks' => $item->remarks,
                ]);
            }
            YarnConsumptionSheet::reconcileBreakdowns($revision, $previousItems, (int) $request->getKey());
            ConsumptionAudit::sheet($revision, 'revision_requested', 'create', null,
                ['previous_request_id' => $request->getKey()] + $revision->getAttributes());

            return $revision->refresh();
        }, 3);
    }

    private function resolveSheetLineReferences(array $lines): array
    {
        $poundsId = null;
        $sheetMaterialId = null;

        foreach ($lines as &$line) {
            if (isset($line['material_id'], $line['uom_id'])) {
                continue;
            }
            if ($this->trimmed($line['combo_name'] ?? null) === null) {
                throw new DomainRuleException('Choose a material and unit for existing colour or size lines.', 'line_references_required');
            }

            $poundsId ??= UnitOfMeasure::query()->where('uom_code', 'LBS')->where('uom_family', 'weight')->value('uom_id');
            if ($poundsId === null) {
                throw new DomainRuleException('The pounds unit is missing from the weight units.', 'invalid_uom');
            }

            // The sheet holds the actual yarn specification. The shared,
            // inactive record supplies the existing material FK and category.
            $line['material_id'] ??= $sheetMaterialId ??= Material::query()->firstOrCreate(
                ['material_code' => 'YRN-CONSUMPTION-SHEET'],
                [
                    'material_name' => 'Consumption sheet yarn',
                    'material_category' => 'Yarn',
                    'uom_id' => $poundsId,
                    'is_active' => false,
                ],
            )->getKey();
            $line['uom_id'] ??= $poundsId;
        }
        unset($line);

        return $lines;
    }

    private function assertValidLines(array $lines): void
    {
        $hasCombo = array_map(fn ($line) => $this->trimmed($line['combo_name'] ?? null) !== null, $lines);
        if (in_array(true, $hasCombo, true) && in_array(false, $hasCombo, true)) {
            throw new DomainRuleException('Enter a combo on every line of a combo sheet.', 'mixed_quantity_groups');
        }

        $keys = array_map(YarnConsumptionSheet::lineIdentity(...), $lines);
        if (count($keys) !== count(array_unique($keys))) {
            throw new DomainRuleException('Combine repeated lines for the same material and colour within each quantity group.', 'duplicate_line');
        }

        foreach ($lines as $line) {
            if (round((float) $line['consumption_per_unit'], 5) <= 0) {
                throw new DomainRuleException('Enter a positive per-piece consumption for each line.', 'invalid_consumption');
            }

            $wastage = (float) ($line['wastage_pct'] ?? 0);
            if ($wastage < 0 || round($wastage, 2) >= 100) {
                throw new DomainRuleException('Wastage must be at least 0% and below 100% at two decimal places.', 'invalid_wastage');
            }
        }

        foreach ([
            'material_id' => [Material::class, 'material', 'invalid_material'],
            'uom_id' => [UnitOfMeasure::class, 'unit of measure', 'invalid_uom'],
            'colour_id' => [Colour::class, 'colour', 'invalid_colour'],
            'size_id' => [Size::class, 'size', 'invalid_size'],
        ] as $field => [$model, $label, $code]) {
            $ids = array_unique(array_map('intval', array_filter(array_column($lines, $field), fn ($id) => $id !== null)));
            if ($ids !== [] && $model::query()->whereKey($ids)->count() !== count($ids)) {
                throw new DomainRuleException("One or more lines refer to an unavailable {$label}.", $code);
            }
        }

        if (in_array(true, $hasCombo, true)) {
            $this->assertComboYarnSpecifications($lines);
        }
    }

    private function assertComboYarnSpecifications(array $lines): void
    {
        $materials = Material::query()->whereKey(array_column($lines, 'material_id'))->get()->keyBy('material_id');
        $units = UnitOfMeasure::query()->whereKey(array_column($lines, 'uom_id'))->get()->keyBy('uom_id');
        $colours = Colour::query()->whereKey(array_filter(array_column($lines, 'colour_id')))->pluck('colour_name', 'colour_id');

        foreach ($lines as $line) {
            $material = $materials[$line['material_id']];
            if ($material->material_category !== 'Yarn' || $units[$line['uom_id']]->uom_family !== 'weight') {
                throw new DomainRuleException('Choose a yarn material and a weight unit for every combo line.', 'invalid_combo_material');
            }

            $composition = YarnConsumptionSheet::compositionLabel(
                ($line['yarn_composition'] ?? null) ?: ($material->composition ?: $material->material_name),
                ($line['yarn_count'] ?? null) ?: ($material->count_or_spec ?? ''),
            );
            $colour = YarnConsumptionSheet::colourLabel(
                ($line['yarn_colour_name'] ?? null) ?: ($colours[$line['colour_id'] ?? 0] ?? ''),
                $line['yarn_colour_code'] ?? '',
            );
            if (mb_strlen($composition) > YarnConsumptionSheet::PROCUREMENT_COMPOSITION_LIMIT) {
                throw new DomainRuleException('Use a yarn composition and count that fit within 200 characters together.', 'yarn_composition_too_long');
            }
            if (mb_strlen($colour) > YarnConsumptionSheet::PROCUREMENT_COLOUR_LIMIT) {
                throw new DomainRuleException('Use a yarn colour name and code that fit within 150 characters together.', 'yarn_colour_too_long');
            }
        }
    }
}
