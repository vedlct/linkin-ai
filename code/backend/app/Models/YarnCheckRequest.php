<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * Merchandising asking the yarn store: can we cover this order?
 *
 * The three quantities are kept apart deliberately. required_qty is what the
 * order needs; available_qty is what the store found when it looked; and
 * shortfall_qty — generated, so nobody can type it — is what has to be bought.
 * Folding them into one "to order" figure would lose the fact that somebody
 * actually checked, and when.
 *
 * material_id is nullable on purpose: a request is raised while the exact yarn
 * is still being decided, and refusing to record the question until the answer
 * exists is how requests end up on paper instead.
 */
class YarnCheckRequest extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'yarn_check_requests';

    protected $primaryKey = 'request_id';

    /** requested_at and checked_at carry the timeline; there are no timestamps. */
    public $timestamps = false;

    /** The statuses in which the store has not yet finished answering. */
    public const OPEN = ['Pending', 'Checking'];

    protected $fillable = [
        'request_no', 'po_id', 'material_id', 'yarn_composition', 'colour_id',
        'uom_id', 'required_qty', 'available_qty', 'required_by_date',
        'status', 'requested_by', 'requested_at', 'checked_by', 'checked_at', 'remarks',
    ];

    protected function casts(): array
    {
        return [
            'required_qty' => 'decimal:3',
            'available_qty' => 'decimal:3',
            'shortfall_qty' => 'decimal:3',
            'required_by_date' => 'date',
            'requested_at' => 'datetime',
            'checked_at' => 'datetime',
        ];
    }

    public function scopeOpen($query)
    {
        return $query->whereIn('status', self::OPEN);
    }

    public function order()
    {
        return $this->belongsTo(PurchaseOrder::class, 'po_id', 'po_id');
    }

    public function material()
    {
        return $this->belongsTo(Material::class, 'material_id', 'material_id');
    }

    public function colour()
    {
        return $this->belongsTo(Colour::class, 'colour_id', 'colour_id');
    }

    public function uom()
    {
        return $this->belongsTo(UnitOfMeasure::class, 'uom_id', 'uom_id');
    }

    public function quotations()
    {
        return $this->hasMany(SupplierQuotation::class, 'request_id', 'request_id');
    }

    public function supplierOrders()
    {
        return $this->hasMany(YarnSupplierOrder::class, 'request_id', 'request_id');
    }

    public function requestedBy()
    {
        return $this->belongsTo(User::class, 'requested_by', 'user_id');
    }

    public function checkedBy()
    {
        return $this->belongsTo(User::class, 'checked_by', 'user_id');
    }
}
