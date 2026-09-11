<?php

namespace App\Models;

/**
 * The colour and size actually made for a sample round.
 */
class SampleRoundItem extends BaseModel
{
    protected $table = 'sample_round_items';

    protected $primaryKey = 'item_id';

    public $timestamps = false;

    protected $fillable = ['sample_round_id', 'colour_id', 'size_id', 'quantity', 'remarks'];

    protected function casts(): array
    {
        return ['quantity' => 'decimal:2'];
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function size()
    {
        return $this->belongsTo(Size::class, 'size_id', 'size_id');
    }
}
