<?php

namespace App\Models;

/**
 * GM Boss's decision on one Performa Invoice.
 *
 * The row carries everything the decision rested on: the amount as submitted,
 * the rate applied, the converted figure checked against the ceiling, and the
 * budget balance before and after. That is what lets an approval be re-read in
 * two years and still add up, without depending on today's exchange rate or
 * today's budget.
 *
 * Nothing here is fillable and nothing is written from this layer: triggers
 * refuse both UPDATE and DELETE, and the row itself is inserted by
 * sp_approve_supplier_pi inside the same transaction that moves the budget.
 */
class PiApproval extends BaseModel
{
    protected $table = 'pi_approvals';

    protected $primaryKey = 'approval_id';

    public $timestamps = false;

    protected function casts(): array
    {
        return [
            'pi_amount' => 'decimal:2',
            'fx_rate_used' => 'decimal:8',
            'pi_amount_usd' => 'decimal:2',
            'budget_remaining_before' => 'decimal:2',
            'budget_remaining_after' => 'decimal:2',
            'decision_date' => 'date',
            'created_at' => 'datetime',
        ];
    }

    public function pi()
    {
        return $this->belongsTo(SupplierPi::class, 'pi_id', 'pi_id');
    }

    public function budget()
    {
        return $this->belongsTo(Budget::class, 'budget_id', 'budget_id');
    }

    public function approvedBy()
    {
        return $this->belongsTo(User::class, 'approved_by', 'user_id');
    }
}
