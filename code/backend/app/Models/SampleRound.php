<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * One submission of a sample to a buyer.
 *
 * Rounds are unlimited: the system warns once a style passes the usual range
 * rather than refusing a further round, because a buyer who wants a seventh
 * sample will get one whether or not the software allows it.
 *
 * A sample is a complete garment, not a swatch, so a round carries its own
 * quantity, colour and size — which is how a size-set round is told apart from
 * a single fit sample.
 *
 * The second half of the columns here is the sample status board: who is
 * chasing it, whether yarn and trims are in the building, when it had to leave
 * the factory and when it actually did. That is what the client's weekly
 * "SAMPLE STATUS OF ALL BUYER.BRAND" workbook reports, and it is operational
 * rather than contractual — a merchandiser edits it daily.
 */
class SampleRound extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'sample_rounds';

    protected $primaryKey = 'sample_round_id';

    protected $fillable = [
        'company_id', 'buyer_id', 'style_id', 'phase_id', 'development_round_id',
        'custody', 'custody_since', 'season_id', 'round_number',
        'sample_name', 'sample_po_id', 'sample_qty', 'gauge_id',
        'required_by_date', 'submitted_date', 'status', 'remarks',
        // the status board
        'brand', 'brand_id', 'sample_type_id', 'merchandiser_id', 'merchandiser_2_id',
        'merchandiser_name', 'designer_id', 'designer_2_id', 'designer_name',
        'yarn_position', 'yarn_in_house', 'trims_position',
        'trims_in_house', 'tp_sending_date', 'received_date', 'priority',
        'priority_note', 'merchandiser_comment',
    ];

    /**
     * The columns a merchandiser may revise on a round that is already open.
     *
     * Everything here is a position report, not a decision: where the yarn is
     * today, what the buyer said on the phone, when the sample actually landed.
     * The round's number, its style and its buyer are not on the list — those
     * are what the round *is*, and changing one would silently rewrite history
     * rather than update it.
     */
    public const EDITABLE_ON_THE_BOARD = [
        'brand', 'brand_id', 'sample_type_id', 'sample_name', 'sample_qty',
        'merchandiser_id', 'merchandiser_2_id', 'merchandiser_name',
        'designer_id', 'designer_2_id', 'designer_name',
        'yarn_position', 'yarn_in_house', 'trims_position', 'trims_in_house',
        'required_by_date', 'tp_sending_date', 'received_date',
        'priority', 'priority_note', 'merchandiser_comment', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'sample_qty' => 'decimal:2',
            'requested_at' => 'datetime',
            'required_by_date' => 'date',
            'submitted_date' => 'date',
            'tp_sending_date' => 'date',
            'received_date' => 'date',
            'custody_since' => 'datetime',
            'is_final' => 'boolean',
            'yarn_in_house' => 'boolean',
            'trims_in_house' => 'boolean',
        ];
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function phase()
    {
        return $this->belongsTo(SamplePhase::class, 'phase_id', 'phase_id');
    }

    /** The approved development design this sample was made from, if any. */
    public function developmentRound()
    {
        return $this->belongsTo(self::class, 'development_round_id', 'sample_round_id');
    }

    /**
     * Every status and custody move this round made, in order.
     *
     * Written by a trigger, so it is complete whatever wrote the change.
     */
    public function statusTrail()
    {
        return $this->hasMany(SampleStatusHistory::class, 'sample_round_id', 'sample_round_id')
            ->orderBy('changed_at')
            ->orderBy('history_id');
    }

    public function handovers()
    {
        return $this->hasMany(SampleHandover::class, 'sample_round_id', 'sample_round_id')
            ->orderBy('handed_at');
    }

    public function feedback()
    {
        return $this->hasMany(SampleFeedback::class, 'sample_round_id', 'sample_round_id');
    }

    public function sampleType()
    {
        return $this->belongsTo(SampleType::class, 'sample_type_id', 'sample_type_id');
    }

    public function merchandiser()
    {
        return $this->belongsTo(User::class, 'merchandiser_id', 'user_id');
    }

    /** The other half of a pair — the sheets are as often owned by two people. */
    public function merchandiser2()
    {
        return $this->belongsTo(User::class, 'merchandiser_2_id', 'user_id');
    }

    public function designer()
    {
        return $this->belongsTo(User::class, 'designer_id', 'user_id');
    }

    /** The other half of a designer pair — "SHOHAG/NOBIN". */
    public function designer2()
    {
        return $this->belongsTo(User::class, 'designer_2_id', 'user_id');
    }

    public function brandRecord()
    {
        return $this->belongsTo(BuyerBrand::class, 'brand_id', 'brand_id');
    }

    public function attachments()
    {
        return $this->hasMany(SampleAttachment::class, 'sample_round_id', 'sample_round_id')
            ->orderByDesc('uploaded_at');
    }

    public function items()
    {
        return $this->hasMany(SampleRoundItem::class, 'sample_round_id', 'sample_round_id');
    }

    public function approval()
    {
        return $this->hasOne(SampleApproval::class, 'sample_round_id', 'sample_round_id');
    }

    public function previousRound()
    {
        return $this->belongsTo(self::class, 'previous_round_id', 'sample_round_id');
    }

    public function isDecided(): bool
    {
        return in_array($this->status, ['Approved', 'Rejected', 'Revision Requested'], true);
    }

    /**
     * How long the sample has sat where it is.
     *
     * The number the cycle is actually chased on: a round three weeks old is
     * ordinary, three weeks in the same hands is not.
     */
    public function daysInCustody(): ?int
    {
        return $this->custody_since?->diffInDays(now());
    }

    /**
     * Which aspects the buyer has not yet accepted.
     *
     * @return array<int, string>
     */
    public function openAspects(): array
    {
        return $this->feedback
            ->filter(fn (SampleFeedback $f) => $f->isOpen())
            ->pluck('aspect')
            ->values()
            ->all();
    }

    /**
     * Who is chasing this sample, as the sheet would write it.
     *
     * A chosen user first, a pair joined the way the workbook joins them, and
     * the typed name only when nobody was chosen — an imported sheet naming
     * someone who has no login still has an owner, and losing it would leave
     * the row belonging to nobody.
     */
    public function merchandiserLabel(): ?string
    {
        $names = array_filter([
            $this->merchandiser?->full_name,
            $this->merchandiser2?->full_name,
        ]);

        return $names !== [] ? implode(' / ', $names) : ($this->merchandiser_name ?: null);
    }

    /** Same rule for the knit designer, pairs included. */
    public function designerLabel(): ?string
    {
        $names = array_filter([
            $this->designer?->full_name,
            $this->designer2?->full_name,
        ]);

        return $names !== [] ? implode(' / ', $names) : ($this->designer_name ?: null);
    }

    /**
     * The brand this sample sits under.
     *
     * The chosen brand first, the typed word only where nothing was chosen —
     * which is what a row imported from a spreadsheet naming a brand the list
     * does not have yet still has.
     */
    public function brandLabel(): ?string
    {
        return $this->brandRecord?->brand_name ?: ($this->brand ?: null);
    }

    /**
     * How many rounds this style has run to for this buyer.
     *
     * A sample on its fourth attempt is not going well, and that is the one
     * thing a spreadsheet row cannot tell you — it does not know about its
     * siblings. Read from the list query where it was counted in one pass,
     * counted here when a single round is being looked at on its own.
     */
    public function totalRounds(): int
    {
        $counted = $this->getAttribute('total_rounds');

        if ($counted !== null) {
            return (int) $counted;
        }

        return static::query()
            ->where('buyer_id', $this->buyer_id)
            ->where('style_id', $this->style_id)
            ->count();
    }

    /**
     * Count the rounds each row's style has run to, in one query rather than
     * one per row.
     */
    public function scopeWithRoundTotals($query)
    {
        return $query
            ->select('sample_rounds.*')
            ->selectRaw(
                '(SELECT COUNT(*) FROM sample_rounds r2'
                .' WHERE r2.company_id = sample_rounds.company_id'
                .'   AND r2.buyer_id   = sample_rounds.buyer_id'
                .'   AND r2.style_id   = sample_rounds.style_id) AS total_rounds'
            );
    }

    /**
     * The sheet this round prints on.
     *
     * The workbook is cut by brand where a buyer runs several — VEROMODA and
     * REBEL are one buyer, two sheets — and by buyer where it does not.
     */
    public function reportGroup(): string
    {
        return $this->brandLabel() ?: ($this->buyer?->buyer_name ?? 'Unassigned');
    }

    /**
     * Days between the date the sample had to leave and the date it did.
     *
     * Negative is early, null means one of the two dates is not known yet. The
     * workbook prints both dates and leaves the reader to subtract; this is
     * that subtraction.
     */
    public function delayDays(): ?int
    {
        if ($this->received_date === null || $this->required_by_date === null) {
            return null;
        }

        return (int) $this->required_by_date->diffInDays($this->received_date, false);
    }

    /**
     * Still owed, and the date has gone.
     *
     * An approved or cancelled round is never overdue however old it is — the
     * question the board asks is what is still being waited on.
     */
    public function isOverdue(): bool
    {
        if ($this->received_date !== null || $this->required_by_date === null) {
            return false;
        }

        if (in_array($this->status, ['Approved', 'Cancelled'], true)) {
            return false;
        }

        return $this->required_by_date->isPast();
    }
}
