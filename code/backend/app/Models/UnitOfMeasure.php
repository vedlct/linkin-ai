<?php

namespace App\Models;

/**
 * A unit of measure, with the factor that converts it to its family's base.
 *
 * Global reference data: it means the same in both companies, so it is held
 * once rather than copied and kept in step by hand.
 */
class UnitOfMeasure extends BaseModel
{
    protected $table = 'units_of_measure';

    protected $primaryKey = 'uom_id';

    public $timestamps = false;

    protected $fillable = ['uom_code', 'uom_name', 'uom_family', 'factor_to_base'];
}
