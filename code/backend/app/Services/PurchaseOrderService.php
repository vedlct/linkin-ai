<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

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
    ];

    public function create(array $input): PurchaseOrder
    {
        return DB::transaction(function () use ($input) {
            $companyId = ActingContext::companyId();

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
            $order->save();

            $this->replaceItems($order, $input['items'] ?? []);

            return $order->refresh();
        });
    }

    public function update(PurchaseOrder $order, array $input): PurchaseOrder
    {
        if ($order->status?->is_terminal) {
            throw new DomainRuleException(
                'This order is complete and can no longer be edited.',
                'order_closed'
            );
        }

        return DB::transaction(function () use ($order, $input) {
            $this->apply($order, $input);
            $order->save();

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

    private function apply(PurchaseOrder $order, array $input): void
    {
        foreach (self::EDITABLE as $column) {
            if (array_key_exists($column, $input)) {
                $order->{$column} = $input[$column];
            }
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
