<?php

namespace App\Models;

use App\Models\Concerns\SharedOrAssignedToCompany;

/**
 * Where inspection happens, and the limit that applies there.
 *
 * The acceptable quality limits sit on the checkpoint rather than in code, so a
 * buyer tightening its standard is a configuration edit and not a release. A
 * checkpoint with no limits of its own falls back to the system defaults, which
 * is what the procedure does when it decides a verdict.
 */
class QcCheckpoint extends BaseModel
{
    use SharedOrAssignedToCompany;

    protected $table = 'qc_checkpoints';

    protected $primaryKey = 'checkpoint_id';

    public $timestamps = false;

    protected $fillable = [
        'company_id', 'checkpoint_code', 'checkpoint_name', 'inspection_stage',
        'prod_stage_id', 'sample_size_pct', 'aql_major_pct', 'aql_minor_pct',
        'is_mandatory', 'is_active', 'description',
    ];

    protected function casts(): array
    {
        return [
            'sample_size_pct' => 'decimal:2',
            'aql_major_pct' => 'decimal:2',
            'aql_minor_pct' => 'decimal:2',
            'is_mandatory' => 'boolean',
            'is_active' => 'boolean',
        ];
    }

    public function scopeActive($query)
    {
        return $query->where('is_active', 1);
    }

    public function productionStage()
    {
        return $this->belongsTo(ProductionStage::class, 'prod_stage_id', 'prod_stage_id');
    }
}
