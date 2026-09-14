<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One quality verdict on one lot.
 *
 * Kept apart from the batch so a lot can be inspected twice. A supplier
 * replaces the rejected part, it is looked at again, and the second verdict
 * does not erase the first — attempt_no keeps them in order, and the supplier
 * performance view counts rejections from these rows rather than from whatever
 * the batch happens to say today.
 *
 * Written by sp_receive_yarn_batch, which posts the accepted quantity to the
 * ledger in the same transaction. Nothing here is fillable: an inspection that
 * did not move stock is an inspection that did not happen.
 */
class YarnBatchInspection extends BaseModel
{
    protected $table = 'yarn_batch_inspections';

    protected $primaryKey = 'inspection_id';

    /** inspected_at is the timestamp that matters; there are no others. */
    public $timestamps = false;

    /**
     * A verdict reaches a company through the batch it was made on.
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
                $builder->getModel()->qualifyColumn('batch_id'),
                DB::table('yarn_delivery_batches AS b')
                    ->join('yarn_supplier_orders AS o', 'o.order_id', '=', 'b.supplier_order_id')
                    ->select('b.batch_id')
                    ->where('o.company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'accepted_qty' => 'decimal:3',
            'rejected_qty' => 'decimal:3',
            'inspected_at' => 'datetime',
        ];
    }

    public function batch()
    {
        return $this->belongsTo(YarnDeliveryBatch::class, 'batch_id', 'batch_id');
    }

    public function testReports()
    {
        return $this->hasMany(YarnTestReport::class, 'inspection_id', 'inspection_id');
    }

    public function inspectedBy()
    {
        return $this->belongsTo(User::class, 'inspected_by', 'user_id');
    }
}
