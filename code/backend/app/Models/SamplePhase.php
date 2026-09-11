<?php

namespace App\Models;

/**
 * One of the conversations sampling runs through.
 *
 * Sampling is not a single exchange. Development settles the design with the
 * designer team; the SMS product is then made from that settled design and put
 * to the buyer again, with no designer involved; pre-production, production and
 * shipment samples follow, and none of it stops until the goods leave.
 *
 * Each phase starts its own round 1, because "round 9" on a PP sample whose
 * conversation had barely begun tells the reader nothing.
 *
 * made_by is what decides whether the designer team is in the loop at all — the
 * one structural difference between development and everything after it.
 */
class SamplePhase extends BaseModel
{
    public const DESIGNER = 'Designer';

    public const SAMPLE_SECTION = 'Sample Section';

    protected $table = 'sample_phases';

    protected $primaryKey = 'phase_id';

    public $timestamps = false;

    protected $fillable = [
        'phase_code', 'phase_name', 'sequence_order', 'made_by', 'description', 'is_active',
    ];

    protected function casts(): array
    {
        return ['is_active' => 'boolean'];
    }

    public function types()
    {
        return $this->hasMany(SampleType::class, 'phase_id', 'phase_id');
    }

    /** Who the merchandiser hands the work to in this phase. */
    public function maker(): string
    {
        return $this->made_by;
    }

    public function involvesDesigner(): bool
    {
        return $this->made_by === self::DESIGNER;
    }

    /**
     * The ladder, in order, read once per request.
     *
     * There are five of these and they change about as often as the factory
     * reorganises. Every row of the status board asks what comes next, so
     * reading them from the database each time would put a query per row behind
     * a screen that exists to be fast.
     *
     * @var \Illuminate\Support\Collection<int, self>|null
     */
    private static $ladder = null;

    /** @return \Illuminate\Support\Collection<int, self> */
    public static function ladder()
    {
        return static::$ladder ??= static::query()
            ->where('is_active', 1)
            ->orderBy('sequence_order')
            ->get();
    }

    /** Forget the cached ladder — for tests, which reinstall the phases. */
    public static function forgetLadder(): void
    {
        static::$ladder = null;
    }

    /** The phase that follows this one, if sampling goes further. */
    public function next(): ?self
    {
        return static::ladder()
            ->first(fn (self $phase) => $phase->sequence_order > $this->sequence_order);
    }

    public static function first_(): ?self
    {
        return static::ladder()->first();
    }
}
