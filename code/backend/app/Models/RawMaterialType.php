<?php

namespace App\Models;

/**
 * A kind of raw material — yarn, trim, packaging.
 *
 * Global reference data: it means the same in both companies, so it is held
 * once rather than copied and kept in step by hand.
 */
class RawMaterialType extends BaseModel
{
    protected $table = 'raw_material_types';

    protected $primaryKey = 'type_id';

    public $timestamps = false;

    protected $fillable = ['type_code', 'type_name', 'material_category', 'default_uom_id', 'sort_order', 'is_active'];
}
