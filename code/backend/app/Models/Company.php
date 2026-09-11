<?php

namespace App\Models;

/**
 * One of the two operating businesses sharing this installation.
 *
 * Deliberately not company-scoped itself: a user who holds both must be able
 * to list them in order to switch between them.
 */
class Company extends BaseModel
{
    protected $table = 'companies';

    protected $primaryKey = 'company_id';

    protected $fillable = [
        'company_code', 'company_name', 'legal_name', 'address',
        'bin_no', 'base_currency', 'is_active',
    ];

    protected function casts(): array
    {
        return [
            'is_active' => 'boolean',
        ];
    }

    public function users()
    {
        return $this->belongsToMany(User::class, 'user_companies', 'company_id', 'user_id')
            ->withPivot(['is_default', 'role_id']);
    }
}
