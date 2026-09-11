<?php

namespace App\Models;

/**
 * One material on a requisition, and how much of it the store has sent.
 *
 * pending_qty is what the floor is still waiting for; it is the difference the
 * store works from, so it lives beside the two figures it comes from.
 */
class StoreRequisitionLine extends BaseModel
{
    protected $table = 'store_requisition_lines';

    protected $primaryKey = 'line_id';

    public $timestamps = false;

    protected $fillable = [
        'requisition_id', 'material_id', 'uom_id',
        'requested_qty', 'issued_qty', 'pending_qty', 'remarks',
    ];
}
