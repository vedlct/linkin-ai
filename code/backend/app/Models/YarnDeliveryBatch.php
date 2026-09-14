<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One lot that physically arrived against a supplier order.
 *
 * A batch is the unit quality works in and the unit stock is held in: a lot
 * number follows the yarn from the supplier's challan to the knitting floor,
 * and a shade complaint three months later is traced by it. That is why an
 * order is not received as a single quantity.
 *
 * accepted_qty and rejected_qty are written by sp_receive_yarn_batch, which
 * also posts the accepted quantity to the stock ledger and records the
 * inspection attempt. Setting them here directly would put stock on the shelf
 * that the ledger never saw.
 */
class YarnDeliveryBatch extends BaseModel
{
    protected $table = 'yarn_delivery_batches';

    protected $primaryKey = 'batch_id';

    /** created_at only; what happens to a batch afterwards is an inspection. */
    public $timestamps = false;

    protected $fillable = [
        'supplier_order_id', 'po_id', 'batch_number', 'challan_no',
        'quantity', 'uom_id', 'delivery_date', 'remarks', 'created_by',
    ];

    /**
     * A batch reaches a company through the supplier order it arrived against.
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
                $builder->getModel()->qualifyColumn('supplier_order_id'),
                DB::table('yarn_supplier_orders')
                    ->select('order_id')
                    ->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'quantity' => 'decimal:3',
            'accepted_qty' => 'decimal:3',
            'rejected_qty' => 'decimal:3',
            'delivery_date' => 'date',
        ];
    }

    public function scopeAwaitingInspection($query)
    {
        return $query->whereIn('inspection_status', ['Pending', 'Received']);
    }

    /** What has not yet been accepted or rejected out of what arrived. */
    public function undecidedQty(): float
    {
        return round(
            (float) $this->quantity - (float) $this->accepted_qty - (float) $this->rejected_qty,
            3
        );
    }

    public function supplierOrder()
    {
        return $this->belongsTo(YarnSupplierOrder::class, 'supplier_order_id', 'order_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }

    public function uom()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function inspections()
    {
        return $this->hasMany(YarnBatchInspection::class, 'batch_id', 'batch_id');
    }

    public function testReports()
    {
        return $this->hasMany(YarnTestReport::class, 'batch_id', 'batch_id');
    }

    public function swatchCards()
    {
        return $this->hasMany(SwatchCard::class, 'batch_id', 'batch_id');
    }

    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }
}
