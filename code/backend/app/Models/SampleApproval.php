<?php

namespace App\Models;

/**
 * The buyer's verdict on one round.
 *
 * Append-only in practice: a changed mind is a new round, not an edited
 * decision, so the history of what the buyer actually said survives.
 * A rejection or a revision request must state why; an approval need not.
 */
class SampleApproval extends BaseModel
{
    protected $table = 'sample_approvals';

    protected $primaryKey = 'approval_id';

    public $timestamps = false;

    protected $fillable = [
        'sample_round_id', 'decision', 'decision_date',
        'buyer_reference', 'remarks', 'next_round_id', 'recorded_by',
    ];

    protected function casts(): array
    {
        return ['decision_date' => 'date', 'recorded_at' => 'datetime'];
    }

    public function round()
    {
        return $this->belongsTo(SampleRound::class, 'sample_round_id', 'sample_round_id');
    }
}
