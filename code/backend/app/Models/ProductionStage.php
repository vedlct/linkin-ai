<?php

namespace App\Models;

/**
 * A floor an order passes through.
 *
 * Knitting, Linking, Finishing, Packing — in that order, which is the order
 * sequence_order holds. Shared across both companies, so not company-scoped.
 */
class ProductionStage extends BaseModel
{
    protected $table = 'production_stages';

    protected $primaryKey = 'prod_stage_id';

    public $timestamps = false;

    protected $fillable = ['stage_code', 'stage_name', 'sequence_order', 'po_stage_id'];
}
