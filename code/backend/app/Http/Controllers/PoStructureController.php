<?php

namespace App\Http\Controllers;

use App\Models\Party;
use App\Models\PurchaseOrder;
use App\Services\PoStructureService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The parts of a buyer's order a colour × size grid cannot hold.
 *
 * Read in one call because the screen shows them together — a merchandiser
 * checking a document against the system reads down the page once. Written one
 * part at a time, and each part whole: these come off a document as a set, and
 * merging two sets of countries by hand is how a country stays behind after the
 * buyer drops it.
 */
class PoStructureController extends Controller
{
    public function __construct(private readonly PoStructureService $structure) {}

    public function show(int $poId): JsonResponse
    {
        $order = PurchaseOrder::query()->findOrFail($poId);

        return ApiResponse::ok($this->structure->forOrder($order));
    }

    /**
     * The organisations known to this company, for the role pickers.
     *
     * Narrowed to a buyer where one is given: a ship-to of Bestseller's is of
     * no use on an MGF order, and a list of every address anybody has ever
     * typed is a list nobody reads.
     */
    public function parties(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer_id' => ['nullable', 'integer'],
            'party_type' => ['nullable', 'string', 'max:20'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $parties = Party::query()
            ->active()
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('buyer_id', $v)->orWhereNull('buyer_id');
            }))
            ->when($filters['party_type'] ?? null, fn ($q, $v) => $q->where('party_type', $v))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('party_name', 'like', "%{$v}%")
                    ->orWhere('party_code', 'like', "%{$v}%");
            }))
            ->orderBy('party_name')
            ->limit(300)
            ->get();

        return ApiResponse::ok($parties->map(fn (Party $party) => [
            'id' => $party->party_id,
            'party_code' => $party->party_code,
            'party_name' => $party->party_name,
            'party_type' => $party->party_type,
            'buyer_id' => $party->buyer_id,
            'contact_person' => $party->contact_person,
            'phone' => $party->phone,
            'email' => $party->email,
            'address' => $party->address,
            'country' => $party->country,
            'country_code' => $party->country_code,
        ])->values());
    }

    public function storeParty(Request $request): JsonResponse
    {
        $input = $request->validate([
            'party_name' => ['required', 'string', 'max:160'],
            'party_type' => ['required', 'in:customer,ship_to,bill_to,vendor,factory,agent,purchaser,other'],
            'party_code' => ['nullable', 'string', 'max:40'],
            'buyer_id' => ['nullable', 'integer'],
            'contact_person' => ['nullable', 'string', 'max:120'],
            'phone' => ['nullable', 'string', 'max:40'],
            'email' => ['nullable', 'string', 'max:120'],
            'address' => ['nullable', 'string', 'max:400'],
            'country' => ['nullable', 'string', 'max:80'],
            'country_code' => ['nullable', 'string', 'max:10'],
        ]);

        $party = Party::query()->create($input + ['is_active' => 1]);

        return ApiResponse::created([
            'id' => $party->party_id,
            'party_name' => $party->party_name,
            'party_type' => $party->party_type,
        ]);
    }

    public function replaceReferences(Request $request, int $poId): JsonResponse
    {
        $input = $request->validate([
            'references' => ['present', 'array'],
            'references.*.ref_type' => ['required', 'string', 'max:40'],
            'references.*.ref_value' => ['required', 'string', 'max:80'],
            'references.*.ref_label' => ['nullable', 'string', 'max:120'],
            'references.*.is_primary' => ['nullable', 'boolean'],
        ]);

        $order = PurchaseOrder::query()->findOrFail($poId);
        $this->structure->replaceReferences($order, $input['references']);

        return ApiResponse::ok($this->structure->forOrder($order));
    }

    public function replaceParties(Request $request, int $poId): JsonResponse
    {
        $input = $request->validate([
            'parties' => ['present', 'array'],
            'parties.*.role_type' => ['required', 'in:customer,ship_to,bill_to,vendor,factory,agent,purchaser'],
            'parties.*.party_id' => ['nullable', 'integer'],
            'parties.*.party_name' => ['nullable', 'string', 'max:160'],
            'parties.*.party_code' => ['nullable', 'string', 'max:40'],
            'parties.*.contact_person' => ['nullable', 'string', 'max:120'],
            'parties.*.phone' => ['nullable', 'string', 'max:40'],
            'parties.*.email' => ['nullable', 'string', 'max:120'],
            'parties.*.address' => ['nullable', 'string', 'max:400'],
            'parties.*.country' => ['nullable', 'string', 'max:80'],
            'parties.*.country_code' => ['nullable', 'string', 'max:10'],
            'parties.*.po_item_id' => ['nullable', 'integer'],
            'parties.*.distribution_id' => ['nullable', 'integer'],
        ]);

        $order = PurchaseOrder::query()->findOrFail($poId);
        $this->structure->replaceParties($order, $input['parties']);

        return ApiResponse::ok($this->structure->forOrder($order));
    }

    public function replaceDistributions(Request $request, int $poId): JsonResponse
    {
        $input = $request->validate([
            'distributions' => ['present', 'array'],
            'distributions.*.country_code' => ['nullable', 'string', 'max:10'],
            'distributions.*.country_name' => ['nullable', 'string', 'max:80'],
            'distributions.*.assortment_code' => ['nullable', 'string', 'max:60'],
            'distributions.*.colourway' => ['nullable', 'string', 'max:80'],
            'distributions.*.colour_id' => ['nullable', 'integer'],
            'distributions.*.ship_to_party_id' => ['nullable', 'integer'],
            'distributions.*.distribution_qty' => ['nullable', 'numeric', 'min:0'],
            'distributions.*.port_of_loading' => ['nullable', 'string', 'max:80'],
            'distributions.*.transport_mode' => ['nullable', 'in:Sea,Air,Road,Courier,Rail'],
            'distributions.*.cargo_closing_date' => ['nullable', 'date'],
            'distributions.*.cancel_date' => ['nullable', 'date'],
            'distributions.*.delivery_date' => ['nullable', 'date'],
            'distributions.*.remarks' => ['nullable', 'string', 'max:300'],
        ]);

        $order = PurchaseOrder::query()->findOrFail($poId);
        $this->structure->replaceDistributions($order, $input['distributions']);

        return ApiResponse::ok($this->structure->forOrder($order));
    }

    public function replacePacking(Request $request, int $poId): JsonResponse
    {
        $input = $request->validate([
            'packing' => ['present', 'array'],
            'packing.*.distribution_id' => ['nullable', 'integer'],
            'packing.*.po_item_id' => ['nullable', 'integer'],
            'packing.*.box_no' => ['nullable', 'string', 'max:40'],
            'packing.*.carton_no' => ['nullable', 'string', 'max:40'],
            'packing.*.pack_type' => ['nullable', 'in:solid,assorted,prepack,bundle'],
            'packing.*.colour_id' => ['nullable', 'integer'],
            'packing.*.size_id' => ['nullable', 'integer'],
            'packing.*.ean_code' => ['nullable', 'string', 'max:40'],
            'packing.*.qty_per_box' => ['nullable', 'numeric', 'min:0'],
            'packing.*.box_count' => ['nullable', 'integer', 'min:0'],
            'packing.*.packs_per_bundle' => ['nullable', 'integer', 'min:0'],
            'packing.*.net_weight_kg' => ['nullable', 'numeric', 'min:0'],
            'packing.*.gross_weight_kg' => ['nullable', 'numeric', 'min:0'],
            'packing.*.carton_dimensions' => ['nullable', 'string', 'max:60'],
        ]);

        $order = PurchaseOrder::query()->findOrFail($poId);
        $this->structure->replacePacking($order, $input['packing']);

        return ApiResponse::ok($this->structure->forOrder($order));
    }

    public function replaceLinePrices(Request $request, int $poItemId): JsonResponse
    {
        $input = $request->validate([
            'prices' => ['present', 'array'],
            'prices.*.price_type' => ['required', 'string', 'max:40'],
            'prices.*.amount' => ['required', 'numeric'],
            'prices.*.currency_code' => ['nullable', 'string', 'size:3'],
            'prices.*.is_total' => ['nullable', 'boolean'],
        ]);

        $this->structure->replaceLinePrices($poItemId, $input['prices']);

        return ApiResponse::ok($this->structure->forOrder($this->orderOfLine($poItemId)));
    }

    public function replaceLineCodes(Request $request, int $poItemId): JsonResponse
    {
        $input = $request->validate([
            'codes' => ['present', 'array'],
            'codes.*.code_type' => ['required', 'string', 'max:40'],
            'codes.*.code_value' => ['required', 'string', 'max:80'],
        ]);

        $this->structure->replaceLineCodes($poItemId, $input['codes']);

        return ApiResponse::ok($this->structure->forOrder($this->orderOfLine($poItemId)));
    }

    /**
     * The order a line belongs to.
     *
     * Found through the scoped model rather than by a raw join, so a line of
     * another company's order is a 404 here as well as in the service.
     */
    private function orderOfLine(int $poItemId): PurchaseOrder
    {
        $poId = DB::table('po_items')
            ->where('po_item_id', $poItemId)
            ->value('po_id');

        return PurchaseOrder::query()->findOrFail($poId);
    }
}
