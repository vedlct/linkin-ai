<?php

namespace App\Models;

/**
 * A dated exchange rate against USD.
 *
 * Rows are never edited. A new rate is a new row with its own effective_from,
 * which is what lets an approval made last March be recalculated today and
 * still come out at the figure that was approved. The rate an approval used is
 * frozen onto the approval as well, so even deleting this table would not move
 * a past decision.
 */
class FxRate extends BaseModel
{
    protected $table = 'fx_rates';

    protected $primaryKey = 'rate_id';

    /** created_at only; a rate is written once. */
    public $timestamps = false;

    protected $fillable = [
        'currency_code', 'rate_to_usd', 'effective_from',
        'effective_to', 'rate_source', 'entered_by',
    ];

    protected function casts(): array
    {
        return [
            'rate_to_usd' => 'decimal:8',
            'effective_from' => 'date',
            'effective_to' => 'date',
            'created_at' => 'datetime',
        ];
    }

    /** The rate in force for a currency on a given day. */
    public function scopeInForce($query, string $currency, ?string $on = null)
    {
        $on ??= now()->toDateString();

        return $query->where('currency_code', $currency)
            ->whereDate('effective_from', '<=', $on)
            ->where(fn ($q) => $q->whereNull('effective_to')->orWhereDate('effective_to', '>=', $on))
            ->orderByDesc('effective_from');
    }

    public function enteredBy()
    {
        return $this->belongsTo(User::class, 'entered_by', 'user_id');
    }
}
