<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The four masters everything else points at.
 *
 * Until these endpoints existed, a buyer, a supplier, a style and a material
 * could only be created by writing SQL — which meant the system could run its
 * demo data and nothing else. What is protected here is what happens once they
 * are in use:
 *
 *   A code is unique and cannot be renamed. It is what people write on paper
 *   and search by, and what half the other tables were matched on when they
 *   were imported.
 *
 *   Nothing is deleted. A buyer with orders and a material with stock are
 *   history somebody may need to read, so they are deactivated instead.
 *
 *   A material's unit is fixed once anything has been counted in it. Changing
 *   it afterwards would turn 500 kilos into 500 pieces without touching a
 *   single figure.
 */
class MasterDataTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        // Merchandising holds both modules the masters are split across.
        ['token' => $this->token] = $this->signIn('merch@linkin.ai', companyId: 1);
    }

    // ------------------------------------------------------------- buyers

    public function test_a_buyer_can_be_taken_on(): void
    {
        $code = 'BUY-'.$this->unique();

        $response = $this->postJson('/api/v1/masters/buyers', [
            'buyer_code' => $code,
            'buyer_name' => 'Northern Knitwear '.$this->unique(),
            'country' => 'Denmark',
            'default_currency' => 'EUR',
        ], $this->as($this->token));

        $response->assertCreated();
        $this->assertSame($code, $response->json('data.buyer_code'));
    }

    public function test_a_buyer_code_is_stored_the_way_it_is_searched(): void
    {
        $code = 'buy-'.strtolower($this->unique());

        $response = $this->postJson('/api/v1/masters/buyers', [
            'buyer_code' => "  {$code}  ",
            'buyer_name' => 'Casing Test '.$this->unique(),
        ], $this->as($this->token));

        $response->assertCreated();
        $this->assertSame(
            strtoupper(trim($code)),
            $response->json('data.buyer_code'),
            'One spelling, so a search finds it however it was typed.'
        );
    }

    public function test_two_buyers_cannot_share_a_code(): void
    {
        $code = 'BUY-'.$this->unique();

        $this->postJson('/api/v1/masters/buyers', [
            'buyer_code' => $code,
            'buyer_name' => 'Knitwear First '.$this->unique(),
        ], $this->as($this->token))->assertCreated();

        $response = $this->postJson('/api/v1/masters/buyers', [
            'buyer_code' => $code,
            'buyer_name' => 'Knitwear Second '.$this->unique(),
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'code_exists',
            'Two of them would mean two different things under one reference.'
        );
    }

    public function test_a_code_is_not_renamed_once_it_is_in_use(): void
    {
        $id = $this->aBuyer();

        $response = $this->patchJson("/api/v1/masters/buyers/{$id}", [
            'buyer_code' => 'BUY-SOMETHINGELSE',
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'code_fixed',
            'Everything else was filed under the old spelling.'
        );
    }

    public function test_sending_the_code_back_unchanged_is_not_an_error(): void
    {
        $id = $this->aBuyer();
        $code = DB::table('buyers')->where('buyer_id', $id)->value('buyer_code');

        $this->patchJson("/api/v1/masters/buyers/{$id}", [
            'buyer_code' => $code,
            'country' => 'Sweden',
        ], $this->as($this->token))->assertOk();

        $this->assertSame('Sweden', DB::table('buyers')->where('buyer_id', $id)->value('country'));
    }

    public function test_a_buyer_orders_under_brands(): void
    {
        $id = $this->aBuyer();

        $this->postJson("/api/v1/masters/buyers/{$id}/brands", [
            'brand_name' => 'JACK AND JONES '.$this->unique(),
        ], $this->as($this->token))->assertCreated();

        $this->postJson("/api/v1/masters/buyers/{$id}/brands", [
            'brand_name' => 'VERO MODA '.$this->unique(),
        ], $this->as($this->token))->assertCreated();

        $buyers = collect($this->getJson('/api/v1/masters/buyers', $this->as($this->token))->json('data'));
        $buyer = $buyers->firstWhere('id', $id);

        $this->assertCount(2, $buyer['brands'], 'One buyer, three brands is ordinary.');
    }

    public function test_the_same_brand_is_not_added_twice(): void
    {
        $id = $this->aBuyer();
        $brand = 'HOUSE LABEL '.$this->unique();

        $this->postJson("/api/v1/masters/buyers/{$id}/brands", [
            'brand_name' => $brand,
        ], $this->as($this->token))->assertCreated();

        $response = $this->postJson("/api/v1/masters/buyers/{$id}/brands", [
            'brand_name' => $brand,
        ], $this->as($this->token));

        $this->assertRefused($response, 'brand_exists', 'The board is cut along these.');
    }

    public function test_a_buyer_is_deactivated_rather_than_deleted(): void
    {
        $id = $this->aBuyer();

        $this->postJson("/api/v1/masters/buyers/{$id}/deactivate", [], $this->as($this->token))
            ->assertOk();

        $this->assertSame(
            'Inactive',
            DB::table('buyers')->where('buyer_id', $id)->value('status'),
            'A buyer with orders against them is history somebody may need to read.'
        );
    }

    // ---------------------------------------------------------- suppliers

    public function test_a_supplier_can_be_taken_on(): void
    {
        $response = $this->postJson('/api/v1/masters/suppliers', [
            'supplier_code' => 'SUP-'.$this->unique(),
            'supplier_name' => 'Anhui Yarn Mills '.$this->unique(),
            'supplier_type' => 'Yarn',
            'country' => 'China',
            'lead_time_days' => 35,
        ], $this->as($this->token));

        $response->assertCreated();
    }

    public function test_the_list_says_whether_the_money_leaves_the_country(): void
    {
        $this->postJson('/api/v1/masters/suppliers', [
            'supplier_code' => 'SUP-'.$this->unique(),
            'supplier_name' => 'Local Trims Ltd '.$this->unique(),
            'supplier_type' => 'Accessories',
            'country' => 'Bangladesh',
        ], $this->as($this->token))->assertCreated();

        $foreign = $this->postJson('/api/v1/masters/suppliers', [
            'supplier_code' => 'SUP-'.$this->unique(),
            'supplier_name' => 'Overseas Yarn '.$this->unique(),
            'supplier_type' => 'Yarn',
            'country' => 'China',
        ], $this->as($this->token));

        $suppliers = collect(
            $this->getJson('/api/v1/masters/suppliers', $this->as($this->token))->json('data')
        );

        $this->assertTrue(
            $suppliers->firstWhere('id', $foreign->json('data.id'))['is_foreign'],
            'Which is what decides between a letter of credit and a local transfer.'
        );
    }

    public function test_a_supplier_is_deactivated_rather_than_deleted(): void
    {
        $id = $this->aSupplier();

        $this->postJson("/api/v1/masters/suppliers/{$id}/deactivate", [], $this->as($this->token))
            ->assertOk();

        $this->assertSame(
            'Inactive',
            DB::table('suppliers')->where('supplier_id', $id)->value('status')
        );
    }

    // ------------------------------------------------------------- styles

    public function test_a_style_belongs_to_the_buyer_it_was_designed_for(): void
    {
        $buyerId = $this->aBuyer();

        $response = $this->postJson('/api/v1/masters/styles', [
            'style_no' => 'STY-'.$this->unique(),
            'style_name' => 'Cable Crew Neck '.$this->unique(),
            'buyer_id' => $buyerId,
        ], $this->as($this->token));

        $response->assertCreated();

        $styles = collect(
            $this->getJson("/api/v1/masters/styles?buyer_id={$buyerId}", $this->as($this->token))
                ->json('data')
        );

        $this->assertNotNull($styles->firstWhere('id', $response->json('data.id')));
    }

    public function test_a_style_is_not_moved_to_another_buyer(): void
    {
        $response = $this->postJson('/api/v1/masters/styles', [
            'style_no' => 'STY-'.$this->unique(),
            'style_name' => 'Cable Crew Neck '.$this->unique(),
            'buyer_id' => $this->aBuyer(),
        ], $this->as($this->token));

        $response->assertCreated();

        $moved = $this->patchJson("/api/v1/masters/styles/{$response->json('data.id')}", [
            'buyer_id' => $this->makeBuyer(),
        ], $this->as($this->token));

        $this->assertRefused(
            $moved,
            'buyer_fixed',
            'Moving it would take its orders, samples and budgets with it.'
        );
    }

    public function test_a_style_needs_a_buyer_that_exists(): void
    {
        $response = $this->postJson('/api/v1/masters/styles', [
            'style_no' => 'STY-'.$this->unique(),
            'style_name' => 'Orphan',
            'buyer_id' => 99999999,
        ], $this->as($this->token));

        $this->assertRefused($response, 'not_found', 'A style with no buyer falls out of everything.');
    }

    // ---------------------------------------------------------- materials

    public function test_a_material_can_be_added_to_the_catalogue(): void
    {
        $response = $this->postJson('/api/v1/masters/materials', [
            'material_code' => 'MAT-'.$this->unique(),
            'material_name' => 'Lambswool 2/28 '.$this->unique(),
            'material_category' => 'Yarn',
            'uom_id' => $this->aUom(),
            'composition' => '100% Lambswool',
            'reorder_level' => 250,
        ], $this->as($this->token));

        $response->assertCreated();
    }

    public function test_a_material_s_unit_can_be_corrected_before_anything_is_counted(): void
    {
        $id = $this->aMaterial();
        $otherUom = (int) DB::table('units_of_measure')
            ->where('uom_id', '!=', $this->aUom())
            ->value('uom_id');

        $this->patchJson("/api/v1/masters/materials/{$id}", [
            'uom_id' => $otherUom,
        ], $this->as($this->token))->assertOk();

        $this->assertSame(
            $otherUom,
            (int) DB::table('materials')->where('material_id', $id)->value('uom_id')
        );
    }

    public function test_a_material_s_unit_is_fixed_once_stock_has_been_counted_in_it(): void
    {
        $id = $this->aMaterial();

        DB::table('stock_items')->insert([
            'material_id' => $id,
            'location_id' => DB::table('stock_locations')->where('company_id', 1)->value('location_id'),
            'lot_no' => 'LOT-'.$this->unique(),
            'uom_id' => $this->aUom(),
        ]);

        $otherUom = (int) DB::table('units_of_measure')
            ->where('uom_id', '!=', $this->aUom())
            ->value('uom_id');

        $response = $this->patchJson("/api/v1/masters/materials/{$id}", [
            'uom_id' => $otherUom,
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'uom_in_use',
            'Changing it would turn 500 kilos into 500 pieces without touching a figure.'
        );
    }

    public function test_the_catalogue_says_how_many_lots_are_counted_in_each_material(): void
    {
        $id = $this->aMaterial();

        DB::table('stock_items')->insert([
            'material_id' => $id,
            'location_id' => DB::table('stock_locations')->where('company_id', 1)->value('location_id'),
            'lot_no' => 'LOT-'.$this->unique(),
            'uom_id' => $this->aUom(),
        ]);

        $code = DB::table('materials')->where('material_id', $id)->value('material_code');

        $materials = collect(
            $this->getJson("/api/v1/masters/materials?search={$code}", $this->as($this->token))
                ->json('data')
        );

        $this->assertSame(1, $materials->firstWhere('id', $id)['lot_count']);
    }

    // ------------------------------------------------- who may maintain what

    public function test_a_yarn_controller_does_not_maintain_the_buyer_list(): void
    {
        ['token' => $yarnToken] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $response = $this->postJson('/api/v1/masters/buyers', [
            'buyer_code' => 'BUY-'.$this->unique(),
            'buyer_name' => 'Not theirs to add '.$this->unique(),
        ], $this->as($yarnToken));

        $this->assertSame('module_forbidden', $response->json('error.code'));
    }

    public function test_a_design_user_does_not_maintain_the_supplier_list(): void
    {
        ['token' => $designToken] = $this->signIn('design@linkin.ai', companyId: 1);

        $response = $this->postJson('/api/v1/masters/suppliers', [
            'supplier_code' => 'SUP-'.$this->unique(),
            'supplier_name' => 'Not theirs to add '.$this->unique(),
            'supplier_type' => 'Yarn',
        ], $this->as($designToken));

        $this->assertSame(
            'module_forbidden',
            $response->json('error.code'),
            'The people who negotiated the lead time are the people who record it.'
        );
    }

    public function test_the_other_company_does_not_see_this_one_s_masters(): void
    {
        $id = $this->aSupplier();

        ['token' => $otherToken] = $this->signIn('merch@linkin.ai', companyId: 2);

        $suppliers = collect(
            $this->getJson('/api/v1/masters/suppliers', $this->as($otherToken))->json('data')
        );

        $this->assertNull($suppliers->firstWhere('id', $id));
    }

    // ----------------------------------------------------------- fixtures

    private ?int $buyerId = null;

    private ?int $supplierId = null;

    private ?int $materialId = null;

    private ?int $uomId = null;

    private function aBuyer(): int
    {
        if ($this->buyerId !== null) {
            return $this->buyerId;
        }

        $response = $this->postJson('/api/v1/masters/buyers', [
            'buyer_code' => 'BUY-'.$this->unique(),
            'buyer_name' => 'Test Buyer '.$this->unique(),
        ], $this->as($this->token));

        $response->assertCreated();

        return $this->buyerId = $response->json('data.id');
    }

    private function aSupplier(): int
    {
        if ($this->supplierId !== null) {
            return $this->supplierId;
        }

        $response = $this->postJson('/api/v1/masters/suppliers', [
            'supplier_code' => 'SUP-'.$this->unique(),
            'supplier_name' => 'Test Supplier '.$this->unique(),
            'supplier_type' => 'Yarn',
        ], $this->as($this->token));

        $response->assertCreated();

        return $this->supplierId = $response->json('data.id');
    }

    private function aMaterial(): int
    {
        if ($this->materialId !== null) {
            return $this->materialId;
        }

        $response = $this->postJson('/api/v1/masters/materials', [
            'material_code' => 'MAT-'.$this->unique(),
            'material_name' => 'Test Material '.$this->unique(),
            'material_category' => 'Yarn',
            'uom_id' => $this->aUom(),
        ], $this->as($this->token));

        $response->assertCreated();

        return $this->materialId = $response->json('data.id');
    }

    private function aUom(): int
    {
        return $this->uomId ??= (int) DB::table('units_of_measure')->orderBy('uom_id')->value('uom_id');
    }
}
