<?php

namespace App\Models;

use App\Models\Concerns\SharedOrAssignedToCompany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A buyer. Held centrally when company_id is null, so both companies can serve
 * the same buyer without maintaining two records of them.
 *
 * Archived rather than deleted, so orders placed by a buyer we no longer trade
 * with stay attributable to them.
 */
class Buyer extends BaseModel
{
    use SharedOrAssignedToCompany, SoftDeletes;

    protected $table = 'buyers';

    protected $primaryKey = 'buyer_id';

    public const DELETED_AT = 'deleted_at';

    protected $fillable = [
        'company_id', 'buyer_code', 'buyer_name', 'country',
        'default_currency', 'default_scale_id', 'payment_terms', 'status',
    ];

    protected function casts(): array
    {
        return ['deleted_at' => 'datetime'];
    }

    public function styles()
    {
        return $this->hasMany(Style::class, 'buyer_id', 'buyer_id');
    }

    /**
     * The brands this buyer orders under.
     *
     * Bestseller is one buyer and JACK & JONES, ONLY and VERO MODA are three
     * of theirs. The status board is cut along them.
     */
    public function brands()
    {
        return $this->hasMany(BuyerBrand::class, 'buyer_id', 'buyer_id');
    }

    /** What would be orphaned if this record were ever deleted. */
    public function orders()
    {
        return $this->hasMany(PurchaseOrder::class, 'buyer_id', 'buyer_id');
    }

    public function defaultScale()
    {
        return $this->belongsTo(SizeScale::class, 'default_scale_id', 'scale_id');
    }
}
