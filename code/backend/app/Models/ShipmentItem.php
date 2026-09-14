<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * What is actually in the container.
 *
 * One row per order — or per order line — on a shipment, with the quantity
 * going out. total_qty on the shipment is the sum a trigger keeps from these,
 * so a shipment cannot claim to carry more than its own contents.
 *
 * These rows are also what the quality block reads. sp_release_shipment refuses
 * to release a shipment carrying an order with an outstanding failed
 * inspection, and it finds those orders by joining through here — so a shipment
 * with no items is a shipment that block cannot see, which is exactly why they
 * have to be recorded before it goes.
 */
class ShipmentItem extends BaseModel
{
    protected $table = 'shipment_items';

    protected $primaryKey = 'shipment_item_id';

    public $timestamps = false;

    protected $fillable = [
        'shipment_id', 'po_id', 'po_item_id', 'shipped_qty', 'carton_count', 'remarks',
    ];

    /**
     * An item reaches a company through the shipment it is on.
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
                $builder->getModel()->qualifyColumn('shipment_id'),
                DB::table('shipments')->select('shipment_id')->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return ['shipped_qty' => 'decimal:2'];
    }

    public function shipment()
    {
        return $this->belongsTo(Shipment::class, 'shipment_id', 'shipment_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function item()
    {
        return $this->belongsTo(PurchaseOrderItem::class, 'po_item_id', 'po_item_id');
    }
}
