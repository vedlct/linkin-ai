<?php

namespace App\Models;

/**
 * One field, as read and as confirmed.
 *
 * Both are kept. extracted_value never changes, so the difference between it and
 * final_value is an honest measure of how well the reading works — and it is what
 * says which synonym to add next. A field corrected on twenty orders is a field
 * the extractor is getting wrong, and the record proves it rather than someone
 * remembering it.
 */
class PoStagingValue extends BaseModel
{
    protected $table = 'po_staging_values';

    protected $primaryKey = 'value_id';

    protected $fillable = [
        'staging_id', 'field_key', 'extracted_value', 'final_value',
        'confidence', 'source_page', 'source_label', 'was_corrected',
    ];

    protected function casts(): array
    {
        return [
            'confidence' => 'decimal:2',
            'was_corrected' => 'boolean',
        ];
    }

    public function staging()
    {
        return $this->belongsTo(PoStaging::class, 'staging_id', 'staging_id');
    }

    /** What the order should carry: the person's word where they gave one. */
    public function value(): ?string
    {
        return $this->final_value ?? $this->extracted_value;
    }
}
