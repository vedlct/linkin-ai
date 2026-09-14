<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Materials handed from the store to a floor.
 *
 * to_stage says which floor received them, which is what makes one issuance
 * log per floor possible off one table. received_by_name is a name and not a
 * user: the person who signs for a trolley of trims is often not somebody with
 * a login.
 */
class StoreIssue extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'store_issues';

    protected $primaryKey = 'issue_id';

    public const UPDATED_AT = null;

    protected $fillable = [
        'company_id', 'issue_no', 'requisition_id', 'po_id', 'to_stage',
        'to_location_id', 'issue_date', 'issued_by', 'received_by_name',
        'status', 'remarks',
    ];

    protected function casts(): array
    {
        return ['issue_date' => 'date'];
    }

    public function lines()
    {
        return $this->hasMany(StoreIssueLine::class, 'issue_id', 'issue_id');
    }

    /** The order the materials went against, read by its number on the floor. */
    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function requisition()
    {
        return $this->belongsTo(StoreRequisition::class, 'requisition_id', 'requisition_id');
    }

    public function toLocation()
    {
        return $this->belongsTo(StockLocation::class, 'to_location_id', 'location_id');
    }

    public function issuedBy()
    {
        return $this->belongsTo(User::class, 'issued_by', 'user_id');
    }
}
