<?php

namespace App\Models;

/**
 * One move in a sample round's life, dated.
 *
 * Append-only, and the database enforces it: a trail that can be edited is a
 * document. Written by a trigger rather than by this application, so an import
 * or a correction run by hand leaves the same record a screen does.
 *
 * duration_seconds is the time spent in the status this row left. It is what
 * turns a list of dates into an answer — "eleven days with the buyer" is a
 * sentence somebody can act on.
 */
class SampleStatusHistory extends BaseModel
{
    protected $table = 'sample_status_history';

    protected $primaryKey = 'history_id';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['changed_at' => 'datetime'];
    }

    public function round()
    {
        return $this->belongsTo(SampleRound::class, 'sample_round_id', 'sample_round_id');
    }

    public function changedBy()
    {
        return $this->belongsTo(User::class, 'changed_by', 'user_id');
    }

    /** Days spent in the status this row left, to one decimal. */
    public function daysInPrevious(): ?float
    {
        return $this->duration_seconds === null
            ? null
            : round($this->duration_seconds / 86400, 1);
    }

    /**
     * Did anything change but the hands it is in?
     *
     * A sample goes to the designer and comes back without its status moving at
     * all, and those rows read as custody rather than as status.
     */
    public function isCustodyOnly(): bool
    {
        return $this->from_status === $this->to_status;
    }
}
