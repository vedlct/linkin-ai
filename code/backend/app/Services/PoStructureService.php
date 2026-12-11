<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\LineCode;
use App\Models\Party;
use App\Models\PoDistribution;
use App\Models\PoExternalReference;
use App\Models\PoItemPrice;
use App\Models\PoPacking;
use App\Models\PoPartyRole;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use Illuminate\Support\Facades\DB;

/**
 * The parts of a buyer's order that a colour × size grid cannot hold.
 *
 * Q27 settled seven formats as the launch set, and each of them needs something
 * the grid has no room for:
 *
 *   JACK & JONES      a dozen countries, each with its own transport mode and
 *                     cargo closing date, and box-level packing under each
 *   MGF Sourcing      five organisations on one order — customer, ship-to,
 *                     vendor, factory, bill-to — at five different addresses
 *   Victoria's Secret three numbers for one order, a ship-to per line, and
 *                     three price components that add up to the line price
 *   Kariban           box, pack and bundle counts with weights
 *
 * None of it replaces the order: po_items still holds the grid, the header
 * still holds the total, and everything here hangs off one or the other.
 *
 * Each part is replaced whole rather than patched line by line. These come off
 * a document as a set — a re-read of the same PDF is a new set, not an edit of
 * the old one — and merging two sets of countries by hand is how a country
 * quietly stays behind after the buyer drops it.
 */
class PoStructureService
{
    /**
     * Everything the order carries beyond the grid, in one read.
     *
     * One call because the screen shows them together and a merchandiser
     * checking a document against the system reads down the page once.
     */
    public function forOrder(PurchaseOrder $order): array
    {
        $itemIds = DB::table('po_items')->where('po_id', $order->getKey())->pluck('po_item_id');

        return [
            'po_id' => $order->getKey(),
            'po_number' => $order->po_number,
            'references' => PoExternalReference::query()
                ->where('po_id', $order->getKey())
                ->orderByDesc('is_primary')
                ->orderBy('ref_type')
                ->get()
                ->map(fn (PoExternalReference $ref) => [
                    'id' => $ref->ref_id,
                    'ref_type' => $ref->ref_type,
                    'ref_value' => $ref->ref_value,
                    'ref_label' => $ref->ref_label,
                    'is_primary' => (bool) $ref->is_primary,
                ])->values(),

            'parties' => PoPartyRole::query()
                ->with(['party', 'item:po_item_id,colour_id,size_id'])
                ->where('po_id', $order->getKey())
                ->orderBy('role_type')
                ->get()
                ->map(fn (PoPartyRole $role) => [
                    'id' => $role->role_link_id,
                    'role_type' => $role->role_type,
                    'party_id' => $role->party_id,
                    'party_name' => $role->party?->party_name,
                    'party_code' => $role->party?->party_code,
                    'address' => $role->party?->address,
                    'country' => $role->party?->country,
                    'contact_person' => $role->party?->contact_person,
                    // Set only where the role differs from the header's.
                    'po_item_id' => $role->po_item_id,
                    'distribution_id' => $role->distribution_id,
                ])->values(),

            'distributions' => PoDistribution::query()
                ->with(['colour:colour_id,colour_name', 'shipTo:party_id,party_name'])
                ->where('po_id', $order->getKey())
                ->orderBy('country_name')
                ->get()
                ->map(fn (PoDistribution $split) => [
                    'id' => $split->distribution_id,
                    'country_code' => $split->country_code,
                    'country_name' => $split->country_name,
                    'assortment_code' => $split->assortment_code,
                    'colourway' => $split->colourway,
                    'colour' => $split->colour?->colour_name,
                    'ship_to' => $split->shipTo?->party_name,
                    'ship_to_party_id' => $split->ship_to_party_id,
                    'distribution_qty' => (float) $split->distribution_qty,
                    'port_of_loading' => $split->port_of_loading,
                    'transport_mode' => $split->transport_mode,
                    'cargo_closing_date' => $split->cargo_closing_date?->toDateString(),
                    'cancel_date' => $split->cancel_date?->toDateString(),
                    'delivery_date' => $split->delivery_date?->toDateString(),
                    'remarks' => $split->remarks,
                ])->values(),

            'packing' => PoPacking::query()
                ->with(['colour:colour_id,colour_name', 'size:size_id,size_label'])
                ->where('po_id', $order->getKey())
                ->orderBy('box_no')
                ->get()
                ->map(fn (PoPacking $box) => [
                    'id' => $box->packing_id,
                    'distribution_id' => $box->distribution_id,
                    'po_item_id' => $box->po_item_id,
                    'box_no' => $box->box_no,
                    'carton_no' => $box->carton_no,
                    'pack_type' => $box->pack_type,
                    'colour' => $box->colour?->colour_name,
                    'size' => $box->size?->size_label,
                    'ean_code' => $box->ean_code,
                    'qty_per_box' => (float) $box->qty_per_box,
                    'box_count' => $box->box_count === null ? null : (int) $box->box_count,
                    // Generated from the two above.
                    'total_qty' => (float) $box->total_qty,
                    'packs_per_bundle' => $box->packs_per_bundle,
                    'net_weight_kg' => $box->net_weight_kg === null ? null : (float) $box->net_weight_kg,
                    'gross_weight_kg' => $box->gross_weight_kg === null ? null : (float) $box->gross_weight_kg,
                    'carton_dimensions' => $box->carton_dimensions,
                ])->values(),

            'line_prices' => PoItemPrice::query()
                ->whereIn('po_item_id', $itemIds)
                ->orderBy('po_item_id')
                ->get()
                ->map(fn (PoItemPrice $price) => [
                    'id' => $price->price_id,
                    'po_item_id' => $price->po_item_id,
                    'price_type' => $price->price_type,
                    'amount' => (float) $price->amount,
                    'currency_code' => $price->currency_code,
                    'is_total' => (bool) $price->is_total,
                ])->values(),

            'line_codes' => LineCode::query()
                ->whereIn('po_item_id', $itemIds)
                ->orderBy('po_item_id')
                ->get()
                ->map(fn (LineCode $code) => [
                    'id' => $code->code_id,
                    'po_item_id' => $code->po_item_id,
                    'code_type' => $code->code_type,
                    'code_value' => $code->code_value,
                ])->values(),

            'totals' => $this->totals($order),
        ];
    }

