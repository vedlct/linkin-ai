<?php

namespace App\Models;

/**
 * One size within a scale.
 *
 * Global reference data: it means the same in both companies, so it is held
 * once rather than copied and kept in step by hand.
 */
class Size extends BaseModel
{
    protected $table = 'sizes';

    protected $primaryKey = 'size_id';

    public $timestamps = false;

    protected $fillable = ['scale_id', 'size_label', 'sort_order'];
}
