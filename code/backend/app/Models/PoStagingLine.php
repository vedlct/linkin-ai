<?php

namespace App\Models;

/**
 * One colour, in one size, in a quantity — the thing every buyer's order ends in.
 *
 * The seven studied buyers write this seven ways. By the time it reaches here it
 * is one way, with the buyer's own wording kept beside the resolved reference, so
 * a colour we could not match is shown to the person reviewing rather than
 * silently dropped.
 */
class PoStagingLine extends BaseModel
{
    protected $table = 'po_staging_lines';

    protected $primaryKey = 'staging_line_id';

    public $timestamps = false;

    protected $fillable = [
        'staging_id', 'source_row_no', 'line_ref', 'raw_data',
        'colour_text', 'colour_code', 'colour_id', 'size_text', 'size_id',
        'quantity', 'unit_price', 'ean_code', 'sku_code',
        'country_code', 'destination', 'pack_qty', 'box_count', 'line_amount',
        'confidence', 'source_page', 'validation_errors',
    ];

    protected function casts(): array
    {
        return [
            'raw_data' => 'array',
            'validation_errors' => 'array',
            'quantity' => 'decimal:2',
            'unit_price' => 'decimal:4',
            'pack_qty' => 'decimal:2',
            'box_count' => 'decimal:2',
            'line_amount' => 'decimal:2',
            'confidence' => 'decimal:2',
        ];
    }

    public function staging()
    {
        return $this->belongsTo(PoStaging::class, 'staging_id', 'staging_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function size()
    {
        return $this->belongsTo(Size::class, 'size_id', 'size_id');
    }

    /** A line whose colour or size we could not match still needs a person. */
    public function isResolved(): bool
    {
        return $this->colour_id !== null && $this->size_id !== null;
    }
}
