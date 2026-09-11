<?php

namespace App\Models;

class Role extends BaseModel
{
    protected $table = 'roles';

    protected $primaryKey = 'role_id';

    protected $fillable = ['role_code', 'role_name', 'description', 'is_system_role'];

    protected function casts(): array
    {
        return [
            'is_system_role' => 'boolean',
        ];
    }

    /**
     * Modules this role opens, with read and write held separately so a
     * reporting role can see without changing.
     */
    public function modules()
    {
        return $this->belongsToMany(Module::class, 'role_modules', 'role_id', 'module_id')
            ->withPivot(['can_read', 'can_write']);
    }
}
