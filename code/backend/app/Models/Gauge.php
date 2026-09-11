<?php

namespace App\Models;

/**
 * Needle density of a knitting machine. Capacity is held per gauge, because a fine-gauge order cannot run on coarse machines.
 *
 * Global reference data: it means the same in both companies, so it is held
 * once rather than copied and kept in step by hand.
 */
class Gauge extends BaseModel
{
    protected $table = 'gauges';

    protected $primaryKey = 'gauge_id';

    public $timestamps = false;

    protected $fillable = ['gauge_code', 'description', 'sort_order'];
}
