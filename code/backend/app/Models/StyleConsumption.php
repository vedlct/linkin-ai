<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * How much of each material one garment of a style requires.
 *
 * Versioned, and exactly one version is current at any moment. That is not a
 * convention this class maintains — it is a uniqueness rule in the database,
 * where is_current is 1 on the live version and NULL on every superseded one.
 * Two current versions would silently produce two different material
 * requirements for the same order.
 *
 * Superseding therefore cannot be done with a plain update; it goes through
 * sp_supersede_consumption. See ConsumptionService.
 */
class StyleConsumption extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'style_consumptions';

    protected $primaryKey = 'consumption_id';

    protected $fillable = [
        'company_id', 'style_id', 'version_no', 'status', 'effective_from',
        'supersedes_id', 'revision_reason', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'effective_from' => 'date',
            'superseded_at' => 'datetime',
            'submitted_at' => 'datetime',
            'approved_at' => 'datetime',
        ];
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function items()
    {
        return $this->hasMany(StyleConsumptionItem::class, 'consumption_id', 'consumption_id');
    }

    public function scopeCurrent($query)
    {
        return $query->where('is_current', 1);
    }

    public function isCurrent(): bool
    {
        return (int) $this->is_current === 1;
    }
}
