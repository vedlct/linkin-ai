<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * One instalment paid to a supplier.
 *
 * Q21 — an advance and a balance are two rows against the same invoice, each
 * with its own date, amount and bank reference. The instalment number is unique
 * per invoice, so the same one cannot be paid twice by accident.
 *
 * Q23 — an RTGS transfer needs no second signature: the GM Boss approval of the
 * invoice is the authority, which is why there is no approver column here.
 *
 * Marking one Paid is what turns committed budget money into spent money, and
 * what draws down a letter of credit. Both happen in a trigger, so a payment
 * recorded outside this application still moves them.
 */
class SupplierPayment extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'supplier_payments';

    protected $primaryKey = 'payment_id';

    protected $fillable = [
        'payment_no', 'pi_id', 'supplier_id', 'payment_method', 'payment_type',
        'instalment_no', 'lc_id', 'account_id', 'bank_id', 'bank_ref_no',
        'currency_code', 'amount', 'fx_rate_used', 'amount_usd', 'bank_charge',
        'payment_date', 'value_date', 'status', 'remarks', 'paid_by',
    ];

    protected function casts(): array
    {
        return [
            'amount' => 'decimal:2',
            'fx_rate_used' => 'decimal:8',
            'amount_usd' => 'decimal:2',
            'bank_charge' => 'decimal:2',
            'payment_date' => 'date',
            'value_date' => 'date',
        ];
    }

    public function scopeOutstanding($query)
    {
        return $query->whereIn('status', ['Planned', 'Initiated']);
    }

    public function pi()
    {
        return $this->belongsTo(SupplierPi::class, 'pi_id', 'pi_id');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function letterOfCredit()
    {
        return $this->belongsTo(LetterOfCredit::class, 'lc_id', 'lc_id');
    }

    public function bank()
    {
        return $this->belongsTo(Bank::class, 'bank_id', 'bank_id');
    }

    public function account()
    {
        return $this->belongsTo(CompanyBankAccount::class, 'account_id', 'account_id');
    }

    public function paidBy()
    {
        return $this->belongsTo(User::class, 'paid_by', 'user_id');
    }
}