    /**
     * Where the structure and the order disagree.
     *
     * The order's quantity comes from its grid; a distribution is a share of
     * that quantity and packing is the same goods in boxes. When the three do
     * not agree the document disagreed with itself, and a merchandiser needs to
     * see that rather than have one of the three silently chosen.
     */
    public function totals(PurchaseOrder $order): array
    {
        $ordered = (float) DB::table('po_items')->where('po_id', $order->getKey())->sum('order_qty');
        $distributed = (float) DB::table('po_distributions')
            ->where('po_id', $order->getKey())
            ->sum('distribution_qty');
        $packed = (float) DB::table('po_packing')->where('po_id', $order->getKey())->sum('total_qty');

        return [
            'ordered_qty' => round($ordered, 2),
            'distributed_qty' => round($distributed, 2),
            'packed_qty' => round($packed, 2),
            'distribution_gap' => $distributed > 0 ? round($ordered - $distributed, 2) : null,
            'packing_gap' => $packed > 0 ? round($ordered - $packed, 2) : null,
        ];
    }

    // -------------------------------------------------------- the writing

    /**
     * Replace the order's external references.
     *
     * At most one may be primary: it is the number that gets printed, and two
     * of those means the wrong one eventually is.
     */
    public function replaceReferences(PurchaseOrder $order, array $references): void
    {
        $primaries = array_filter($references, fn ($ref) => ! empty($ref['is_primary']));

        if (count($primaries) > 1) {
            throw new DomainRuleException(
                'Only one reference can be the primary one — it is the number that gets printed, '
                .'and two of those means the wrong one eventually is.',
                'one_primary'
            );
        }

        $this->assertNoDuplicates(
            array_map(fn ($ref) => ($ref['ref_type'] ?? '').'|'.($ref['ref_value'] ?? ''), $references),
            'The same reference appears twice.',
            'duplicate_reference'
        );

        DB::transaction(function () use ($order, $references) {
            PoExternalReference::query()->where('po_id', $order->getKey())->delete();

            foreach ($references as $ref) {
                PoExternalReference::query()->create([
                    'po_id' => $order->getKey(),
                    'ref_type' => $ref['ref_type'],
                    'ref_value' => $ref['ref_value'],
                    'ref_label' => $ref['ref_label'] ?? null,
                    'is_primary' => ! empty($ref['is_primary']),
                ]);
            }
        });
    }

