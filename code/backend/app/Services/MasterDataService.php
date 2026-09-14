<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\Buyer;
use App\Models\BuyerBrand;
use App\Models\Material;
use App\Models\Style;
use App\Models\Supplier;
use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

/**
 * The four things everything else points at.
 *
 * A purchase order needs a buyer and a style; a supplier invoice, a letter of
 * credit and every yarn order need a supplier; a consumption sheet, a
 * requirement and every stock lot need a material. Until now none of the four
 * could be created except by writing SQL, which meant the system could run the
 * demo data and nothing else.
 *
 * Two rules run through all of them.
 *
 * A code is unique within a company and cannot be changed afterwards. It is
 * what people write on paper and search by, and what half the other tables were
 * matched on when they were imported; renaming one silently orphans whatever
 * was filed under the old spelling.
 *
 * Nothing is deleted. A buyer with orders, a supplier with invoices, a material
 * with stock — each is history somebody may need to read. They are deactivated
 * instead, which takes them out of every picker and leaves the record intact.
 */
class MasterDataService
{
    // ------------------------------------------------------------- buyers

    public function createBuyer(array $input): Buyer
    {
        $this->assertCodeIsFree(Buyer::class, 'buyer_code', $input['buyer_code']);

        $buyer = new Buyer;
        $buyer->fill([
            'buyer_code' => $this->normaliseCode($input['buyer_code']),
            'buyer_name' => trim($input['buyer_name']),
            'country' => $input['country'] ?? null,
            'default_currency' => $input['default_currency'] ?? 'USD',
            'default_scale_id' => $input['default_scale_id'] ?? null,
            'payment_terms' => $input['payment_terms'] ?? null,
            'status' => 'Active',
        ]);
        $buyer->company_id = ActingContext::companyId();
        $buyer->save();

        return $buyer->refresh();
    }

    public function updateBuyer(Buyer $buyer, array $input): Buyer
    {
        $this->assertCodeUnchanged($input, 'buyer_code', $buyer->buyer_code);

        $buyer->forceFill($this->onlyGiven($input, [
            'buyer_name', 'country', 'default_currency',
            'default_scale_id', 'payment_terms', 'status',
        ]))->save();

        return $buyer->refresh();
    }

    /**
     * A brand the buyer orders under.
     *
     * Bestseller is one buyer and JACK & JONES, ONLY and VERO MODA are three
     * brands of theirs; the status board is cut along the brands, so they are
     * chosen from a list rather than typed — the source workbook spells one
     * brand five ways.
     */
    public function createBrand(Buyer $buyer, array $input): BuyerBrand
    {
        $exists = BuyerBrand::query()
            ->where('buyer_id', $buyer->getKey())
            ->where('brand_name', trim($input['brand_name']))
            ->exists();

        if ($exists) {
            throw new DomainRuleException(
                'This buyer already has a brand of that name.',
                'brand_exists',
                409
            );
        }

        $brand = new BuyerBrand;
        $brand->fill([
            'buyer_id' => $buyer->getKey(),
            // The table requires a code and most buyers do not give one, so it
            // is made from the name: "JACK & JONES" becomes JACK-JONES. Unique
            // per buyer, which is what the table's own index asks for.
            'brand_code' => $this->normaliseCode($input['brand_code'] ?? '') ?: $this->codeFrom($input['brand_name']),
            'brand_name' => trim($input['brand_name']),
            'sort_order' => $input['sort_order'] ?? 0,
            'is_active' => true,
        ]);
        $brand->save();

        return $brand->refresh();
    }

    // ---------------------------------------------------------- suppliers

    public function createSupplier(array $input): Supplier
    {
        $this->assertCodeIsFree(Supplier::class, 'supplier_code', $input['supplier_code']);

        $supplier = new Supplier;
        $supplier->fill([
            'supplier_code' => $this->normaliseCode($input['supplier_code']),
            'supplier_name' => trim($input['supplier_name']),
            'supplier_type' => $input['supplier_type'],
            'country' => $input['country'] ?? null,
            'address' => $input['address'] ?? null,
            'default_currency' => $input['default_currency'] ?? 'USD',
            'lead_time_days' => $input['lead_time_days'] ?? null,
            'notes' => $input['notes'] ?? null,
            'status' => 'Active',
        ]);
        $supplier->company_id = ActingContext::companyId();
        $supplier->save();

        return $supplier->refresh();
    }

    public function updateSupplier(Supplier $supplier, array $input): Supplier
    {
        $this->assertCodeUnchanged($input, 'supplier_code', $supplier->supplier_code);

        $supplier->forceFill($this->onlyGiven($input, [
            'supplier_name', 'supplier_type', 'country', 'address',
            'default_currency', 'lead_time_days', 'rating', 'notes', 'status',
        ]))->save();

        return $supplier->refresh();
    }

    // ------------------------------------------------------------- styles

    /**
     * A style belongs to a buyer.
     *
     * It is their design, and the budget gate, the sample rounds and the
     * consumption sheet are all read per buyer and style. A style with no buyer
     * would fall out of every one of them.
     */
    public function createStyle(array $input): Style
    {
        $this->assertCodeIsFree(Style::class, 'style_no', $input['style_no']);

        $buyer = Buyer::query()->find($input['buyer_id']);

        if (! $buyer) {
            throw new DomainRuleException('No such buyer.', 'not_found', 404);
        }

        $style = new Style;
        $style->fill([
            'style_no' => $this->normaliseCode($input['style_no']),
            'style_name' => trim($input['style_name']),
            'buyer_id' => $buyer->getKey(),
            'season_id' => $input['season_id'] ?? null,
            'gauge_id' => $input['gauge_id'] ?? null,
            'quality' => $input['quality'] ?? null,
            'description' => $input['description'] ?? null,
        ]);
        $style->company_id = ActingContext::companyId();
        $style->save();

        return $style->refresh();
    }

