<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One country's share of an order.
 *
 * Bestseller splits a JACK & JONES order across a dozen countries, and each
 * split carries its own transport mode, cargo closing date and cancel date —
 * Germany goes by sea and closes in March, Norway goes by air and closes in
 * April. One delivery date on the header would be wrong for eleven of them.
 *
 * The quantity here is a share of the order, not an addition to it: the order's
 * own quantity still comes from po_items. Where the two disagree the document
 * disagreed with itself, and the review screen says so rather than picking one.
 */
class PoDistribution extends BaseModel
{
    protected $table = 'po_distributions';

    protected $primaryKey = 'distribution_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'po_id', 'country_code', 'country_name', 'assortment_code', 'colourway',
        'colour_id', 'ship_to_party_id', 'distribution_qty', 'port_of_loading',
        'transport_mode', 'cargo_closing_date', 'cancel_date', 'delivery_date', 'remarks',
    ];

    /**
     * A split reaches a company through the order it belongs to.
     */
    protected static function booted(): void
    {
        static::addGlobalScope('company', function (Builder $builder) {
            $companyId = ActingContext::companyId();

            if ($companyId === null) {
                if (ActingContext::isConsole()) {
                    return;
                }

                $builder->whereRaw('1 = 0');

                return;
            }

            $builder->whereIn(
                $builder->getModel()->qualifyColumn('po_id'),
                DB::table('purchase_orders')->select('po_id')->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'distribution_qty' => 'decimal:2',
            'cargo_closing_date' => 'date',
            'cancel_date' => 'date',
            'delivery_date' => 'date',
        ];
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function shipTo()
    {
        return $this->belongsTo(Party::class, 'ship_to_party_id', 'party_id');
    }

    public function packing()
    {
        return $this->hasMany(PoPacking::class, 'distribution_id', 'distribution_id');
    }
}
