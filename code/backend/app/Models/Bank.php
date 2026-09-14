<?php

namespace App\Models;

/**
 * A bank an LC is opened with, or a transfer is sent through.
 *
 * Shared across both companies deliberately: the same bank serves BWSL and
 * DISL, and two records for it would mean two versions of the same SWIFT code.
 */
class Bank extends BaseModel
{
    protected $table = 'banks';

    protected $primaryKey = 'bank_id';

    public $timestamps = false;

    protected $fillable = [
        'bank_code', 'bank_name', 'branch_name', 'swift_code', 'address', 'is_active',
    ];

    protected function casts(): array
    {
        return ['is_active' => 'boolean'];
    }
}
