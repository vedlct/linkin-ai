<?php

namespace App\Models;

/**
 * A kind of sample a buyer asks for — proto, fit, size set, PP.
 *
 * The status workbook the client circulates holds 172 spellings of about a
 * dozen real types. This table carries the dozen so the board can be filtered
 * and counted; SampleRound::sample_name keeps the buyer's own wording beside
 * it, because "3 COMBO PP SAMPLE SEND" says something "PP" does not.
 */
class SampleType extends BaseModel
{
    protected $table = 'sample_types';

    protected $primaryKey = 'sample_type_id';

    public $timestamps = false;

    protected $fillable = ['type_code', 'type_name', 'description', 'sort_order', 'is_active'];

    protected function casts(): array
    {
        return ['is_active' => 'boolean'];
    }
}
