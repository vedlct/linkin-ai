<?php

namespace App\Models;

/**
 * One material on an issue, with what actually left the store.
 */
class StoreIssueLine extends BaseModel
{
    protected $table = 'store_issue_lines';

    protected $primaryKey = 'line_id';

    public $timestamps = false;
}
