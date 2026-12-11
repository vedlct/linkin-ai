<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One lot of one material at one location.
 *
 * Every quantity on this row is derived from the ledger. qty_received,
 * qty_issued, qty_adjusted and qty_reserved are running totals written only by
 * the stock movement trigger; qty_on_hand and qty_available are generated from
 * those. Nothing here is fillable, and that is the point: the balance is what
 * the movements add up to, never a figure somebody typed.
 *
 * qty_available is what a requirement may be covered from — on hand minus what
 * other orders have already claimed.
 */
class StockItem extends BaseModel
{
    protected $table = 'stock_items';

    protected $primaryKey = 'stock_item_id';

    /** created_at only; the row is written once and then moved by the ledger. */
    public $timestamps = false;

    /**
     * A lot carries no company of its own — it reaches one through the location
     * it sits in. The scope is applied the same way BelongsToCompany applies
     * its own, and for the same reason: a boundary each query has to remember
     * is one that will eventually be forgotten. With no acting company this
     * returns nothing rather than everything.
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
                $builder->getModel()->qualifyColumn('location_id'),
                DB::table('stock_locations')
                    ->select('location_id')
                    ->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'qty_received' => 'decimal:3',
            'qty_issued' => 'decimal:3',
            'qty_adjusted' => 'decimal:3',
            'qty_reserved' => 'decimal:3',
            'qty_on_hand' => 'decimal:3',
            'qty_available' => 'decimal:3',
            'first_received_at' => 'datetime',
            'last_movement_at' => 'datetime',
            'created_at' => 'datetime',
        ];
    }

    /** Lots with something left to claim. */
    public function scopeAvailable($query)
    {
        return $query->where('qty_available', '>', 0);
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function location()
    {
        return $this->belongsTo(StockLocation::class, 'location_id', 'location_id');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function unitOfMeasure()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }
}
