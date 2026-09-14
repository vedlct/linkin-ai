<?php

namespace App\Models;

/**
 * One amendment to a credit, numbered as the bank numbers them.
 *
 * Q24 — amendments are kept in full and never overwritten; the database refuses
 * to delete one. The row carries the value before and the value after, so the
 * credit's history reads the way the bank sees it rather than as a series of
 * silent edits.
 *
 * An accepted amendment moves the credit itself through a trigger. Applying it
 * here as well would move it twice.
 */
class LcAmendment extends BaseModel
{
    protected $table = 'lc_amendments';

    protected $primaryKey = 'amendment_id';

    public $timestamps = false;

    protected $fillable = [
        'lc_id', 'amendment_no', 'amendment_date', 'amendment_type',
        'previous_amount', 'new_amount', 'previous_expiry', 'new_expiry',
        'previous_shipment_date', 'new_shipment_date',
        'reason', 'bank_charge', 'status', 'requested_by',
    ];

    protected function casts(): array
    {
        return [
            'amendment_date' => 'date',
            'previous_amount' => 'decimal:2',
            'new_amount' => 'decimal:2',
            'previous_expiry' => 'date',
            'new_expiry' => 'date',
            'previous_shipment_date' => 'date',
            'new_shipment_date' => 'date',
            'bank_charge' => 'decimal:2',
            'created_at' => 'datetime',
        ];
    }

    public function letterOfCredit()
    {
        return $this->belongsTo(LetterOfCredit::class, 'lc_id', 'lc_id');
    }

    public function requestedBy()
    {
        return $this->belongsTo(User::class, 'requested_by', 'user_id');
    }
}
