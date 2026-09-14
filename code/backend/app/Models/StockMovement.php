<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One entry in the stock ledger.
 *
 * Every balance in the system is the sum of these. qty_received, qty_issued and
 * qty_adjusted on a lot are running totals a trigger keeps from this table, and
 * qty_on_hand is generated from those — so the ledger is not a report of the
 * stock, it is the stock.
 *
 * Nothing here is fillable and there is no write path in the application. Rows
 * are inserted by sp_post_stock_movement, which is called by the procedures
 * that receive and issue, so a movement always has the document that caused it
 * recorded beside it in source_table and source_id.
 *
 * reverses_movement_id is how a mistake is undone: the original entry stays and
 * a reversing one is written against it. A ledger that can be edited is not a
 * ledger.
 */
class StockMovement extends BaseModel
{
    protected $table = 'stock_movements';

    protected $primaryKey = 'movement_id';

    /** moved_at is the time that matters; there are no timestamps. */
    public $timestamps = false;

    /** Movements that add to a lot, as opposed to taking from it. */
    public const INWARD = ['receipt', 'transfer_in'];

    public const OUTWARD = ['issue', 'transfer_out'];

    /**
     * A movement reaches a company through the lot, and the lot through the
     * location it sits in — the same path StockItem takes, for the same reason.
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
                $builder->getModel()->qualifyColumn('stock_item_id'),
                DB::table('stock_items AS si')
                    ->join('stock_locations AS l', 'l.location_id', '=', 'si.location_id')
                    ->select('si.stock_item_id')
                    ->where('l.company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'quantity' => 'decimal:3',
            'moved_at' => 'datetime',
        ];
    }

    /**
     * Which way this entry moved the balance.
     *
     * An adjustment can go either way and carries its sign in the quantity,
     * which is why it is read rather than assumed.
     */
    public function direction(): string
    {
        return match (true) {
            in_array($this->movement_type, self::INWARD, true) => 'in',
            in_array($this->movement_type, self::OUTWARD, true) => 'out',
            $this->movement_type === 'adjustment' => (float) $this->quantity < 0 ? 'out' : 'in',
            // A reservation or a release moves no stock at all — it changes
            // what is available to somebody else.
            default => 'held',
        };
    }

    /** What this entry does to the quantity on hand. */
    public function signedQty(): float
    {
        return match ($this->direction()) {
            'in' => abs((float) $this->quantity),
            'out' => -abs((float) $this->quantity),
            default => 0.0,
        };
    }

    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function movedBy()
    {
        return $this->belongsTo(User::class, 'moved_by', 'user_id');
    }

    /** The entry this one undoes, where it undoes one. */
    public function reverses()
    {
        return $this->belongsTo(self::class, 'reverses_movement_id', 'movement_id');
    }
}
