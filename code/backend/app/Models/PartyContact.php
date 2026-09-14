<?php

namespace App\Models;

/**
 * A person to ring at a buyer or a supplier.
 *
 * Polymorphic by party_type, which here means 'buyer' or 'supplier' rather than
 * the party roles on an order — the two vocabularies are separate and the
 * column names are the schema's, not a choice made here.
 *
 * No company scope: the table has no company column, and a contact is reached
 * through whichever buyer or supplier row names it. Those are scoped, so a
 * contact is only ever found through something that already is.
 */
class PartyContact extends BaseModel
{
    protected $table = 'party_contacts';

    protected $primaryKey = 'contact_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'party_type', 'party_id', 'contact_person', 'designation',
        'phone', 'email', 'is_primary',
    ];

    protected function casts(): array
    {
        return ['is_primary' => 'boolean'];
    }

    public function scopeForBuyer($query, int $buyerId)
    {
        return $query->where('party_type', 'buyer')->where('party_id', $buyerId);
    }

    public function scopeForSupplier($query, int $supplierId)
    {
        return $query->where('party_type', 'supplier')->where('party_id', $supplierId);
    }
}
