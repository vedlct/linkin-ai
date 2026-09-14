<?php

namespace App\Models;

/**
 * The vocabulary of faults.
 *
 * A defect is a code, not free text, so "neck slanted" and "slanted neck" are
 * the same fault when somebody asks which one keeps happening. Severity lives
 * here rather than on the finding, because how serious a broken needle line is
 * does not depend on who found it.
 */
class DefectType extends BaseModel
{
    protected $table = 'defect_types';

    protected $primaryKey = 'defect_type_id';

    public $timestamps = false;

    protected $fillable = [
        'defect_code', 'defect_name', 'defect_category', 'severity',
        'description', 'is_active', 'sort_order',
    ];

    protected function casts(): array
    {
        return ['is_active' => 'boolean'];
    }

    public function scopeActive($query)
    {
        return $query->where('is_active', 1);
    }
}
