<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Finished goods leaving for the buyer.
 *
 * The shipment itself belongs to shipping; what Commercial adds is the export
 * paperwork and the money that comes back for it, which hangs off this row as
 * export_shipments. One shipment, one export record.
 *
 * delay_days is generated from the planned and actual dates — the one figure
 * nobody has to be honest about, because it cannot be typed.
 */
class Shipment extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'shipments';

    protected $primaryKey = 'shipment_id';

    protected $fillable = [
        'shipment_no', 'buyer_id', 'shipment_mode', 'invoice_no', 'bl_awb_no',
        'container_no', 'port_of_loading', 'port_of_discharge',
        'planned_ship_date', 'actual_ship_date', 'eta_destination',
        'total_cartons', 'gross_weight_kg', 'currency_code', 'invoice_value',
        'status', 'remarks', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'planned_ship_date' => 'date',
            'actual_ship_date' => 'date',
            'eta_destination' => 'date',
            'total_qty' => 'decimal:2',
            'gross_weight_kg' => 'decimal:3',
            'invoice_value' => 'decimal:2',
        ];
    }

    /** Goods that have actually left; the export paperwork follows these. */
    public function scopeDespatched($query)
    {
        return $query->whereIn('status', ['Shipped', 'In Transit', 'Delivered']);
    }

    /**
     * What is in the container.
     *
     * total_qty is a trigger's roll-up of these, and the quality block on
     * release reads them — a shipment with none is one that check cannot see
     * into.
     */
    public function items()
    {
        return $this->hasMany(ShipmentItem::class, 'shipment_id', 'shipment_id');
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function export()
    {
        return $this->hasOne(ExportShipment::class, 'shipment_id', 'shipment_id');
    }
}
