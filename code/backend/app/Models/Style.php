<?php

namespace App\Models;

use App\Models\Concerns\SharedOrAssignedToCompany;

/**
 * A garment design. Consumption, samples and orders all hang off it.
 */
class Style extends BaseModel
{
    use SharedOrAssignedToCompany;

    protected $table = 'styles';

    protected $primaryKey = 'style_id';

    protected $fillable = [
        'company_id', 'style_no', 'style_name', 'buyer_id',
        'season_id', 'gauge_id', 'quality', 'description',
    ];

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function season()
    {
        return $this->belongsTo(Season::class, 'season_id', 'season_id');
    }

    /** What would be orphaned if this record were ever deleted. */
    public function orders()
    {
        return $this->hasMany(PurchaseOrder::class, 'style_id', 'style_id');
    }

    public function gauge()
    {
        return $this->belongsTo(Gauge::class, 'gauge_id', 'gauge_id');
    }
}
