<?php

namespace App\Models;

class Module extends BaseModel
{
    protected $table = 'modules';

    protected $primaryKey = 'module_id';

    public $timestamps = false;

    protected $fillable = ['module_key', 'module_name', 'base_route', 'sort_order', 'is_active'];

    protected function casts(): array
    {
        return [
            'is_active' => 'boolean',
        ];
    }
}
