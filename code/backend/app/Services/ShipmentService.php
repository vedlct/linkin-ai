<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\PurchaseOrder;
use App\Models\Shipment;
use App\Models\ShipmentItem;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * The container, and what goes in it.
 *
 * A shipment is booked against a buyer and then filled: so many pieces of this
 * order, so many of that. The quantity on the shipment is a trigger's roll-up
 * of its contents, so it cannot claim to carry more than it has been given.
 *
 * Recording the contents is not paperwork. sp_release_shipment refuses to let a
 * shipment go while an order on it has an outstanding failed inspection, and it
 * finds those orders by joining through the items — so a shipment with none is
 * one that check cannot see. Until this service existed nothing wrote them, and
 * the block had never once fired.
 *
 * The export documents are commercial's and hang off the released shipment.
 * What happens here is the loading.
 */
class ShipmentService
{
    /**
     * Book a shipment against a buyer.
     *
     * Planned, and empty. What is going on it is recorded separately because it
     * is decided separately — a container is booked against a sailing weeks
     * before anybody knows which cartons will make it.
     */
    public function open(array $input): Shipment
    {
        $companyId = ActingContext::companyId();

        return DB::transaction(function () use ($input, $companyId) {
            $number = $input['shipment_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'SHIP'],
                ['number']
            )['number'];

            $shipment = new Shipment;
            $shipment->fill([
                'shipment_no' => $number,
                'buyer_id' => $input['buyer_id'],
                'shipment_mode' => $input['shipment_mode'] ?? 'Sea',
                'port_of_loading' => $input['port_of_loading'] ?? null,
                'port_of_discharge' => $input['port_of_discharge'] ?? null,
                'planned_ship_date' => $input['planned_ship_date'] ?? null,
                'eta_destination' => $input['eta_destination'] ?? null,
                'currency_code' => $input['currency_code'] ?? 'USD',
                'status' => 'Planned',
                'remarks' => $input['remarks'] ?? null,
                'created_by' => ActingContext::userId(),
            ]);
            $shipment->company_id = $companyId;
            $shipment->save();

            return $shipment->refresh();
        });
    }

    public function update(Shipment $shipment, array $input): Shipment
    {
        if (in_array($shipment->status, ['Shipped', 'In Transit', 'Delivered'], true)) {
            // The container has gone. Its numbers are what was declared to
            // customs and to the bank, and the export paperwork quotes them.
            $editable = ['eta_destination', 'remarks', 'bl_awb_no', 'container_no', 'invoice_no'];
            $attempted = array_keys(array_filter($input, fn ($value) => $value !== null));

            if (array_diff($attempted, $editable) !== []) {
                throw new DomainRuleException(
                    'This shipment has left. Only the documents that follow it — the bill of '
                    .'lading, the container and the arrival date — can still be filled in.',
                    'already_shipped'
                );
            }
        }

        $shipment->forceFill(array_filter([
            'shipment_mode' => $input['shipment_mode'] ?? null,
            'invoice_no' => $input['invoice_no'] ?? null,
            'bl_awb_no' => $input['bl_awb_no'] ?? null,
            'container_no' => $input['container_no'] ?? null,
            'port_of_loading' => $input['port_of_loading'] ?? null,
            'port_of_discharge' => $input['port_of_discharge'] ?? null,
            'planned_ship_date' => $input['planned_ship_date'] ?? null,
            'eta_destination' => $input['eta_destination'] ?? null,
            'total_cartons' => $input['total_cartons'] ?? null,
            'gross_weight_kg' => $input['gross_weight_kg'] ?? null,
            'invoice_value' => $input['invoice_value'] ?? null,
            'remarks' => $input['remarks'] ?? null,
        ], fn ($value) => $value !== null))->save();

        return $shipment->refresh();
    }