    /**
     * Replace who plays what on the order.
     *
     * A party must exist before it can be given a role; where the caller sends
     * a name rather than an id, the party is created and kept, because the next
     * order from the same buyer ships to the same door.
     */
    public function replaceParties(PurchaseOrder $order, array $roles): void
    {
        DB::transaction(function () use ($order, $roles) {
            PoPartyRole::query()->where('po_id', $order->getKey())->delete();

            foreach ($roles as $role) {
                $partyId = $role['party_id'] ?? null;

                if (! $partyId) {
                    $partyId = $this->findOrCreateParty($order, $role);
                }

                PoPartyRole::query()->create([
                    'po_id' => $order->getKey(),
                    'party_id' => $partyId,
                    'role_type' => $role['role_type'],
                    'po_item_id' => $role['po_item_id'] ?? null,
                    'distribution_id' => $role['distribution_id'] ?? null,
                ]);
            }
        });
    }

    /**
     * Replace the country splits.
     *
     * Replacing rather than merging: these come off a document as a set, and a
     * re-read is a new set. Merging by hand is how a country stays behind after
     * the buyer drops it, and the goods are then made for nobody.
     *
     * Packing rows hang off distributions, so they go with them — a box bound
     * for a country the order no longer has is a box nobody will load.
     */
    public function replaceDistributions(PurchaseOrder $order, array $splits): void
    {
        DB::transaction(function () use ($order, $splits) {
            PoPacking::query()
                ->where('po_id', $order->getKey())
                ->whereNotNull('distribution_id')
                ->delete();

            PoDistribution::query()->where('po_id', $order->getKey())->delete();

            foreach ($splits as $split) {
                PoDistribution::query()->create([
                    'po_id' => $order->getKey(),
                    'country_code' => $split['country_code'] ?? null,
                    'country_name' => $split['country_name'] ?? null,
                    'assortment_code' => $split['assortment_code'] ?? null,
                    'colourway' => $split['colourway'] ?? null,
                    'colour_id' => $split['colour_id'] ?? null,
                    'ship_to_party_id' => $split['ship_to_party_id'] ?? null,
                    'distribution_qty' => $split['distribution_qty'] ?? 0,
                    'port_of_loading' => $split['port_of_loading'] ?? null,
                    'transport_mode' => $split['transport_mode'] ?? null,
                    'cargo_closing_date' => $split['cargo_closing_date'] ?? null,
                    'cancel_date' => $split['cancel_date'] ?? null,
                    'delivery_date' => $split['delivery_date'] ?? null,
                    'remarks' => $split['remarks'] ?? null,
                ]);
            }
        });
    }

    /**
     * Replace the box-level packing.
     *
     * total_qty is not accepted from the caller — the database computes it from
     * the pieces per box and the number of boxes, and a packing list whose
     * total does not follow from its own two figures is the reason a container
     * comes up short.
     */
    public function replacePacking(PurchaseOrder $order, array $boxes): void
    {
        DB::transaction(function () use ($order, $boxes) {
            PoPacking::query()->where('po_id', $order->getKey())->delete();

            foreach ($boxes as $box) {
                // Nulls are stripped rather than sent: pack_type is NOT NULL
                // with a default of its own, and sending null for a key the
                // caller simply did not mention would override that default
                // with a constraint violation.
                PoPacking::query()->create(array_filter([
                    'po_id' => $order->getKey(),
                    'distribution_id' => $box['distribution_id'] ?? null,
                    'po_item_id' => $box['po_item_id'] ?? null,
                    'box_no' => $box['box_no'] ?? null,
                    'carton_no' => $box['carton_no'] ?? null,
                    'pack_type' => $box['pack_type'] ?? null,
                    'colour_id' => $box['colour_id'] ?? null,
                    'size_id' => $box['size_id'] ?? null,
                    'ean_code' => $box['ean_code'] ?? null,
                    'qty_per_box' => $box['qty_per_box'] ?? null,
                    'box_count' => $box['box_count'] ?? null,
                    'packs_per_bundle' => $box['packs_per_bundle'] ?? null,
                    'net_weight_kg' => $box['net_weight_kg'] ?? null,
                    'gross_weight_kg' => $box['gross_weight_kg'] ?? null,
                    'carton_dimensions' => $box['carton_dimensions'] ?? null,
                ], fn ($value) => $value !== null));
            }
        });
    }

