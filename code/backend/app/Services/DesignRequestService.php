<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\DesignConsumptionRequest;
use App\Models\PurchaseOrder;
use App\Models\Style;
use App\Support\ActingContext;
use App\Support\Notify;
use Illuminate\Database\QueryException;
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

        $request = new DesignConsumptionRequest;
        $request->fill([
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
        $request->save();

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
        $style = Style::query()->find($styleId);

        if (! $style) {
            throw new DomainRuleException('No such style.', 'not_found', 404);
        }

        $existing = $this->styleSheet($styleId);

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

        $request = new DesignConsumptionRequest;
        $request->fill([
            'po_id' => null,
            'style_id' => $styleId,
            'company_id' => ActingContext::companyId(),
            'revision_no' => 1,
            'is_current' => true,
            'status' => 'Draft',
            'requested_by' => ActingContext::userId(),
            'requested_at' => now(),
            'remarks' => $remarks,
        ]);
        $request->save();

        Notify::role('design_user', 'Consumption sheet needed',
            'Style '.$style->style_no.' needs its consumption sheet: what one garment takes, and the yarn count.',
            '/design/request-consumption', null, 'warning');

        return $request->refresh();
    }

    /** The style's own current sheet — the one asked for without an order. */
    public function styleSheet(int $styleId): ?DesignConsumptionRequest
    {
        return DesignConsumptionRequest::query()
            ->whereNull('po_id')
            ->where('style_id', $styleId)
            ->current()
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
    private function ordersOf(DesignConsumptionRequest $request): \Illuminate\Support\Collection
    {
        if (! $request->isForStyle()) {
            $order = PurchaseOrder::query()->withoutCompanyScope()->find($request->po_id);

            return $order ? collect([$order]) : collect();
        }

        return PurchaseOrder::query()->withoutCompanyScope()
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
        $order = DB::table('purchase_orders')->where('po_id', $poId)->first(['po_id', 'order_qty']);

        if ($order === null) {
            return;
        }

        $pieces = DB::table('po_items')->where('po_id', $order->po_id)->get(['colour_id', 'size_id', 'order_qty']);

        $lines = DB::table('design_consumption_items as i')
            ->join('materials as m', 'm.material_id', '=', 'i.material_id')
            ->join('units_of_measure as u', 'u.uom_id', '=', 'i.uom_id')
            ->where('i.request_id', $request->getKey())
            ->get(['i.colour_id', 'i.size_id', 'i.gross_per_unit', 'm.material_category', 'u.uom_code']);

        $toKg = ['KG' => 1.0, 'GM' => 0.001, 'LBS' => 0.45359237];
        $totals = ['Yarn' => null, 'Fabric' => null, 'Accessory' => null];

        foreach ($lines as $line) {
            $qty = $pieces->isEmpty()
                ? (float) $order->order_qty
                : (float) $pieces
                    ->filter(fn ($p) => ($line->colour_id === null || (int) $p->colour_id === (int) $line->colour_id)
                        && ($line->size_id === null || (int) $p->size_id === (int) $line->size_id))
                    ->sum('order_qty');

            $amount = (float) $line->gross_per_unit * $qty;

            if ($line->material_category === 'Yarn' || $line->material_category === 'Fabric') {
                if (! isset($toKg[$line->uom_code])) {
                    continue;
                }
                $amount *= $toKg[$line->uom_code];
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
     * An approved sheet is not edited. Correcting one means a revision, which
     * keeps what sourcing already bought against.
     */
    public function replaceLines(DesignConsumptionRequest $request, array $lines): DesignConsumptionRequest
    {
        if ($request->status === 'Approved') {
            throw new DomainRuleException(
                'This sheet has been approved and material may already have been bought against '
                .'it. Revise it instead — the approved figures stay on the record.',
                'already_approved'
            );
        }

        if ($lines === []) {
            throw new DomainRuleException(
                'A consumption sheet with no lines says a garment takes nothing.',
                'lines_required'
            );
        }

        $this->assertNoDuplicates($lines);

        DB::transaction(function () use ($request, $lines) {
            $request->items()->delete();

            foreach ($lines as $line) {
                if ((float) $line['consumption_per_unit'] <= 0) {
                    throw new DomainRuleException(
                        'A material a garment takes none of does not belong on the sheet.',
                        'invalid_consumption'
                    );
                }

                $request->items()->create([
                    'material_id' => $line['material_id'],
                    'colour_id' => $line['colour_id'] ?? null,
                    'size_id' => $line['size_id'] ?? null,
                    'uom_id' => $line['uom_id'],
                    'yarn_count' => isset($line['yarn_count']) && trim((string) $line['yarn_count']) !== '' ? trim((string) $line['yarn_count']) : null,
                    'consumption_per_unit' => $line['consumption_per_unit'],
                    'wastage_pct' => $line['wastage_pct'] ?? 0,
                    'remarks' => $line['remarks'] ?? null,
                ]);
            }

            // Filling in a sheet that was sent back puts it back in play; the
            // rejection reason stays until somebody looks at it again.
            if ($request->status === 'Rejected') {
                $request->forceFill(['status' => 'Draft'])->save();
            }
        });

        return $request->refresh();
    }

    /**
     * Design hands the sheet over for approval.
     */
    public function submit(DesignConsumptionRequest $request): DesignConsumptionRequest
    {
        if ($request->status === 'Submitted') {
            throw new DomainRuleException('This sheet is already with merchandising.', 'already_submitted');
        }

        if ($request->status === 'Approved') {
            throw new DomainRuleException('This sheet has already been approved.', 'already_approved');
        }

        if ($request->items()->count() === 0) {
            throw new DomainRuleException(
                'There is nothing on this sheet to approve.',
                'lines_required'
            );
        }

        $request->forceFill([
            'status' => 'Submitted',
            'prepared_by' => ActingContext::userId(),
            'submitted_at' => now(),
            'rejection_reason' => null,
        ])->save();

        $this->totalTheOrder($request);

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
        if ($request->status !== 'Submitted') {
            throw new DomainRuleException(
                "This sheet is {$request->state()} — only a submitted sheet can be approved.",
                'not_submitted'
            );
        }

        $request->forceFill([
            'status' => 'Approved',
            'approved_by' => ActingContext::userId(),
            'approved_at' => now(),
            'rejection_reason' => null,
        ])->save();

        $this->totalTheOrder($request);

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
        if ($request->status !== 'Submitted') {
            throw new DomainRuleException(
                "This sheet is {$request->state()} — only a submitted sheet can be sent back.",
                'not_submitted'
            );
        }

        if (! filled($reason)) {
            throw new DomainRuleException(
                'Say what is wrong with it. "Rejected" on its own tells Design to guess.',
                'reason_required'
            );
        }

        $request->forceFill([
            'status' => 'Rejected',
            'rejection_reason' => $reason,
        ])->save();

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
        if ($request->status !== 'Approved') {
            throw new DomainRuleException(
                'Only an approved sheet is revised. This one can still be corrected where it is.',
                'not_approved'
            );
        }

        if (! filled($reason)) {
            throw new DomainRuleException(
                'Say why the approved figures are being replaced — sourcing may have bought '
                .'against them.',
                'reason_required'
            );
        }

        return DB::transaction(function () use ($request, $reason) {
            // The approved revision stops being current but stays exactly as it
            // was: it is what somebody bought against.
            $request->forceFill(['is_current' => false])->save();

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
            ]);
            $revision->save();

            foreach ($request->items as $item) {
                $revision->items()->create([
                    'material_id' => $item->material_id,
                    'colour_id' => $item->colour_id,
                    'size_id' => $item->size_id,
                    'uom_id' => $item->uom_id,
                    'yarn_count' => $item->yarn_count,
                    'consumption_per_unit' => $item->consumption_per_unit,
                    'wastage_pct' => $item->wastage_pct,
                    'remarks' => $item->remarks,
                ]);
            }

            return $revision->refresh();
        });
    }

    /**
     * One material, one colour, one size, one line.
     *
     * The table's unique index says the same thing; checking here means the
     * refusal names the problem rather than arriving as a constraint violation
     * half way through a replace.
     */
    private function assertNoDuplicates(array $lines): void
    {
        $keys = array_map(
            fn ($line) => implode('|', [
                $line['material_id'] ?? '',
                $line['colour_id'] ?? '',
                $line['size_id'] ?? '',
            ]),
            $lines
        );

        if (count($keys) !== count(array_unique($keys))) {
            throw new DomainRuleException(
                'The same material appears twice for the same colour and size. Put it on one line '
                .'— two would be added together by everything downstream.',
                'duplicate_line'
            );
        }
    }
}
