<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A floor asking the store for materials.
 *
 * Raised by knitting, linking or finishing; filled by store control, which is
 * why it carries a status of its own rather than being a line on an issue. A
 * requisition partly filled is still open, and the floor needs to see that.
 */
class StoreRequisition extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'store_requisitions';

    protected $primaryKey = 'requisition_id';

    public $timestamps = false;

    protected $fillable = [
        'company_id', 'requisition_no', 'po_id', 'requesting_stage',
        'required_by_date', 'status', 'requested_by', 'requested_at',
        'approved_by', 'approved_at', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'required_by_date' => 'date',
            'requested_at' => 'datetime',
            'approved_at' => 'datetime',
        ];
    }

    public function lines()
    {
        return $this->hasMany(StoreRequisitionLine::class, 'requisition_id', 'requisition_id');
    }
}
