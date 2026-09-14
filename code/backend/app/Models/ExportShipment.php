<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * The export paperwork for one shipment, and the money that comes back for it.
 *
 * The other half of Commercial. Buying material runs invoice → payment →
 * goods; selling the garments runs shipment → documents → bank → proceeds, and
 * this is where that second half is recorded: the buyer's own credit if the
 * sale is on credit terms, the invoice and packing list, the bill of lading,
 * the certificate of origin, the EXP form the central bank requires, and
 * finally the date the money landed.
 *
 * One record per shipment — the table's unique key says so — because a
 * shipment negotiated twice is a shipment paid for twice.
 */
class ExportShipment extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'export_shipments';

    protected $primaryKey = 'export_id';

    /**
     * The order the paperwork moves in. Discrepant is not in the line: it is
     * where a shipment lands from anywhere when the bank refuses the documents.
     */
    public const SEQUENCE = [
        'Draft',
        'Documents Prepared',
        'Submitted To Bank',
        'Negotiated',
        'Realised',
    ];

    protected $fillable = [
        'shipment_id', 'export_lc_no', 'export_invoice_no', 'packing_list_no',
        'bl_awb_no', 'coo_no', 'gsp_no', 'exp_form_no', 'customs_ref',
        'doc_submission_date', 'negotiation_date', 'realisation_date',
        'realised_amount', 'currency_code', 'bank_id',
        'status', 'remarks', 'handled_by',
    ];

    protected function casts(): array
    {
        return [
            'doc_submission_date' => 'date',
            'negotiation_date' => 'date',
            'realisation_date' => 'date',
            'realised_amount' => 'decimal:2',
        ];
    }

    public function scopeOutstanding($query)
    {
        return $query->whereNotIn('status', ['Realised', 'Cancelled']);
    }

    /** Where this sits in the sequence; -1 for the two that are not in it. */
    public function stageIndex(): int
    {
        $index = array_search($this->status, self::SEQUENCE, true);

        return $index === false ? -1 : $index;
    }

    /**
     * How long the money has been outstanding.
     *
     * Counted from the day the documents went to the bank, which is the day the
     * clock a commercial user actually watches starts.
     */
    public function daysAwaitingProceeds(): ?int
    {
        if ($this->status === 'Realised' || ! $this->doc_submission_date) {
            return null;
        }

        return (int) $this->doc_submission_date->diffInDays(now()->startOfDay());
    }

    public function shipment()
    {
        return $this->belongsTo(Shipment::class, 'shipment_id', 'shipment_id');
    }

    public function bank()
    {
        return $this->belongsTo(Bank::class, 'bank_id', 'bank_id');
    }

    public function handledBy()
    {
        return $this->belongsTo(User::class, 'handled_by', 'user_id');
    }
}
