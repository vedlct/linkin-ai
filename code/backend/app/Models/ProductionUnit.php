<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A building the work happens in. BWSL and DISL each run their own.
 */
class ProductionUnit extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'production_units';

    protected $primaryKey = 'unit_id';
}
