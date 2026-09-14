<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One component of a line's price.
 *
 * Victoria's Secret states three on a line — the garment, the trim and the
 * freight allowance — and the total is their sum. A single unit_price column
 * would keep whichever of the three somebody chose and silently lose the rest,
 * which is how an invoice comes to disagree with the order it was raised from.
 *
 * is_total marks a row that is the sum rather than a component, because some
 * documents state it and it is worth keeping what the buyer said the total was
 * next to what the components add up to.
 */
class PoItemPrice extends BaseModel
{
    protected $table = 'po_item_prices';

    protected $primaryKey = 'price_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'po_item_id', 'price_type', 'amount', 'currency_code', 'is_total',
    ];

    /**
     * A price reaches a company through the line, and the line through its order.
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
                $builder->getModel()->qualifyColumn('po_item_id'),
                DB::table('po_items AS i')
                    ->join('purchase_orders AS o', 'o.po_id', '=', 'i.po_id')
                    ->select('i.po_item_id')
                    ->where('o.company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'amount' => 'decimal:4',
            'is_total' => 'boolean',
        ];
    }

    public function item()
    {
        return $this->belongsTo(PurchaseOrderItem::class, 'po_item_id', 'po_item_id');
    }
}
