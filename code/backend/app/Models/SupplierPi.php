<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A supplier's Performa Invoice — the document that meets the budget gate.
 *
 * Distinct from a quotation. A quotation is one of several prices being
 * compared before a supplier is chosen; a PI is the price that supplier has
 * committed to, and it is the thing GM Boss decides on.
 *
 * Q12 — a rejected PI is closed, never edited. The merchandiser negotiates and
 * raises a new one, which points back at the rejected document through
 * replaces_pi_id, so the negotiation can still be read afterwards.
 *
 * fx_rate_used and total_amount_usd stay empty until approval and are written
 * by sp_approve_supplier_pi. They are absent from $fillable deliberately: a
 * figure frozen at the moment of a decision must not be settable by a request.
 */
class SupplierPi extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'supplier_pis';

    protected $primaryKey = 'pi_id';

    /** Statuses from which a person may still change the document. */
    public const EDITABLE = ['Draft'];

    /** Statuses that are waiting on GM Boss. */
    public const AWAITING_DECISION = ['Submitted', 'Pending Approval'];

    protected $fillable = [
        'pi_no', 'supplier_pi_ref', 'supplier_id', 'buyer_id', 'style_id',
        'po_id', 'sample_round_id', 'sourcing_stage', 'budget_id',
        'pi_date', 'valid_until', 'currency_code', 'total_amount',
        'payment_terms', 'delivery_terms', 'expected_delivery',
        'status', 'replaces_pi_id', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'total_amount' => 'decimal:2',
            'fx_rate_used' => 'decimal:8',
            'total_amount_usd' => 'decimal:2',
            'pi_date' => 'date',
            'valid_until' => 'date',
            'expected_delivery' => 'date',
        ];
    }

    public function scopeAwaitingDecision($query)
    {
        return $query->whereIn('status', self::AWAITING_DECISION);
    }

    public function isEditable(): bool
    {
        return in_array($this->status, self::EDITABLE, true);
    }

    public function awaitsDecision(): bool
    {
        return in_array($this->status, self::AWAITING_DECISION, true);
    }

    public function lines()
    {
        return $this->hasMany(SupplierPiLine::class, 'pi_id', 'pi_id');
    }

    /** Q21 — an invoice is paid in instalments, so this is a list. */
    public function payments()
    {
        return $this->hasMany(SupplierPayment::class, 'pi_id', 'pi_id')
            ->orderBy('instalment_no');
    }

    /** Q22 — and delivered in consignments, so this is one too. */
    public function deliveries()
    {
        return $this->hasMany(MaterialDeliveryReceipt::class, 'pi_id', 'pi_id')
            ->orderBy('delivery_no');
    }

    public function approvals()
    {
        return $this->hasMany(PiApproval::class, 'pi_id', 'pi_id')
            ->orderByDesc('attempt_no');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_id', 'supplier_id');
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function budget()
    {
        return $this->belongsTo(Budget::class, 'budget_id', 'budget_id');
    }

    public function purchaseOrder()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    /** The rejected document this one was raised to replace, if any. */
    public function replaces()
    {
        return $this->belongsTo(SupplierPi::class, 'replaces_pi_id', 'pi_id');
    }

    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }
}
