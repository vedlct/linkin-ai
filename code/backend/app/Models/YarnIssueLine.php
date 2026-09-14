<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One lot leaving the store on one issue note.
 *
 * movement_id points at the ledger entry that actually moved the stock, and the
 * line is written by sp_issue_stock_to_floor in the same transaction as that
 * entry. Nothing here is fillable: a line without a movement would be yarn the
 * note says has gone and the balance says is still there.
 */
class YarnIssueLine extends BaseModel
{
    protected $table = 'yarn_issue_lines';

    protected $primaryKey = 'line_id';

    public $timestamps = false;

    /**
     * A line reaches a company through the issue note it belongs to.
     */
    protected static function booted(): void
    {
        static::addGlobalScope('company', function (Builder $builder) {
            $companyId = ActingContext::companyId();

            if ($companyId === null) {
                if (ActingContext::isConsole()) {
                    return;
                }

                $builder->whereRaw('1 = 0');

                return;
            }

            $builder->whereIn(
                $builder->getModel()->qualifyColumn('issue_id'),
                DB::table('yarn_issues')
                    ->select('issue_id')
                    ->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'issued_qty' => 'decimal:3',
        ];
    }

    public function issue()
    {
        return $this->belongsTo(YarnIssue::class, 'issue_id', 'issue_id');
    }

    public function stockItem()
    {
        return $this->belongsTo(StockItem::class, 'stock_item_id', 'stock_item_id');
    }
}