    /**
     * Replace one line's price components.
     *
     * The components are what the buyer stated. Where the document also states
     * a total, it is kept as a row of its own marked is_total rather than
     * checked against the sum — when the two disagree that is the buyer's
     * arithmetic to explain, and overwriting either would hide the question.
     */
    public function replaceLinePrices(int $poItemId, array $prices): void
    {
        $this->assertLineBelongsToThisCompany($poItemId);

        DB::transaction(function () use ($poItemId, $prices) {
            PoItemPrice::query()->where('po_item_id', $poItemId)->delete();

            foreach ($prices as $price) {
                PoItemPrice::query()->create([
                    'po_item_id' => $poItemId,
                    'price_type' => $price['price_type'],
                    'amount' => $price['amount'],
                    'currency_code' => $price['currency_code'] ?? 'USD',
                    'is_total' => ! empty($price['is_total']),
                ]);
            }
        });
    }

    /**
     * Replace one line's buyer codes.
     */
    public function replaceLineCodes(int $poItemId, array $codes): void
    {
        $this->assertLineBelongsToThisCompany($poItemId);

        $this->assertNoDuplicates(
            array_map(fn ($code) => ($code['code_type'] ?? '').'|'.($code['code_value'] ?? ''), $codes),
            'The same code appears twice on this line.',
            'duplicate_code'
        );

        DB::transaction(function () use ($poItemId, $codes) {
            LineCode::query()->where('po_item_id', $poItemId)->delete();

            foreach ($codes as $code) {
                LineCode::query()->create([
                    'po_item_id' => $poItemId,
                    'code_type' => $code['code_type'],
                    'code_value' => $code['code_value'],
                ]);
            }
        });
    }

    // -------------------------------------------------------- the checking

    /**
     * A party of this name, or a new one.
     *
     * Kept against the buyer, so the ship-to addresses of a buyer are found
     * again on the next order rather than retyped — which is how one warehouse
     * comes to exist under four spellings.
     */
    private function findOrCreateParty(PurchaseOrder $order, array $role): int
    {
        $name = trim($role['party_name'] ?? '');

        if ($name === '') {
            throw new DomainRuleException(
                'A role has to name somebody. Give an existing party, or a name to create one.',
                'party_required'
            );
        }

        $existing = Party::query()
            ->where('party_name', $name)
            ->where(function ($query) use ($order) {
                $query->where('buyer_id', $order->buyer_id)->orWhereNull('buyer_id');
            })
            ->first();

        if ($existing) {
            return (int) $existing->getKey();
        }

        $party = Party::query()->create([
            'party_code' => $role['party_code'] ?? null,
            'party_name' => $name,
            'party_type' => $role['role_type'] === 'purchaser' ? 'purchaser' : $role['role_type'],
            'buyer_id' => $order->buyer_id,
            'contact_person' => $role['contact_person'] ?? null,
            'phone' => $role['phone'] ?? null,
            'email' => $role['email'] ?? null,
            'address' => $role['address'] ?? null,
            'country' => $role['country'] ?? null,
            'country_code' => $role['country_code'] ?? null,
            'is_active' => 1,
        ]);

        return (int) $party->getKey();
    }

    /**
     * A line the acting company's own order owns.
     *
     * The line-level endpoints take a line id rather than an order, so the
     * boundary has to be checked here — otherwise one company could price
     * another's line by guessing a number.
     */
    private function assertLineBelongsToThisCompany(int $poItemId): void
    {
        $exists = DB::table('po_items AS i')
            ->join('purchase_orders AS o', 'o.po_id', '=', 'i.po_id')
            ->where('i.po_item_id', $poItemId)
            ->where('o.company_id', ActingContext::companyId())
            ->exists();

        if (! $exists) {
            throw new DomainRuleException('No such order line.', 'not_found', 404);
        }
    }

    /**
     * @param  array<int, string>  $keys
     */
    private function assertNoDuplicates(array $keys, string $message, string $code): void
    {
        if (count($keys) !== count(array_unique($keys))) {
            throw new DomainRuleException($message, $code);
        }
    }
}
