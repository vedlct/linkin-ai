<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Garments handed from one floor to the next.
 *
 * Both sides are recorded, and that is the whole point: knitting says it sent
 * 4,000 and linking says it received 3,940, and the sixty pieces are now a
 * question somebody has to answer rather than a number that quietly went
 * missing between two floors. Work in progress can be located instead of
 * inferred.
 *
 * discrepancy_qty is generated from the two counts, so it cannot be typed away.
 * Until the receiving floor has counted, received_qty is null and the
 * discrepancy reads as zero — nothing is wrong yet, because nobody has looked.
 *
 * from_stage_id is null where goods enter the first floor: there is no floor
 * upstream of knitting, and a self-transfer is refused by the table.
 */
class ProductionTransfer extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'production_transfers';

    protected $primaryKey = 'transfer_id';

    /** created_at only; the dates that matter are on the row. */
    public $timestamps = false;

    /**
     * discrepancy_qty is absent deliberately: the database generates it from
     * the two counts. Offering it here would let a floor declare that nothing
     * is missing.
     */
    protected $fillable = [
        'transfer_no', 'po_id', 'from_stage_id', 'to_stage_id', 'transfer_date',
        'transferred_qty', 'received_qty', 'status',
        'transferred_by', 'received_by', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'transfer_date' => 'date',
            'transferred_qty' => 'decimal:2',
            'received_qty' => 'decimal:2',
            'discrepancy_qty' => 'decimal:2',
        ];
    }

    /** Handed over but not yet counted by the floor it went to. */
    public function scopeAwaitingReceipt($query)
    {
        return $query->where('status', 'Sent');
    }

    public function scopeDisputed($query)
    {
        return $query->where('status', 'Disputed');
    }

    /**
     * How this hand-over reads.
     *
     * A dispute outranks everything: a transfer counted short is the one thing
     * on a floor's screen that needs a person rather than a process.
     */
    public function state(): string
    {
        return match (true) {
            $this->status === 'Disputed' => 'Disputed',
            $this->received_qty === null => 'Awaiting count',
            abs((float) $this->discrepancy_qty) > 0.001 => 'Short',
            default => 'Received',
        };
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function fromStage()
    {
        return $this->belongsTo(ProductionStage::class, 'from_stage_id', 'prod_stage_id');
    }

    public function toStage()
    {
        return $this->belongsTo(ProductionStage::class, 'to_stage_id', 'prod_stage_id');
    }

    public function transferredBy()
    {
        return $this->belongsTo(User::class, 'transferred_by', 'user_id');
    }

    public function receivedBy()
    {
        return $this->belongsTo(User::class, 'received_by', 'user_id');
    }
}
