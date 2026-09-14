<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One supplier's offer against one check request.
 *
 * The sourcing step the client asked for between "we are short" and "order it":
 * several suppliers answer, one is selected, and the losing offers stay on the
 * record. Deleting them would leave nothing to show why the chosen price was
 * the chosen price.
 *
 * quoted_value is generated from quantity and unit price, so a quotation cannot
 * state a total that its own arithmetic does not support.
 */
class SupplierQuotation extends BaseModel
{
    protected $table = 'supplier_quotations';

    protected $primaryKey = 'quotation_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'request_id', 'po_id', 'supplier_id', 'item_category', 'item_description',
        'quoted_qty', 'unit_price', 'currency_code', 'lead_time_days',
        'valid_until', 'status', 'decided_by', 'decided_at', 'remarks',
    ];

    /**
     * A quotation carries no company of its own — it reaches one through the
     * request it answers. Scoped the same way StockItem is, and for the same
     * reason: with no acting company this returns nothing, not everything.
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
                $builder->getModel()->qualifyColumn('request_id'),
                DB::table('yarn_check_requests')
                    ->select('request_id')
                    ->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'quoted_qty' => 'decimal:3',
            'unit_price' => 'decimal:4',
            'quoted_value' => 'decimal:2',
            'valid_until' => 'date',
            'decided_at' => 'datetime',
        ];
    }

    public function request()
    {
        return $this->belongsTo(YarnCheckRequest::class, 'request_id', 'request_id');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function decidedBy()
    {
        return $this->belongsTo(User::class, 'decided_by', 'user_id');
    }
}
