<?php

namespace App\Models;

/**
 * A brand a buyer orders under.
 *
 * The status workbook is cut along these — VERO MODA and JJXX are one buyer and
 * two sheets. Held as records rather than as typed words because the workbook's
 * 1,843 rows spell the same brand several ways ("VEROMODA" and "VEROMOIDA",
 * "LLOYDS MENS" and "LLYODS MENS"), and each misspelling silently becomes a
 * sheet of its own.
 *
 * Brands belong to a buyer, not to the world: the same word under two buyers is
 * two different products.
 */
class BuyerBrand extends BaseModel
{
    protected $table = 'buyer_brands';

    protected $primaryKey = 'brand_id';

    protected $fillable = [
        'buyer_id', 'brand_code', 'brand_name', 'description', 'is_active', 'sort_order',
    ];

    protected function casts(): array
    {
        return ['is_active' => 'boolean'];
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }
}
