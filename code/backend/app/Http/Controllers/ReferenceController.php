<?php

namespace App\Http\Controllers;

use App\Models\Bank;
use App\Models\Buyer;
use App\Models\BuyerBrand;
use App\Models\Colour;
use App\Models\Company;
use App\Models\CompanyBankAccount;
use App\Models\Gauge;
use App\Models\Material;
use App\Models\PoStatus;
use App\Models\RawMaterialType;
use App\Models\SamplePhase;
use App\Models\SampleType;
use App\Models\Season;
use App\Models\Size;
use App\Models\SizeScale;
use App\Models\StockLocation;
use App\Models\Style;
use App\Models\Supplier;
use App\Models\UnitOfMeasure;
use App\Models\User;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Reference data for the interface.
 *
 * Served as one document rather than a dozen endpoints, because a screen with
 * eight dropdowns should cost one request, not eight. The client asks for the
 * sets it needs by name.
 *
 * Everything here is already company-scoped by the models: buyers, suppliers,
 * styles and materials return this company's records plus the shared ones,
 * while colours and sizes are global.
 */
class ReferenceController extends Controller
{
    /**
     * The sets a caller may ask for, and how each is built.
     *
     * Held as a map so that adding a set is one line, and so an unknown name is
     * refused with the list of valid ones rather than silently ignored.
     */
    private function sets(): array
    {
        return [
            'buyers' => fn () => Buyer::query()
                ->where('status', 'active')
                ->orderBy('buyer_name')
                ->get(['buyer_id', 'buyer_code', 'buyer_name', 'default_currency', 'company_id'])
                ->map(fn ($b) => [
                    'id' => $b->buyer_id,
                    'code' => $b->buyer_code,
                    'name' => $b->buyer_name,
                    'currency' => $b->default_currency,
                    'shared' => $b->company_id === null,
                ]),

            'suppliers' => fn () => Supplier::query()
                ->where('status', 'active')
                ->orderBy('supplier_name')
                ->get(['supplier_id', 'supplier_code', 'supplier_name', 'supplier_type', 'default_currency', 'lead_time_days'])
                ->map(fn ($s) => [
                    'id' => $s->supplier_id,
                    'code' => $s->supplier_code,
                    'name' => $s->supplier_name,
                    'type' => $s->supplier_type,
                    'currency' => $s->default_currency,
                    'lead_time_days' => $s->lead_time_days,
                ]),

            'styles' => fn () => Style::query()
                ->orderBy('style_no')
                ->get(['style_id', 'style_no', 'style_name', 'buyer_id', 'gauge_id'])
                ->map(fn ($s) => [
                    'id' => $s->style_id,
                    'code' => $s->style_no,
                    'name' => $s->style_name,
                    'buyer_id' => $s->buyer_id,
                    'gauge_id' => $s->gauge_id,
                ]),

            'materials' => fn () => Material::query()
                ->where('is_active', 1)
                ->orderBy('material_name')
                ->get(['material_id', 'material_code', 'material_name', 'material_category', 'uom_id'])
                ->map(fn ($m) => [
                    'id' => $m->material_id,
                    'code' => $m->material_code,
                    'name' => $m->material_name,
                    'category' => $m->material_category,
                    'uom_id' => $m->uom_id,
                ]),

            // The brands a buyer orders under. The status board is cut along
            // these, so they are chosen from a list rather than typed — the
            // source workbook spells one brand five ways.
            'brands' => fn () => BuyerBrand::query()
                ->where('is_active', 1)
                ->orderBy('buyer_id')
                ->orderBy('sort_order')
                ->orderBy('brand_name')
                ->get(['brand_id', 'buyer_id', 'brand_code', 'brand_name'])
                ->map(fn ($b) => [
                    'id' => $b->brand_id,
                    'buyer_id' => $b->buyer_id,
                    'code' => $b->brand_code,
                    'name' => $b->brand_name,
                ]),

            // The conversations sampling runs through, in order. made_by is what
            // tells a screen whether the designer team is in this one at all.
            'sample_phases' => fn () => SamplePhase::query()
                ->where('is_active', 1)
                ->orderBy('sequence_order')
                ->get(['phase_id as id', 'phase_code as code', 'phase_name as name',
                    'sequence_order', 'made_by', 'description']),

            'sample_types' => fn () => SampleType::query()
                ->where('is_active', 1)
                ->orderBy('sort_order')
                ->get(['sample_type_id as id', 'type_code as code', 'type_name as name',
                    'phase_id', 'description']),

            // Who a sample can be assigned to. Merchandising and admin only —
            // the status board asks who is chasing the sample, and a yarn or
            // store user is never the answer.
            'merchandisers' => fn () => $this->people(['merchandising_user', 'super_admin']),

            // The knit designers who develop a style. The workbook writes them
            // by name; a name cannot be filtered or held to account, so the
            // screen offers this list and keeps the typed name as a fallback
            // for someone with no login.
            'designers' => fn () => $this->people(['design_user', 'super_admin']),

            'colours' => fn () => Colour::query()->orderBy('colour_name')
                ->get(['colour_id as id', 'colour_code as code', 'colour_name as name', 'hex_value as hex']),

            'sizes' => fn () => Size::query()->orderBy('scale_id')->orderBy('sort_order')
                ->get(['size_id as id', 'scale_id', 'size_label as label']),

            'size_scales' => fn () => SizeScale::query()->orderBy('scale_code')
                ->get(['scale_id as id', 'scale_code as code', 'scale_name as name']),

            'seasons' => fn () => Season::query()->orderByDesc('start_date')
                ->get(['season_id as id', 'season_code as code', 'season_name as name', 'start_date', 'end_date']),

            'gauges' => fn () => Gauge::query()->orderBy('sort_order')
                ->get(['gauge_id as id', 'gauge_code as code', 'description']),

            'units' => fn () => UnitOfMeasure::query()->orderBy('uom_code')
                ->get(['uom_id as id', 'uom_code as code', 'uom_name as name', 'uom_family as family', 'factor_to_base']),

            'material_types' => fn () => RawMaterialType::query()->where('is_active', 1)->orderBy('sort_order')
                ->get(['type_id as id', 'type_code as code', 'type_name as name', 'material_category as category']),

            // Banks are shared: the same bank serves both companies, and two
            // records for it would mean two versions of one SWIFT code.
            'banks' => fn () => Bank::query()->where('is_active', 1)->orderBy('bank_name')
                ->get(['bank_id as id', 'bank_code as code', 'bank_name as name', 'branch_name', 'swift_code']),

            // The accounts are not shared — they are whose money it is — so
            // this set is company scoped by the model.
            'bank_accounts' => fn () => CompanyBankAccount::query()
                ->with('bank:bank_id,bank_name')
                ->where('is_active', 1)
                ->get(['account_id', 'bank_id', 'account_no', 'account_name', 'currency_code', 'is_default', 'company_id'])
                ->map(fn ($account) => [
                    'id' => $account->account_id,
                    'code' => $account->account_no,
                    'name' => trim(($account->bank?->bank_name ?? '').' · '.$account->account_no, ' ·'),
                    'currency' => $account->currency_code,
                    'is_default' => (bool) $account->is_default,
                ]),

            // Where goods can be booked in. Company scoped, and narrowed to the
            // stores — a delivery does not arrive on the knitting floor.
            'stock_locations' => fn () => StockLocation::query()
                ->where('is_active', 1)
                ->whereIn('location_type', ['yarn_store', 'accessories_store', 'quarantine'])
                ->orderBy('location_name')
                ->get(['location_id as id', 'location_code as code', 'location_name as name', 'location_type as type']),

            // Where goods can be booked out to. The other half of the same
            // list, and deliberately a separate set: an issue note going to
            // "Yarn Store — Main" is yarn that never left the store, and a
            // delivery booked onto the knitting floor is stock nobody counted.
            'floor_locations' => fn () => StockLocation::query()
                ->where('is_active', 1)
                ->whereIn('location_type', ['knitting_floor', 'linking_floor', 'finishing_floor'])
                ->orderBy('location_name')
                ->get(['location_id as id', 'location_code as code', 'location_name as name', 'location_type as type']),

            // The operating businesses somebody can be given. Not company
            // scoped: administration is where a person is put into both, so
            // the screen must be able to list the one it is not standing in.
            'companies' => fn () => Company::query()
                ->where('is_active', 1)
                ->orderBy('company_code')
                ->get(['company_id', 'company_code', 'company_name', 'legal_name'])
                ->map(fn ($c) => [
                    'id' => $c->company_id,
                    'code' => $c->company_code,
                    'name' => $c->company_name,
                    'label' => $c->legal_name ?? $c->company_name,
                ]),

            'order_statuses' => fn () => PoStatus::query()
                ->with('stage:stage_id,stage_code,stage_name,sequence_order')
                ->orderBy('sequence_order')
                ->get()
                ->map(fn ($s) => [
                    'id' => $s->status_id,
                    'code' => $s->status_code,
                    'label' => $s->status_label,
                    'progress_pct' => $s->progress_pct,
                    'is_terminal' => (bool) $s->is_terminal,
                    'stage' => $s->stage?->stage_name,
                ]),
        ];
    }

