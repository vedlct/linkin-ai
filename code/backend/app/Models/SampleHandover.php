<?php

namespace App\Models;

/**
 * One pass of a sample between hands.
 *
 * The cycle the client describes is a sequence of these: the merchandiser hands
 * the buyer's idea to the designer team, the designer team hands a sample back,
 * the merchandiser sends it to the buyer. Written down, the record answers the
 * question a status column never could — not "what state is this in" but "who
 * has had it, for how long, and who is holding it up".
 *
 * Append-only in practice. A pass that happened is a fact about the past.
 */
class SampleHandover extends BaseModel
{
    protected $table = 'sample_handovers';

    protected $primaryKey = 'handover_id';

    public $timestamps = false;

    protected $fillable = [
        'sample_round_id', 'handed_from', 'handed_to',
        'handed_by', 'received_by', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'handed_at' => 'datetime',
            'created_at' => 'datetime',
        ];
    }

    public function round()
    {
        return $this->belongsTo(SampleRound::class, 'sample_round_id', 'sample_round_id');
    }

    public function handedBy()
    {
        return $this->belongsTo(User::class, 'handed_by', 'user_id');
    }

    public function receivedBy()
    {
        return $this->belongsTo(User::class, 'received_by', 'user_id');
    }
}
