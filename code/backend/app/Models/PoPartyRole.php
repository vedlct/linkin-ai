<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Which organisation plays which part on one order.
 *
 * The link rather than a column on the order, because one party can play two
 * roles — the customer is often also the bill-to — and because the same role
 * can be filled differently on different lines. Victoria's Secret ships per
 * line, so po_item_id is set on those rows and left null on the header ones.
 *
 * A row with a distribution_id is narrower still: that country's split goes to
 * that address, whatever the rest of the order says.
 */
class PoPartyRole extends BaseModel
{
    protected $table = 'po_party_roles';

    protected $primaryKey = 'role_link_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'po_id', 'party_id', 'role_type', 'po_item_id', 'distribution_id',
    ];

    /**
     * A role reaches a company through the order it is on.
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

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function party()
    {
        return $this->belongsTo(Party::class, 'party_id', 'party_id');
    }

    public function item()
    {
        return $this->belongsTo(PurchaseOrderItem::class, 'po_item_id', 'po_item_id');
    }

    public function distribution()
    {
        return $this->belongsTo(PoDistribution::class, 'distribution_id', 'distribution_id');
    }
}
