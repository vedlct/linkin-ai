<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A buyer order — the record every department works from.
 *
 * Archived rather than deleted: an order that reached production has stock
 * movements, requirements and quality records pointing at it, and removing the
 * row would strand all of them.
 *
 * Several columns are computed by the database and cannot be written:
 * balance_qty follows from ordered and shipped, order_value from quantity and
 * price. They are readable here but absent from $fillable, so an attempt to set
 * one fails in this layer rather than being refused later by MySQL.
 */
class PurchaseOrder extends BaseModel
{
    use BelongsToCompany, SoftDeletes;

    protected $table = 'purchase_orders';

    protected $primaryKey = 'po_id';

    public const DELETED_AT = 'deleted_at';

    protected $fillable = [
        'po_number', 'buyer_id', 'style_id', 'season_id', 'production_unit_id',
        'gauge_id', 'order_type', 'order_qty', 'confirmed_qty', 'currency_code',
        'unit_price', 'order_date', 'delivery_date', 'ccd', 'yarn_eta',
        'item_name_code', 'pp_status', 'shipment_sample', 'remarks',
        'total_yarn_kg', 'total_fabric_kg', 'total_accessories_qty',
        'required_yarn_qty', 'costing_minutes',
    ];

    protected function casts(): array
    {
        return [
            'order_qty' => 'decimal:2',
            'costing_minutes' => 'decimal:2',
            'total_minutes' => 'decimal:2',
            'confirmed_qty' => 'decimal:2',
            'shipped_qty' => 'decimal:2',
            'balance_qty' => 'decimal:2',
            'unit_price' => 'decimal:4',
            'order_value' => 'decimal:2',
            'total_yarn_kg' => 'decimal:3',
            'total_fabric_kg' => 'decimal:3',
            'total_accessories_qty' => 'decimal:3',
            'required_yarn_qty' => 'decimal:3',
            'order_date' => 'date',
            'delivery_date' => 'date',
            'ccd' => 'date',
            'yarn_eta' => 'date',
            'consumption_requested_at' => 'datetime',
            'deleted_at' => 'datetime',
        ];
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function style()
    {
        return $this->belongsTo(Style::class, 'style_id', 'style_id');
    }

    public function status()
    {
        return $this->belongsTo(PoStatus::class, 'status_id', 'status_id');
    }

    public function gauge()
    {
        return $this->belongsTo(Gauge::class, 'gauge_id', 'gauge_id');
    }

    /**
     * The brand the order was placed under.
     *
     * Bestseller is one buyer and ONLY, JACK & JONES and VERO MODA are three of
     * their brands. The master schedule is written by brand rather than by
     * buyer — its first column says ONLY, not Bestseller — so the schedule
     * screen needs this to write the sheet the way the sheet is written.
     */
    public function brand()
    {
        return $this->belongsTo(BuyerBrand::class, 'brand_id', 'brand_id');
    }

    public function items()
    {
        return $this->hasMany(PurchaseOrderItem::class, 'po_id', 'po_id');
    }

    /**
     * The merchandiser whose order this is.
     *
     * Who raised it, which in this building is who answers for it. The
     * management report has a column for the name and had been filling it in
     * from a list of demo users.
     */
    public function createdBy()
    {
        return $this->belongsTo(User::class, 'created_by', 'user_id');
    }

    /**
     * Every move this order has made, in order. Append-only: the sequence an
     * order actually passed through, including the moves that were reversed.
     */
    public function workflowHistory()
    {
        return $this->hasMany(PoWorkflowHistory::class, 'po_id', 'po_id')
            ->orderBy('history_id');
    }
}