    /**
     * Active users holding any of these roles, as a dropdown.
     *
     * Archived users are left out by the model's soft deletes: someone who has
     * left should not be offered as the person chasing a sample, while the
     * samples they already own keep their name.
     *
     * @param  array<int, string>  $roles
     */
    private function people(array $roles)
    {
        return User::query()
            ->whereHas('role', fn ($q) => $q->whereIn('role_code', $roles))
            ->where('status', 'active')
            ->orderBy('full_name')
            ->get(['user_id', 'full_name', 'employee_code', 'designation'])
            ->map(fn ($u) => [
                'id' => $u->user_id,
                'code' => $u->employee_code,
                'name' => $u->full_name,
                'designation' => $u->designation,
            ]);
    }

    public function index(Request $request): JsonResponse
    {
        $sets = $this->sets();
        $asked = array_filter(explode(',', (string) $request->query('sets')));

        if ($asked === []) {
            $asked = array_keys($sets);
        }

        $unknown = array_diff($asked, array_keys($sets));

        if ($unknown !== []) {
            return ApiResponse::error(
                'unknown_reference_set',
                'No such reference set: '.implode(', ', $unknown).'. Available: '
                .implode(', ', array_keys($sets)).'.',
                422
            );
        }

        $data = [];
        foreach ($asked as $name) {
            $data[$name] = $sets[$name]();
        }

        return ApiResponse::ok($data);
    }
}
