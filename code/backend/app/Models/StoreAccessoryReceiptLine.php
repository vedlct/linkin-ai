<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One item on one accessories delivery.
 *
 * received_qty is what the challan says arrived. accepted_qty and rejected_qty
 * are settled by inspection and are not the same thing — a line can be received
 * in full and accepted in part, and the store dashboard counts the accepted
 * figure because that is what can be issued.
 *
 * accepted_qty is watched by trg_sarl_ai and trg_sarl_au, which keep the store
 * dashboard's per-order snapshot in step. Writing it directly here would be
 * correct as far as the trigger is concerned, but not as far as the ledger is:
 * the accepted quantity has to be posted as a stock movement in the same
 * breath, which is what StoreService does.
 */
class StoreAccessoryReceiptLine extends BaseModel
{
    protected $table = 'store_accessory_receipt_lines';

    protected $primaryKey = 'line_id';

    public $timestamps = false;

    protected $fillable = [
        'receipt_id', 'material_id', 'uom_id', 'received_qty', 'remarks',
    ];

    /**
     * A line reaches a company through the receipt it belongs to.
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
                $builder->getModel()->qualifyColumn('receipt_id'),
                DB::table('store_accessory_receipts')
                    ->select('receipt_id')
                    ->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'received_qty' => 'decimal:3',
            'accepted_qty' => 'decimal:3',
            'rejected_qty' => 'decimal:3',
        ];
    }

    /** What has been neither accepted nor rejected out of what arrived. */
    public function undecidedQty(): float
    {
        return round(
            (float) $this->received_qty - (float) $this->accepted_qty - (float) $this->rejected_qty,
            3
        );
    }

    public function receipt()
    {
        return $this->belongsTo(StoreAccessoryReceipt::class, 'receipt_id', 'receipt_id');
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function uom()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }

    public function inspections()
    {
        return $this->hasMany(StoreInspection::class, 'line_id', 'line_id');
    }
}
