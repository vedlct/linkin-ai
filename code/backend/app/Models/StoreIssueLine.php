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

    protected function casts(): array
    {
        return ['issued_qty' => 'decimal:3'];
    }

    public function issue()
    {
        return $this->belongsTo(StoreIssue::class, 'issue_id', 'issue_id');
    }

    /** The lot that left, which is how a line is traced to its challan. */
    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }

    /**
     * The requisition line this answers.
     *
     * Set by sp_issue_stock_to_floor, and the reason the floor's request fills
     * up as the goods leave rather than staying open for ever.
     */
    public function requisitionLine()
    {
        return $this->belongsTo(StoreRequisitionLine::class, 'requisition_line_id', 'line_id');
    }
}
