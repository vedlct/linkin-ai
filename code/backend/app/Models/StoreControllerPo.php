<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * The store's snapshot of one order.
 *
 * A deliberate denormalisation, and the migration says so: one row per order
 * holding what the Store Control screen shows, kept in step by trigger. Without
 * it the dashboard would aggregate the whole receipt and issue history every
 * time somebody opened it.
 *
 * received_qty and issued_qty are the triggers'; stock_balance is generated
 * from the two. Nothing here is fillable except the store's own annotations —
 * the expected arrival, the inspection standing and a note — because the
 * quantities belong to the receipts and issues that produced them.
 */
class StoreControllerPo extends BaseModel
{
    protected $table = 'store_controller_po';

    protected $primaryKey = 'po_id';

    /** The order's own id, not a key of this table's making. */
    public $incrementing = false;

    /** updated_at only, and the trigger maintains it. */
    public $timestamps = false;

    protected $fillable = [
        'supplier_id', 'eta', 'inspection_status', 'inspection_date', 'remarks',
    ];

    /**
     * The snapshot carries no company of its own — it reaches one through the
     * order it summarises.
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
            'eta' => 'date',
            'inspection_date' => 'date',
            'received_qty' => 'decimal:3',
            'issued_qty' => 'decimal:3',
            'stock_balance' => 'decimal:3',
            'updated_at' => 'datetime',
        ];
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }
}
