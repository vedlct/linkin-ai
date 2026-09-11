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
     */
    public function isForeign(): bool
    {
        return $this->supplier_type === 'Foreign';
    }
}
