<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A spending ceiling, in USD, for one company, buyer, style and stage.
 *
 * The grain is the client's answer to Q8: sample money and bulk money are
 * tracked apart, and two buyers ordering the same style hold separate ceilings.
 * The unique key on the table is what stops a second ceiling appearing for a
 * scope that already has one.
 *
 * Three of the figures here are not typed by anybody. committed_amount follows
 * from approvals, spent_amount from payments, and remaining_amount is generated
 * from both — so the balance a PI is checked against cannot be edited into
 * agreement with a decision somebody wants to make. allocated_amount is the one
 * a person sets, and it may only be moved through sp_revise_budget, because a
 * trigger refuses any other update to it.
 */
class Budget extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'budgets';

    protected $primaryKey = 'budget_id';

    protected $fillable = [
        'budget_no', 'buyer_id', 'style_id', 'season_id', 'budget_type',
        // Set when the ceiling is first allocated. Changing it afterwards goes
        // through BudgetService::revise(), never through a save() here.
        'allocated_amount',
        'currency_code', 'status', 'valid_from', 'valid_to', 'remarks',
        'allocated_by', 'allocated_at',
    ];

    protected function casts(): array
    {
        return [
            'allocated_amount' => 'decimal:2',
            'committed_amount' => 'decimal:2',
            'spent_amount' => 'decimal:2',
            'remaining_amount' => 'decimal:2',
            'utilisation_pct' => 'decimal:2',
            'valid_from' => 'date',
            'valid_to' => 'date',
            'allocated_at' => 'datetime',
        ];
    }

    public function scopeActive($query)
    {
        return $query->whereIn('status', ['Active', 'Exhausted']);
    }

    /**
     * The bands the module colours a ceiling by, as a query.
     *
     * Kept beside health() rather than written out in the controller, because a
     * list filtered by "Critical" and a row labelled "Critical" disagreeing is
     * the kind of fault nobody reports and everybody stops trusting the screen
     * over. Both read the same thresholds from here.
     */
    public function scopeHealth($query, string $band)
    {
        return match ($band) {
            'Not Set' => $query->where('allocated_amount', '<=', 0),
            'Exhausted' => $query->where('allocated_amount', '>', 0)->where('remaining_amount', '<=', 0),
            'Critical' => $query->where('allocated_amount', '>', 0)
                ->where('remaining_amount', '>', 0)
                ->where('utilisation_pct', '>=', 90),
            'Warning' => $query->where('allocated_amount', '>', 0)
                ->where('remaining_amount', '>', 0)
                ->whereBetween('utilisation_pct', [75, 89.99]),
            'Healthy' => $query->where('allocated_amount', '>', 0)
                ->where('remaining_amount', '>', 0)
                ->where('utilisation_pct', '<', 75),
            default => $query,
        };
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function season()
    {
        return $this->belongsTo(Season::class, 'season_id', 'season_id');
    }

    public function allocatedBy()
    {
        return $this->belongsTo(User::class, 'allocated_by', 'user_id');
    }

    public function revisions()
    {
        return $this->hasMany(BudgetRevision::class, 'budget_id', 'budget_id')
            ->orderByDesc('revision_no');
    }

    public function supplierPis()
    {
        return $this->hasMany(SupplierPi::class, 'budget_id', 'budget_id');
    }

    /**
     * What the interface colours the row by — the same bands vw_budget_status
     * uses, so a list built from the model and one built from the view agree.
     */
    public function health(): string
    {
        $allocated = (float) $this->allocated_amount;

        return match (true) {
            $allocated <= 0 => 'Not Set',
            (float) $this->remaining_amount <= 0 => 'Exhausted',
            (float) $this->utilisation_pct >= 90 => 'Critical',
            (float) $this->utilisation_pct >= 75 => 'Warning',
            default => 'Healthy',
        };
    }
}
