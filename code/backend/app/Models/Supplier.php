<?php

namespace App\Models;

use App\Models\Concerns\SharedOrAssignedToCompany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A yarn or accessories supplier. Maintained centrally, so a supplier both
 * companies buy from is one record with one performance history.
 */
class Supplier extends BaseModel
{
    use SharedOrAssignedToCompany, SoftDeletes;

    protected $table = 'suppliers';

    protected $primaryKey = 'supplier_id';

    public const DELETED_AT = 'deleted_at';

    protected $fillable = [
        'company_id', 'supplier_code', 'supplier_name', 'supplier_type',
        'country', 'address', 'default_currency', 'lead_time_days',
        'rating', 'notes', 'status',
    ];

    protected function casts(): array
    {
        return ['deleted_at' => 'datetime', 'rating' => 'decimal:2'];
    }

    /**
     * Foreign suppliers are paid by letter of credit, local ones by transfer.
     *
     * Decided by country, not by supplier_type — that column says what a
     * supplier sells (Yarn, Accessories, Both) and can never hold 'Foreign',
     * which is what this method used to compare it against. It therefore
     * answered false for every supplier in the database. vw_pi_approval_queue
     * has always read the country; this now agrees with it, and the payment
     * method a commercial user is offered follows from the same rule the
     * approval screen shows.
     */
    public function isForeign(): bool
    {
        return $this->country !== null && $this->country !== 'Bangladesh';
    }
}