    /**
     * Say what is going in the container.
     *
     * Replaced whole, because a loading list is decided as a list: three orders
     * going out together, and dropping one changes what the other two are
     * shipped alongside.
     *
     * Nothing may be loaded onto a shipment that has already gone — the
     * contents are what was declared, and adding to them afterwards would make
     * the declaration a lie.
     */
    public function replaceItems(Shipment $shipment, array $items): Shipment
    {
        if ($shipment->status !== 'Planned' && $shipment->status !== 'Ready') {
            throw new DomainRuleException(
                "This shipment is {$shipment->status}. What it carried is what was declared to "
                .'customs and to the bank, and that is not re-written afterwards.',
                'already_shipped'
            );
        }

        if ($items === []) {
            throw new DomainRuleException(
                'An empty container is not a shipment. Name the orders going out on it.',
                'items_required'
            );
        }

        $this->assertOrdersBelongToTheBuyer($shipment, $items);

        DB::transaction(function () use ($shipment, $items) {
            // Deleted through a plain query rather than the model. The model's
            // company scope reads `shipments` in a sub-select, and the delete
            // trigger then updates that same table — which MySQL refuses. The
            // scope's job is finding the shipment, and it has already been
            // found and checked above.
            DB::table('shipment_items')->where('shipment_id', $shipment->getKey())->delete();

            // What is left to ship of each order, now this shipment's own earlier
            // list is out of the count. The database refuses a shipped quantity
            // past the confirmed one either way; asking first means the refusal
            // names the order and the figures instead of "the database refused".
            $left = DB::table('purchase_orders')
                ->whereIn('po_id', array_column($items, 'po_id'))
                ->get(['po_id', 'po_number', 'confirmed_qty', 'shipped_qty'])
                ->keyBy('po_id');
            $loading = [];

            foreach ($items as $item) {
                if ((float) $item['shipped_qty'] <= 0) {
                    throw new DomainRuleException(
                        'An order shipping nothing does not belong on the loading list.',
                        'invalid_qty'
                    );
                }

                $order = $left->get((int) $item['po_id']);
                $loading[$item['po_id']] = ($loading[$item['po_id']] ?? 0) + (float) $item['shipped_qty'];

                if ($order !== null) {
                    $remaining = (float) $order->confirmed_qty - (float) $order->shipped_qty;

                    if ($loading[$item['po_id']] > $remaining + 0.001) {
                        throw new DomainRuleException(
                            sprintf(
                                'Order %s has %s pcs left to ship, and %s were entered. Pieces already on another shipment count against it.',
                                $order->po_number,
                                rtrim(rtrim(number_format(max($remaining, 0), 2, '.', ','), '0'), '.'),
                                rtrim(rtrim(number_format($loading[$item['po_id']], 2, '.', ','), '0'), '.'),
                            ),
                            'over_shipped'
                        );
                    }
                }

                ShipmentItem::query()->create([
                    'shipment_id' => $shipment->getKey(),
                    'po_id' => $item['po_id'],
                    'po_item_id' => $item['po_item_id'] ?? null,
                    'shipped_qty' => $item['shipped_qty'],
                    'carton_count' => $item['carton_count'] ?? null,
                    'remarks' => $item['remarks'] ?? null,
                ]);
            }
        });

        return $shipment->refresh();
    }

    /**
     * Mark it ready to go.
     */
    public function markReady(Shipment $shipment): Shipment
    {
        if ($shipment->status !== 'Planned') {
            throw new DomainRuleException(
                "This shipment is already {$shipment->status}.",
                'not_planned'
            );
        }

        if (ShipmentItem::query()->where('shipment_id', $shipment->getKey())->count() === 0) {
            throw new DomainRuleException(
                'Nothing has been loaded onto this shipment. A container declared ready and '
                .'empty is one the quality check cannot see into.',
                'items_required'
            );
        }

        $shipment->forceFill(['status' => 'Ready'])->save();

        return $shipment->refresh();
    }

    /**
     * Let it go.
     *
     * sp_release_shipment decides, not this method. It refuses a shipment
     * carrying an order with an outstanding failed inspection — found by
     * joining through the items — and that refusal is the database's, so it
     * holds for an import and a second client as much as for this screen.
     */
    public function release(Shipment $shipment): Shipment
    {
        if (ShipmentItem::query()->where('shipment_id', $shipment->getKey())->count() === 0) {
            throw new DomainRuleException(
                'Nothing has been loaded onto this shipment, so the quality check has nothing to '
                .'look at. Record what is going out before releasing it.',
                'items_required'
            );
        }

        StoredProcedure::call('sp_release_shipment', [
            $shipment->getKey(),
            ActingContext::userId(),
        ]);

        return $shipment->refresh();
    }

    /**
     * Every order on a shipment belongs to the buyer it was booked against.
     *
     * One container, one consignee. An order for another buyer on the same
     * shipment is somebody's goods going to the wrong company.
     */
    private function assertOrdersBelongToTheBuyer(Shipment $shipment, array $items): void
    {
        $poIds = array_unique(array_column($items, 'po_id'));

        $wrong = PurchaseOrder::query()
            ->whereIn('po_id', $poIds)
            ->where('buyer_id', '!=', $shipment->buyer_id)
            ->value('po_number');

        if ($wrong !== null) {
            throw new DomainRuleException(
                "Order {$wrong} belongs to a different buyer. One container goes to one "
                .'consignee — book a second shipment for the other buyer.',
                'buyer_mismatch'
            );
        }

        $missing = count($poIds) - PurchaseOrder::query()->whereIn('po_id', $poIds)->count();

        if ($missing > 0) {
            throw new DomainRuleException('No such order.', 'not_found', 404);
        }
    }
}
