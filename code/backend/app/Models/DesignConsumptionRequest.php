<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Merchandising asking Design what one garment takes.
 *
 * A row of its own rather than columns on the order, because submission,
 * approval and revision each need somewhere to live — and because a sheet can
 * then be corrected without touching the order header.
 *
 * Revisions are kept, not overwritten. Design issues revision 2 when the first
 * one was wrong, and the first stays on the record: sourcing may already have
 * bought against it, and "we ordered 4,200 kilos because the sheet said 1.4"
 * is an answer only if the sheet that said 1.4 still exists.
 *
 * is_current marks the one revision in force. The unique index on the table
 * allows only one per order, so a second cannot quietly become current beside
 * the first.
 */
class DesignConsumptionRequest extends BaseModel
{
    protected $table = 'design_consumption_requests';

    protected $primaryKey = 'request_id';

    protected $fillable = [
        'po_id', 'style_id', 'company_id', 'revision_no', 'is_current', 'status', 'requested_by',
        'requested_at', 'prepared_by', 'submitted_at', 'approved_by',
        'approved_at', 'rejection_reason', 'remarks', 'sheet_details',
    ];

    /**
     * An order sheet reaches a company through its order; a style sheet,
     * which has no order, carries the company itself.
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

            $model = $builder->getModel();

            $builder->where(fn ($q) => $q
                ->whereIn(
                    $model->qualifyColumn('po_id'),
                    DB::table('purchase_orders')->select('po_id')->where('company_id', $companyId)
                )
                ->orWhere(fn ($q) => $q
                    ->whereNull($model->qualifyColumn('po_id'))
                    ->where($model->qualifyColumn('company_id'), $companyId)));
        });
    }

    protected function casts(): array
    {
        return [
            'is_current' => 'boolean',
            'requested_at' => 'datetime',
            'submitted_at' => 'datetime',
            'approved_at' => 'datetime',
            'sheet_details' => 'array',
        ];
    }

    public function scopeCurrent($query)
    {
        return $query->where('is_current', 1);
    }

    /** Asked for but not yet answered. */
    public function scopeOutstanding($query)
    {
        return $query->whereIn('status', ['Draft', 'Rejected']);
    }

    /**
     * How this reads on a queue.
     *
     * A rejected sheet is not finished work: merchandising sent it back and
     * Design owes a revision, so it sits with Design exactly as a fresh request
     * does.
     */
    public function state(): string
    {
        return match ($this->status) {
            'Draft' => 'With Design',
            'Submitted' => 'Awaiting approval',
            'Approved' => 'Approved',
            'Rejected' => 'Sent back',
            default => $this->status,
        };
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    /** A sheet for a style, asked for without an order. */
    public function isForStyle(): bool
    {
        return $this->po_id === null;
    }

    public function items()
    {
        return $this->hasMany(DesignConsumptionItem::class, 'request_id', 'request_id');
    }

    public function requestedBy()
    {
        return $this->belongsTo(User::class, 'requested_by', 'user_id');
    }

    public function preparedBy()
    {
        return $this->belongsTo(User::class, 'prepared_by', 'user_id');
    }

    public function approvedBy()
    {
        return $this->belongsTo(User::class, 'approved_by', 'user_id');
    }
}
