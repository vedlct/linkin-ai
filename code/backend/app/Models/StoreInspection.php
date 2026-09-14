<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One verdict on one accessories line.
 *
 * The same shape as a yarn batch inspection and for the same reason: a line can
 * be looked at twice. The supplier replaces the buttons that were the wrong
 * shade, they are checked again, and attempt_no keeps the two verdicts in order
 * rather than the second quietly replacing the first.
 *
 * Written by StoreService alongside the stock movement it causes. Nothing here
 * is fillable — an inspection that accepted stock but moved none would leave a
 * dashboard saying goods are on the shelf that the ledger has never seen.
 */
class StoreInspection extends BaseModel
{
    protected $table = 'store_inspections';

    protected $primaryKey = 'inspection_id';

    /** created_at only; inspected_at is the time that matters. */
    public $timestamps = false;

    /**
     * An inspection reaches a company through the receipt it was made on.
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
            'accepted_qty' => 'decimal:3',
            'rejected_qty' => 'decimal:3',
            'inspected_at' => 'datetime',
        ];
    }

    public function receipt()
    {
        return $this->belongsTo(StoreAccessoryReceipt::class, 'receipt_id', 'receipt_id');
    }

    public function line()
    {
        return $this->belongsTo(StoreAccessoryReceiptLine::class, 'line_id', 'line_id');
    }

    public function inspectedBy()
    {
        return $this->belongsTo(User::class, 'inspected_by', 'user_id');
    }
}
