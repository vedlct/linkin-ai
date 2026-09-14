<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * How much of one material an order or a sample round needs.
 *
 * One row per material, not per order: a style consuming yarn, a label and a
 * button produces three requirements, each with its own stock position and its
 * own shortfall. That is the grain a supplier is bought at.
 *
 * The client's answer to Q17 shapes the whole table: stock is checked before
 * anything is bought, and only the shortfall goes to a supplier. So the
 * calculation is kept as separate figures rather than one total — the garment
 * quantity, the consumption per garment including wastage, what stock covers,
 * what has been ordered — and shortfall_qty and uncovered_qty are generated
 * from them. None of the four can be typed, and the arithmetic between them
 * cannot drift.
 *
 * Q19 is the other half: the cycle runs twice for every style, once for the
 * sample and once for the bulk, and sourcing_stage is which run this is. A
 * requirement comes from a bulk order or from a sample round, never both and
 * never neither — the database checks it.
 */
class RawMaterialRequirement extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'raw_material_requirements';

    protected $primaryKey = 'requirement_id';

    /**
     * What a person may set. Everything the calculation produced is absent:
     * order_qty, gross_per_unit and required_qty come from the consumption
     * sheet through sp_calculate_requirement, and changing one here would make
     * the requirement disagree with the sheet it was worked out from.
     */
    protected $fillable = [
        'requirement_no', 'required_by_date', 'remarks', 'status',
    ];

    protected function casts(): array
    {
        return [
            'order_qty' => 'decimal:2',
            'gross_per_unit' => 'decimal:5',
            'required_qty' => 'decimal:3',
            'stock_covered_qty' => 'decimal:3',
            'shortfall_qty' => 'decimal:3',
            'ordered_qty' => 'decimal:3',
            'received_qty' => 'decimal:3',
            'uncovered_qty' => 'decimal:3',
            'stock_checked_at' => 'datetime',
            'required_by_date' => 'date',
        ];
    }

    public function scopeOutstanding($query)
    {
        return $query->where('uncovered_qty', '>', 0)
            ->whereNotIn('status', ['Cancelled', 'Received']);
    }

    public function scopeStage($query, string $stage)
    {
        return $query->where('sourcing_stage', $stage);
    }

    /**
     * How urgently this needs buying — the same bands vw_requirement_status
     * uses, so a list built from the model and one built from the view agree.
     */
    public function sourcingFlag(): string
    {
        if ((float) $this->uncovered_qty <= 0) {
            return 'Covered';
        }

        if (! $this->required_by_date) {
            return 'No Date';
        }

        return match (true) {
            $this->required_by_date->isPast() => 'Overdue',
            $this->required_by_date->diffInDays(now()) <= 14 => 'Due Soon',
            default => 'On Track',
        };
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function unitOfMeasure()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function purchaseOrder()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function sampleRound()
    {
        return $this->belongsTo(SampleRound::class, 'sample_round_id', 'sample_round_id');
    }

    /** The version of the consumption sheet this figure was worked out from. */
    public function consumption()
    {
        return $this->belongsTo(StyleConsumption::class, 'consumption_id', 'consumption_id');
    }

    public function allocations()
    {
        return $this->hasMany(RequirementStockAllocation::class, 'requirement_id', 'requirement_id');
    }

    /** Q16 — one requirement may be covered by several suppliers. */
    public function piLines()
    {
        return $this->hasMany(SupplierPiLine::class, 'requirement_id', 'requirement_id');
    }
}
