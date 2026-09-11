<?php

namespace App\Models;

/**
 * A selling season.
 *
 * Global reference data: it means the same in both companies, so it is held
 * once rather than copied and kept in step by hand.
 */
class Season extends BaseModel
{
    protected $table = 'seasons';

    protected $primaryKey = 'season_id';

    public $timestamps = false;

    protected $fillable = ['season_code', 'season_name', 'start_date', 'end_date'];
}
