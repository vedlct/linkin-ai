<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One of the several numbers a buyer calls an order by.
 *
 * Victoria's Secret sends three on one document — a CPO, a VPO and a customer
 * order number — and quotes a different one depending on who is writing. Rows
 * rather than columns, so a fourth costs nothing and so the search that matters
 * ("they emailed about 4471203, which order is that?") works against all of
 * them at once.
 *
 * is_primary marks the one to print. It is the buyer's choice, not ours.
 */
class PoExternalReference extends BaseModel
{
    protected $table = 'po_external_references';

    protected $primaryKey = 'ref_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'po_id', 'ref_type', 'ref_value', 'ref_label', 'is_primary',
    ];

    /**
     * A reference reaches a company through the order it names.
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
        return ['is_primary' => 'boolean'];
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }
}
