<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * How the goods are boxed, as the buyer specified it.
 *
 * Kariban and Bestseller both send box-level detail: so many pieces of this
 * colour and size per carton, so many cartons, with weights and dimensions.
 * Shipment verification is done against these rows — a container that should
 * hold 214 cartons and holds 213 is caught here rather than at the port.
 *
 * A prepack is a box holding several sizes to a fixed ratio, which is why
 * pack_type exists: "solid" and "prepack" are counted differently by everyone
 * downstream, and a prepack counted as solid is a short shipment.
 */
class PoPacking extends BaseModel
{
    protected $table = 'po_packing';

    protected $primaryKey = 'packing_id';

    /** created_at only. */
    public $timestamps = false;

    /**
     * total_qty is absent deliberately: the database generates it from the
     * pieces per box and the number of boxes. A packing row that states a total
     * its own two figures do not support is the reason a container comes up
     * short, so it is not something a caller may send.
     */
    protected $fillable = [
        'po_id', 'distribution_id', 'po_item_id', 'box_no', 'carton_no',
        'pack_type', 'colour_id', 'size_id', 'ean_code', 'qty_per_box',
        'box_count', 'packs_per_bundle', 'net_weight_kg',
        'gross_weight_kg', 'carton_dimensions',
    ];

    /**
     * A packing row reaches a company through the order it belongs to.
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
            'qty_per_box' => 'decimal:2',
            'total_qty' => 'decimal:2',
            'net_weight_kg' => 'decimal:3',
            'gross_weight_kg' => 'decimal:3',
        ];
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function distribution()
    {
        return $this->belongsTo(PoDistribution::class, 'distribution_id', 'distribution_id');
    }

    public function item()
    {
        return $this->belongsTo(PurchaseOrderItem::class, 'po_item_id', 'po_item_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function size()
    {
        return $this->belongsTo(Size::class, 'size_id', 'size_id');
    }
}
