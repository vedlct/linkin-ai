<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * An account the company pays from.
 *
 * Company-scoped, unlike the bank itself: the bank is shared, the account is
 * whose money it is.
 */
class CompanyBankAccount extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'company_bank_accounts';

    protected $primaryKey = 'account_id';

    public $timestamps = false;

    protected $fillable = [
        'bank_id', 'account_no', 'account_name', 'currency_code', 'is_default', 'is_active',
    ];

    protected function casts(): array
    {
        return ['is_default' => 'boolean', 'is_active' => 'boolean'];
    }

    public function bank()
    {
        return $this->belongsTo(Bank::class, 'bank_id', 'bank_id');
    }
}
