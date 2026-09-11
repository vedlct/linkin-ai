<?php

namespace App\Models;

/**
 * A size scale — the set of sizes a garment is made in.
 *
 * Global reference data: it means the same in both companies, so it is held
 * once rather than copied and kept in step by hand.
 */
class SizeScale extends BaseModel
{
    protected $table = 'size_scales';

    protected $primaryKey = 'scale_id';

    public $timestamps = false;

    protected $fillable = ['scale_code', 'scale_name'];
}