    public function updateStyle(Style $style, array $input): Style
    {
        $this->assertCodeUnchanged($input, 'style_no', $style->style_no);

        if (array_key_exists('buyer_id', $input) && (int) $input['buyer_id'] !== (int) $style->buyer_id) {
            throw new DomainRuleException(
                'A style belongs to the buyer it was designed for. Moving it would take its '
                .'orders, samples and budgets with it — raise it under the other buyer instead.',
                'buyer_fixed'
            );
        }

        $style->forceFill($this->onlyGiven($input, [
            'style_name', 'season_id', 'gauge_id', 'quality', 'description',
        ]))->save();

        return $style->refresh();
    }

    // ---------------------------------------------------------- materials

    public function createMaterial(array $input): Material
    {
        $this->assertCodeIsFree(Material::class, 'material_code', $input['material_code']);

        $material = new Material;
        $material->fill([
            'material_code' => $this->normaliseCode($input['material_code']),
            'material_name' => trim($input['material_name']),
            'material_category' => $input['material_category'],
            'type_id' => $input['type_id'] ?? null,
            'composition' => $input['composition'] ?? null,
            'count_or_spec' => $input['count_or_spec'] ?? null,
            'colour_id' => $input['colour_id'] ?? null,
            'uom_id' => $input['uom_id'],
            'reorder_level' => $input['reorder_level'] ?? null,
            'is_active' => true,
        ]);
        $material->company_id = ActingContext::companyId();
        $material->save();

        return $material->refresh();
    }

    public function updateMaterial(Material $material, array $input): Material
    {
        $this->assertCodeUnchanged($input, 'material_code', $material->material_code);

        // The unit is what every stock lot, every requirement and every
        // consumption line was recorded in. Changing it afterwards would
        // silently reinterpret all of them: 500 kilos becomes 500 pieces.
        if (array_key_exists('uom_id', $input) && (int) $input['uom_id'] !== (int) $material->uom_id) {
            $inUse = DB::table('stock_items')->where('material_id', $material->getKey())->exists()
                || DB::table('style_consumption_items')->where('material_id', $material->getKey())->exists();

            if ($inUse) {
                throw new DomainRuleException(
                    'This material has already been counted and consumed in '
                    .($material->unitOfMeasure?->uom_code ?? 'its current unit')
                    .'. Changing the unit now would reinterpret every one of those figures.',
                    'uom_in_use'
                );
            }
        }

        $material->forceFill($this->onlyGiven($input, [
            'material_name', 'material_category', 'type_id', 'composition',
            'count_or_spec', 'colour_id', 'uom_id', 'reorder_level', 'is_active',
        ]))->save();

        return $material->refresh();
    }

    /**
     * Take something out of the pickers without losing what it did.
     *
     * Deleting a buyer with orders against it, or a material with stock, would
     * take the history with it. Everything here is deactivated instead.
     */
    public function deactivate(Model $record): Model
    {
        $column = match (true) {
            $record instanceof Material => 'is_active',
            default => 'status',
        };

        $record->forceFill([
            $column => $column === 'is_active' ? false : 'Inactive',
        ])->save();

        return $record->refresh();
    }

    // ------------------------------------------------------------ the checks

    /**
     * A code nobody in this company is already using.
     *
     * Including the inactive ones: a code is what was written on paper, and
     * reusing a retired supplier's code would make two different companies
     * share one reference.
     */
    private function assertCodeIsFree(string $modelClass, string $column, string $code): void
    {
        $code = $this->normaliseCode($code);

        if ($code === '') {
            throw new DomainRuleException('A code is required.', 'code_required');
        }

        $exists = $modelClass::query()->where($column, $code)->exists();

        if ($exists) {
            throw new DomainRuleException(
                "The code {$code} is already in use. It is what people write on paper and search "
                .'by, so two of them would mean two different things under one reference.',
                'code_exists',
                409
            );
        }
    }

    /**
     * A code is not renamed.
     *
     * Half the other tables were matched on it when they were imported, and
     * renaming one orphans whatever was filed under the old spelling. A sent
     * value that matches is ignored rather than refused — a client echoing the
     * record back should not be an error.
     */
    private function assertCodeUnchanged(array $input, string $column, string $current): void
    {
        if (! array_key_exists($column, $input) || $input[$column] === null) {
            return;
        }

        if ($this->normaliseCode($input[$column]) !== $current) {
            throw new DomainRuleException(
                'A code cannot be changed once it is in use — it is what everything else was '
                .'filed under. Deactivate this one and raise a new record if the code was wrong.',
                'code_fixed'
            );
        }
    }

    private function normaliseCode(string $code): string
    {
        return strtoupper(trim($code));
    }

    /**
     * A code made out of a name.
     *
     * For the one master whose code nobody supplies: "JACK & JONES" becomes
     * JACK-JONES. Letters, digits and a single dash between words, cut to the
     * column's width.
     */
    private function codeFrom(string $name): string
    {
        $code = preg_replace('/[^A-Z0-9]+/', '-', strtoupper(trim($name)));

        return substr(trim((string) $code, '-'), 0, 40);
    }

    /**
     * @param  array<int, string>  $columns
     * @return array<string, mixed>
     */
    private function onlyGiven(array $input, array $columns): array
    {
        $changes = [];

        foreach ($columns as $column) {
            if (array_key_exists($column, $input) && $input[$column] !== null) {
                $changes[$column] = is_string($input[$column])
                    ? trim($input[$column])
                    : $input[$column];
            }
        }

        return $changes;
    }
}
