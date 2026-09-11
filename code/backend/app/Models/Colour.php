<?php

namespace App\Models;

/**
 * A colour in the shared vocabulary.
 *
 * Global reference data: it means the same in both companies, so it is held
 * once rather than copied and kept in step by hand.
 */
class Colour extends BaseModel
{
    protected $table = 'colours';

    protected $primaryKey = 'colour_id';

    public $timestamps = false;

    protected $fillable = ['colour_code', 'colour_name', 'hex_value'];
}
