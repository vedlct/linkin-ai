<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * A buyer's own code for one line — EAN, SKU, prepack number.
 *
 * These are printed on the carton and scanned at the buyer's warehouse, so the
 * one thing that matters is that the code on the box is the code the buyer
 * sent. Rows rather than columns because different buyers send different sets,
 * and a column per buyer's vocabulary is a release per buyer.
 */
class LineCode extends BaseModel
{
    protected $table = 'line_codes';

    protected $primaryKey = 'code_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = ['po_item_id', 'code_type', 'code_value'];

    /**
     * A code reaches a company through the line, and the line through its order.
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

    public function item()
    {
        return $this->belongsTo(PurchaseOrderItem::class, 'po_item_id', 'po_item_id');
    }
}
