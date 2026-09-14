<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A letter of credit, opened for a foreign supplier.
 *
 * Q20 — one credit may cover several invoices, so the amount here is the LC's
 * face value and not a PI total. What each invoice draws on it is held on the
 * lc_pis bridge.
 *
 * Two figures are never written from this layer. utilised_amount follows from
 * the payments drawn under the credit, and available_amount is generated from
 * it — so a credit cannot be made to look like it has room by editing a number.
 *
 * lc_amount moves only through an accepted amendment (Q24): the trigger on
 * lc_amendments applies the new value, and an amendment can never be deleted.
 * original_amount keeps what the bank issued in the first place, which is the
 * figure a dispute starts from.
 */
class LetterOfCredit extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'letters_of_credit';

    protected $primaryKey = 'lc_id';

    /** Statuses a payment may still be drawn under. */
    public const DRAWABLE = ['Issued', 'Amended', 'Partially Utilised'];

    protected $fillable = [
        'lc_number', 'supplier_id', 'issuing_bank_id', 'advising_bank_id', 'account_id',
        'lc_type', 'currency_code', 'lc_amount', 'original_amount', 'tolerance_pct',
        'application_date', 'issue_date', 'expiry_date', 'latest_shipment_date', 'tenor_days',
        'incoterm', 'port_of_loading', 'port_of_discharge',
        'status', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'lc_amount' => 'decimal:2',
            'original_amount' => 'decimal:2',
            'tolerance_pct' => 'decimal:2',
            'utilised_amount' => 'decimal:2',
            'available_amount' => 'decimal:2',
            'application_date' => 'date',
            'issue_date' => 'date',
            'expiry_date' => 'date',
            'latest_shipment_date' => 'date',
        ];
    }

    public function scopeOpen($query)
    {
        return $query->whereIn('status', self::DRAWABLE);
    }

    public function isDrawable(): bool
    {
        return in_array($this->status, self::DRAWABLE, true);
    }

    /**
     * A credit that has expired, or is about to.
     *
     * Worth its own answer rather than a date on a screen: a shipment that
     * misses the latest shipment date is a discrepancy the bank can refuse to
     * pay on, and nobody notices a date passing.
     */
    public function expiryFlag(): string
    {
        if (in_array($this->status, ['Closed', 'Cancelled', 'Fully Utilised'], true)) {
            return 'Closed';
        }

        if (! $this->expiry_date) {
            return 'No Date';
        }

        return match (true) {
            $this->expiry_date->isPast() => 'Expired',
            $this->expiry_date->diffInDays(now()) <= 21 => 'Expiring Soon',
            default => 'Open',
        };
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function issuingBank()
    {
        return $this->belongsTo(Bank::class, 'issuing_bank_id', 'bank_id');
    }

    public function advisingBank()
    {
        return $this->belongsTo(Bank::class, 'advising_bank_id', 'bank_id');
    }

    public function account()
    {
        return $this->belongsTo(CompanyBankAccount::class, 'account_id', 'account_id');
    }

    public function amendments()
    {
        return $this->hasMany(LcAmendment::class, 'lc_id', 'lc_id')
            ->orderByDesc('amendment_no');
    }

    public function payments()
    {
        return $this->hasMany(SupplierPayment::class, 'lc_id', 'lc_id');
    }

    /** Q20 — the invoices this credit covers. */
    public function invoices()
    {
        return $this->belongsToMany(SupplierPi::class, 'lc_pis', 'lc_id', 'pi_id')
            ->withPivot(['covered_amount', 'linked_at']);
    }

    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }
}
