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

    /**
     * The table carries no created_at or updated_at. Left on, Eloquent would
     * add both to every insert and MySQL would refuse the row — a unit could
     * not be created at all.
     */
    public $timestamps = false;
}
