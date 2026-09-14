<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A place stock sits.
 *
 * location_type is what decides which module sees a location: the yarn store
 * and the accessories store are both stock, but a store user has no business in
 * the yarn lots and the knitting floor is neither.
 *
 * This is also where stock meets the company boundary. Lots and movements carry
 * no company of their own — they reach one through the location they sit in,
 * which is why company_id is not nullable here.
 */
class StockLocation extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'stock_locations';

    protected $primaryKey = 'location_id';

    public $timestamps = false;

    protected $fillable = [
        'location_code', 'location_name', 'location_type', 'unit_id', 'is_active',
    ];

    protected function casts(): array
    {
        return ['is_active' => 'boolean'];
    }
}
