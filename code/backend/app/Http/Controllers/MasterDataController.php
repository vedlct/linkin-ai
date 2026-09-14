<?php

namespace App\Http\Controllers;

use App\Models\Buyer;
use App\Models\Material;
use App\Models\Style;
use App\Models\Supplier;
use App\Services\MasterDataService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The four masters everything else points at.
 *
 * Buyers and styles are merchandising's: they take the order and answer for it.
 * Suppliers and materials are sourcing's: they are the catalogue of who can be
 * bought from and what can be bought. The routes are split that way rather than
 * hidden behind an administration screen, because the people who know a new
 * supplier's lead time are the people who negotiated it.
 *
 * Each list carries a usage count. A master with orders or stock against it is
 * one to deactivate rather than argue with, and the screen can say so before
 * somebody tries.
 */
class MasterDataController extends Controller
{
    public function __construct(private readonly MasterDataService $master) {}

    // ------------------------------------------------------------- buyers

    public function buyers(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:60'],
            'active_only' => ['nullable', 'boolean'],
        ]);

        $buyers = Buyer::query()
            ->with('brands:brand_id,buyer_id,brand_code,brand_name,is_active')
            ->withCount('orders')
            ->when($filters['active_only'] ?? false, fn ($q) => $q->where('status', 'Active'))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('buyer_name', 'like', "%{$v}%")
                    ->orWhere('buyer_code', 'like', "%{$v}%");
            }))
            ->orderBy('buyer_name')
            ->get();

        return ApiResponse::ok($buyers->map(fn (Buyer $buyer) => [
            'id' => $buyer->buyer_id,
            'buyer_code' => $buyer->buyer_code,
            'buyer_name' => $buyer->buyer_name,
            'country' => $buyer->country,
            'default_currency' => $buyer->default_currency,
            'payment_terms' => $buyer->payment_terms,
            'status' => $buyer->status,
            // What would be orphaned if this were ever deleted, which is why it
            // is deactivated instead.
            'order_count' => $buyer->orders_count ?? 0,
            'brands' => $buyer->brands->map(fn ($brand) => [
                'id' => $brand->brand_id,
                'brand_code' => $brand->brand_code,
                'brand_name' => $brand->brand_name,
                'is_active' => (bool) $brand->is_active,
            ])->values(),
        ])->values());
    }

    public function storeBuyer(Request $request): JsonResponse
    {
        $input = $request->validate([
            'buyer_code' => ['required', 'string', 'max:20'],
            'buyer_name' => ['required', 'string', 'max:120'],
            'country' => ['nullable', 'string', 'max:80'],
            'default_currency' => ['nullable', 'string', 'size:3'],
            'default_scale_id' => ['nullable', 'integer'],
            'payment_terms' => ['nullable', 'string', 'max:120'],
        ]);

        $buyer = $this->master->createBuyer($input);

        return ApiResponse::created([
            'id' => $buyer->buyer_id,
            'buyer_code' => $buyer->buyer_code,
            'buyer_name' => $buyer->buyer_name,
        ]);
    }

    public function updateBuyer(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'buyer_code' => ['nullable', 'string', 'max:20'],
            'buyer_name' => ['nullable', 'string', 'max:120'],
            'country' => ['nullable', 'string', 'max:80'],
            'default_currency' => ['nullable', 'string', 'size:3'],
            'default_scale_id' => ['nullable', 'integer'],
            'payment_terms' => ['nullable', 'string', 'max:120'],
            'status' => ['nullable', 'in:Active,Inactive'],
        ]);

        $buyer = Buyer::query()->findOrFail($id);

        return ApiResponse::ok([
            'id' => $this->master->updateBuyer($buyer, $input)->buyer_id,
        ]);
    }

    public function storeBrand(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'brand_name' => ['required', 'string', 'max:120'],
            'brand_code' => ['nullable', 'string', 'max:40'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
        ]);

        $buyer = Buyer::query()->findOrFail($id);
        $brand = $this->master->createBrand($buyer, $input);

        return ApiResponse::created([
            'id' => $brand->brand_id,
            'brand_name' => $brand->brand_name,
        ]);
    }

    public function deactivateBuyer(int $id): JsonResponse
    {
        $buyer = Buyer::query()->findOrFail($id);

        return ApiResponse::ok(['id' => $id, 'status' => $this->master->deactivate($buyer)->status]);
    }

    // ---------------------------------------------------------- suppliers

    public function suppliers(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:60'],
            'supplier_type' => ['nullable', 'in:Yarn,Accessories,Both'],
            'active_only' => ['nullable', 'boolean'],
        ]);

        $suppliers = Supplier::query()
            ->when($filters['active_only'] ?? false, fn ($q) => $q->where('status', 'Active'))
            ->when($filters['supplier_type'] ?? null, fn ($q, $v) => $q->where('supplier_type', $v))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('supplier_name', 'like', "%{$v}%")
                    ->orWhere('supplier_code', 'like', "%{$v}%");
            }))
            ->orderBy('supplier_name')
            ->get();

        $orderCounts = DB::table('yarn_supplier_orders')
            ->select('supplier_id', DB::raw('COUNT(*) AS n'))
            ->groupBy('supplier_id')
            ->pluck('n', 'supplier_id');

        return ApiResponse::ok($suppliers->map(fn (Supplier $supplier) => [
            'id' => $supplier->supplier_id,
            'supplier_code' => $supplier->supplier_code,
            'supplier_name' => $supplier->supplier_name,
            'supplier_type' => $supplier->supplier_type,
            'country' => $supplier->country,
            // Whether the money leaves the country, which is what decides
            // between a letter of credit and a local transfer.
            'is_foreign' => $supplier->isForeign(),
            'address' => $supplier->address,
            'default_currency' => $supplier->default_currency,
            'lead_time_days' => $supplier->lead_time_days,
            'rating' => $supplier->rating,
            'notes' => $supplier->notes,
            'status' => $supplier->status,
            'order_count' => (int) ($orderCounts[$supplier->supplier_id] ?? 0),
        ])->values());
    }

    public function storeSupplier(Request $request): JsonResponse
    {
        $input = $request->validate([
            'supplier_code' => ['required', 'string', 'max:20'],
            'supplier_name' => ['required', 'string', 'max:150'],
            'supplier_type' => ['required', 'in:Yarn,Accessories,Both'],
            'country' => ['nullable', 'string', 'max:80'],
            'address' => ['nullable', 'string', 'max:300'],
            'default_currency' => ['nullable', 'string', 'size:3'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'notes' => ['nullable', 'string', 'max:400'],
        ]);

        $supplier = $this->master->createSupplier($input);

        return ApiResponse::created([
            'id' => $supplier->supplier_id,
            'supplier_code' => $supplier->supplier_code,
            'supplier_name' => $supplier->supplier_name,
        ]);
    }

    public function updateSupplier(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'supplier_code' => ['nullable', 'string', 'max:20'],
            'supplier_name' => ['nullable', 'string', 'max:150'],
            'supplier_type' => ['nullable', 'in:Yarn,Accessories,Both'],
            'country' => ['nullable', 'string', 'max:80'],
            'address' => ['nullable', 'string', 'max:300'],
            'default_currency' => ['nullable', 'string', 'size:3'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'rating' => ['nullable', 'numeric', 'min:0', 'max:5'],
            'notes' => ['nullable', 'string', 'max:400'],
            'status' => ['nullable', 'in:Active,Inactive'],
        ]);

        $supplier = Supplier::query()->findOrFail($id);

        return ApiResponse::ok([
            'id' => $this->master->updateSupplier($supplier, $input)->supplier_id,
        ]);
    }

    public function deactivateSupplier(int $id): JsonResponse
    {
        $supplier = Supplier::query()->findOrFail($id);

        return ApiResponse::ok([
            'id' => $id,
            'status' => $this->master->deactivate($supplier)->status,
        ]);
    }

    // ------------------------------------------------------------- styles

    public function styles(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer_id' => ['nullable', 'integer'],
            'search' => ['nullable', 'string', 'max:60'],
        ]);

        $styles = Style::query()
            ->with(['buyer:buyer_id,buyer_name', 'season:season_id,season_code', 'gauge:gauge_id,gauge_code'])
            ->withCount('orders')
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('style_no', 'like', "%{$v}%")
                    ->orWhere('style_name', 'like', "%{$v}%");
            }))
            ->orderByDesc('style_id')
            ->limit(500)
            ->get();

        return ApiResponse::ok($styles->map(fn (Style $style) => [
            'id' => $style->style_id,
            'style_no' => $style->style_no,
            'style_name' => $style->style_name,
            'buyer_id' => $style->buyer_id,
            'buyer' => $style->buyer?->buyer_name,
            'season' => $style->season?->season_code,
            'season_id' => $style->season_id,
            'gauge' => $style->gauge?->gauge_code,
            'gauge_id' => $style->gauge_id,
            'quality' => $style->quality,
            'description' => $style->description,
            'order_count' => $style->orders_count ?? 0,
        ])->values());
    }

    public function storeStyle(Request $request): JsonResponse
    {
        $input = $request->validate([
            'style_no' => ['required', 'string', 'max:60'],
            'style_name' => ['required', 'string', 'max:150'],
            'buyer_id' => ['required', 'integer'],
            'season_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'quality' => ['nullable', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:400'],
        ]);

        $style = $this->master->createStyle($input);

        return ApiResponse::created([
            'id' => $style->style_id,
            'style_no' => $style->style_no,
            'style_name' => $style->style_name,
        ]);
    }

    public function updateStyle(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'style_no' => ['nullable', 'string', 'max:60'],
            'style_name' => ['nullable', 'string', 'max:150'],
            'buyer_id' => ['nullable', 'integer'],
            'season_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'quality' => ['nullable', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:400'],
        ]);

        $style = Style::query()->findOrFail($id);

        return ApiResponse::ok(['id' => $this->master->updateStyle($style, $input)->style_id]);
    }

    // ---------------------------------------------------------- materials

    public function materials(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'category' => ['nullable', 'in:Yarn,Accessory,Fabric,Packaging'],
            'search' => ['nullable', 'string', 'max:60'],
            'active_only' => ['nullable', 'boolean'],
        ]);

        $materials = Material::query()
            ->with([
                'unitOfMeasure:uom_id,uom_code',
                'colour:colour_id,colour_name',
                'type:type_id,type_name',
            ])
            ->when($filters['active_only'] ?? false, fn ($q) => $q->where('is_active', 1))
            ->when($filters['category'] ?? null, fn ($q, $v) => $q->where('material_category', $v))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(function ($w) use ($v) {
                $w->where('material_name', 'like', "%{$v}%")
                    ->orWhere('material_code', 'like', "%{$v}%")
                    ->orWhere('composition', 'like', "%{$v}%");
            }))
            ->orderBy('material_name')
            ->limit(500)
            ->get();

        $lotCounts = DB::table('stock_items')
            ->select('material_id', DB::raw('COUNT(*) AS n'))
            ->groupBy('material_id')
            ->pluck('n', 'material_id');

        return ApiResponse::ok($materials->map(fn (Material $material) => [
            'id' => $material->material_id,
            'material_code' => $material->material_code,
            'material_name' => $material->material_name,
            'category' => $material->material_category,
            'type' => $material->type?->type_name,
            'type_id' => $material->type_id,
            'composition' => $material->composition,
            'count_or_spec' => $material->count_or_spec,
            'colour' => $material->colour?->colour_name,
            'colour_id' => $material->colour_id,
            'uom' => $material->unitOfMeasure?->uom_code,
            'uom_id' => $material->uom_id,
            'reorder_level' => $material->reorder_level === null
                ? null
                : (float) $material->reorder_level,
            'is_active' => (bool) $material->is_active,
            // Lots already counted in this material's unit. Once there is one,
            // the unit is fixed.
            'lot_count' => (int) ($lotCounts[$material->material_id] ?? 0),
        ])->values());
    }

    public function storeMaterial(Request $request): JsonResponse
    {
        $input = $request->validate([
            'material_code' => ['required', 'string', 'max:40'],
            'material_name' => ['required', 'string', 'max:150'],
            'material_category' => ['required', 'in:Yarn,Accessory,Fabric,Packaging'],
            'uom_id' => ['required', 'integer'],
            'type_id' => ['nullable', 'integer'],
            'composition' => ['nullable', 'string', 'max:150'],
            'count_or_spec' => ['nullable', 'string', 'max:80'],
            'colour_id' => ['nullable', 'integer'],
            'reorder_level' => ['nullable', 'numeric', 'min:0'],
        ]);

        $material = $this->master->createMaterial($input);

        return ApiResponse::created([
            'id' => $material->material_id,
            'material_code' => $material->material_code,
            'material_name' => $material->material_name,
        ]);
    }

    public function updateMaterial(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'material_code' => ['nullable', 'string', 'max:40'],
            'material_name' => ['nullable', 'string', 'max:150'],
            'material_category' => ['nullable', 'in:Yarn,Accessory,Fabric,Packaging'],
            'uom_id' => ['nullable', 'integer'],
            'type_id' => ['nullable', 'integer'],
            'composition' => ['nullable', 'string', 'max:150'],
            'count_or_spec' => ['nullable', 'string', 'max:80'],
            'colour_id' => ['nullable', 'integer'],
            'reorder_level' => ['nullable', 'numeric', 'min:0'],
            'is_active' => ['nullable', 'boolean'],
        ]);

        $material = Material::query()->findOrFail($id);

        return ApiResponse::ok([
            'id' => $this->master->updateMaterial($material, $input)->material_id,
        ]);
    }
}
