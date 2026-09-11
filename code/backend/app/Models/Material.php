<?php

namespace App\Models;

use App\Models\Concerns\SharedOrAssignedToCompany;

class Material extends BaseModel
{
    use SharedOrAssignedToCompany;

    protected $table = 'materials';

    protected $primaryKey = 'material_id';

    protected $fillable = [
        'company_id', 'material_code', 'material_name', 'material_category',
        'type_id', 'composition', 'count_or_spec', 'colour_id', 'uom_id',
        'reorder_level', 'is_active',
    ];

    protected function casts(): array
    {
        return ['is_active' => 'boolean', 'reorder_level' => 'decimal:3'];
    }

    public function type()
    {
        return $this->belongsTo(RawMaterialType::class, 'type_id', 'type_id');
    }

    public function unitOfMeasure()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }
}
