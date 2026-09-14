<?php

namespace App\Models;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One measurement on one test report.
 *
 * measured_value is a string, not a number, because the lab reports what it
 * reports: "4/1", "28.6", "within shade band", "3-4" on a grey scale. Forcing
 * it to a decimal would mean either losing half the results or inventing a
 * column per test type.
 *
 * The tolerance columns are numeric, and result is the lab's own verdict rather
 * than a comparison made here — a reading can sit inside the band and still
 * fail for a reason the band does not express.
 */
class YarnTestParameter extends BaseModel
{
    protected $table = 'yarn_test_parameters';

    protected $primaryKey = 'parameter_id';

    public $timestamps = false;

    protected $fillable = [
        'report_id', 'parameter_name', 'measured_value',
        'tolerance_min', 'tolerance_max', 'result',
    ];

    /**
     * A parameter reaches a company through the report it belongs to.
     */
    protected static function booted(): void
    {
        static::addGlobalScope('company', function (Builder $builder) {
            $companyId = ActingContext::companyId();

            if ($companyId === null) {
                if (ActingContext::isConsole()) {
                    return;
                }

                $builder->whereRaw('1 = 0');

                return;
            }

            $builder->whereIn(
                $builder->getModel()->qualifyColumn('report_id'),
                DB::table('yarn_test_reports')
                    ->select('report_id')
                    ->where('company_id', $companyId)
            );
        });
    }

    protected function casts(): array
    {
        return [
            'tolerance_min' => 'decimal:3',
            'tolerance_max' => 'decimal:3',
        ];
    }

    public function report()
    {
        return $this->belongsTo(YarnTestReport::class, 'report_id', 'report_id');
    }
}
