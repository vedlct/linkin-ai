<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A release of approved yarn from the store to the knitting floor.
 *
 * The note is the header; what actually left is its lines, and each line is
 * posted to the stock ledger by sp_issue_stock_to_floor. The balance therefore
 * follows the movements rather than the note — an issue note with no posted
 * line has issued nothing, whatever it says.
 *
 * received_by_name is a name typed on the floor, not a user account: the person
 * taking delivery of the yarn at the machine is rarely somebody with a login,
 * and refusing to record who took it because they have no account would lose
 * the only fact worth having.
 */
class YarnIssue extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'yarn_issues';

    protected $primaryKey = 'issue_id';

    /** created_at only. */
    public $timestamps = false;

    protected $fillable = [
        'issue_no', 'po_id', 'to_location_id', 'issue_date',
        'issued_by', 'received_by_name', 'status', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'issue_date' => 'date',
        ];
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function toLocation()
    {
        return $this->belongsTo(StockLocation::class, 'to_location_id', 'location_id');
    }

    public function lines()
    {
        return $this->hasMany(YarnIssueLine::class, 'issue_id', 'issue_id');
    }

    public function issuedBy()
    {
        return $this->belongsTo(User::class, 'issued_by', 'user_id');
    }
}
