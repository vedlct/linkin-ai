<?php

namespace App\Models;

/**
 * What the buyer said about one aspect of a sample.
 *
 * The buyer judges three things — style, size and colour — and a round can pass
 * on two of them and fail on the third. Held as one row per aspect rather than
 * as a paragraph, so the next round knows what is still open, and so a season's
 * worth of samples can be asked what keeps going wrong.
 *
 * Anything the three do not cover goes under Other rather than being dropped.
 */
class SampleFeedback extends BaseModel
{
    public const ASPECTS = ['Style', 'Size', 'Colour', 'Other'];

    public const VERDICTS = ['Accepted', 'Change Requested', 'Rejected'];

    protected $table = 'sample_feedback';

    protected $primaryKey = 'feedback_id';

    public $timestamps = false;

    protected $fillable = [
        'sample_round_id', 'aspect', 'verdict', 'comment', 'received_on', 'recorded_by',
    ];

    protected function casts(): array
    {
        return [
            'received_on' => 'date',
            'recorded_at' => 'datetime',
        ];
    }

    public function round()
    {
        return $this->belongsTo(SampleRound::class, 'sample_round_id', 'sample_round_id');
    }

    public function recordedBy()
    {
        return $this->belongsTo(User::class, 'recorded_by', 'user_id');
    }

    public function isOpen(): bool
    {
        return $this->verdict !== 'Accepted';
    }
}
