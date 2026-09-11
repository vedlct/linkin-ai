<?php

namespace App\Models;

class PoStage extends BaseModel
{
    protected $table = 'po_stages';

    protected $primaryKey = 'stage_id';

    public $timestamps = false;
}
