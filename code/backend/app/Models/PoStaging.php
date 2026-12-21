<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A purchase order read out of a document but not yet real.
 *
 * The whole point of this row is that it is not a purchase order. It has been
 * parsed, its buyer and style have been guessed at, its fields carry the
 * confidence they were read with — and nothing downstream can see any of it
 * until a merchandiser confirms, at which point a real order is written and this
 * row records which one.
 */
class PoStaging extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'po_staging';

    protected $primaryKey = 'staging_id';

    public $timestamps = false;

    protected $fillable = [
        'company_id', 'file_id', 'template_id', 'source_row_no', 'raw_data',
        'po_number', 'buyer_id', 'style_id', 'season_id', 'order_type',
        'raw_status_text', 'mapped_status_id', 'order_qty', 'unit_price',
        'currency_code', 'order_date', 'delivery_date',
        'review_status', 'validation_errors', 'match_confidence',
        'fields_extracted', 'fields_required_missing', 'detected_buyer_text',
        'confirmed_po_id', 'reviewed_by', 'reviewed_at', 'review_remarks',
    ];

    protected function casts(): array
    {
        return [
            'raw_data' => 'array',
            'validation_errors' => 'array',
            'order_date' => 'date',
            'delivery_date' => 'date',
            'reviewed_at' => 'datetime',
            'order_qty' => 'decimal:2',
            'unit_price' => 'decimal:4',
            'match_confidence' => 'decimal:2',
        ];
    }

    public function file()
    {
        return $this->belongsTo(SourceFile::class, 'file_id', 'file_id');
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function lines()
    {
        return $this->hasMany(PoStagingLine::class, 'staging_id', 'staging_id');
    }

    public function values()
    {
        return $this->hasMany(PoStagingValue::class, 'staging_id', 'staging_id');
    }

    public function confirmedOrder()
    {
        return $this->belongsTo(PurchaseOrder::class, 'confirmed_po_id', 'po_id');
    }

    public function reviewer()
    {
        return $this->belongsTo(User::class, 'reviewed_by', 'user_id');
    }

    public function isConfirmed(): bool
    {
        return $this->review_status === 'Confirmed';
    }

    /** What the lines add up to, which is the figure to trust over a printed total. */
    public function lineQuantity(): float
    {
        return (float) $this->lines->sum('quantity');
    }

    /**
     * The value of one field, the person's word beating the machine's.
     */
    public function valueOf(string $fieldKey): ?string
    {
        $row = $this->values->firstWhere('field_key', $fieldKey);

        return $row?->value();
    }

    public function buyerPoDates(): array
    {
        $delivery = $this->values->firstWhere('field_key', 'delivery_date');
        $oldCcdReading = preg_match('/\bccd\b|cargo[\s-]+(?:closing|cut[\s-]*off)/i', $delivery?->source_label ?? '') === 1;
        $deliveryDate = $delivery?->value() ?: $this->delivery_date?->toDateString();

        return [
            'shipment_date' => $this->valueOf('shipment_date') ?: ($oldCcdReading ? null : $deliveryDate),
            'ccd' => $this->valueOf('ccd') ?: ($oldCcdReading ? $deliveryDate : null),
        ];
    }
}
