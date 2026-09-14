<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * An organisation named on a buyer's order.
 *
 * MGF Sourcing's order for Lane Bryant names five of them — customer, ship-to,
 * vendor, factory, bill-to — and they are five different companies at five
 * different addresses. Folding them into the buyer would lose four of the five
 * and the goods would go to the wrong door.
 *
 * A party is not a buyer and not a supplier: it is whoever the document names.
 * buyer_id links it back where it belongs to one, which is how the ship-to
 * addresses of a buyer are found again on the next order.
 */
class Party extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'parties';

    protected $primaryKey = 'party_id';

    protected $fillable = [
        'party_code', 'party_name', 'party_type', 'buyer_id', 'contact_person',
        'phone', 'email', 'address', 'country', 'country_code', 'tax_id', 'is_active',
    ];

    protected function casts(): array
    {
        return ['is_active' => 'boolean'];
    }

    public function scopeActive($query)
    {
        return $query->where('is_active', 1);
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    /**
     * The orders this party is named on, and in what role.
     */
    public function roles()
    {
        return $this->hasMany(PoPartyRole::class, 'party_id', 'party_id');
    }
}
