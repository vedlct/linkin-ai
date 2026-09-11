<?php

namespace App\Models\Concerns;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;

/**
 * Master data that may be held centrally or assigned to one company.
 *
 * Buyers, suppliers, styles and materials carry a nullable company_id where
 * NULL means "shared by both". This is different from BelongsToCompany, which
 * is for aggregate roots that must belong to exactly one company: an order can
 * never be shared, but a supplier both companies buy from should not have to be
 * entered twice and kept in step by hand.
 *
 * The visible set is therefore: this company's records, plus the shared ones.
 */
trait SharedOrAssignedToCompany
{
    public static function bootSharedOrAssignedToCompany(): void
    {
        static::addGlobalScope('companyOrShared', function (Builder $builder) {
            if (ActingContext::isConsole()) {
                return;
            }

            $companyId = ActingContext::companyId();
            $column = $builder->getModel()->qualifyColumn('company_id');

            $builder->where(function (Builder $q) use ($column, $companyId) {
                $q->whereNull($column);

                if ($companyId !== null) {
                    $q->orWhere($column, $companyId);
                }
            });
        });
    }

    /**
     * Include records assigned to the other company as well.
     *
     * For administration screens that maintain the master data itself, where
     * seeing everything is the point.
     */
    public function scopeAcrossCompanies(Builder $query): Builder
    {
        return $query->withoutGlobalScope('companyOrShared');
    }

    /**
     * Is this record shared by both companies rather than assigned to one?
     */
    public function isShared(): bool
    {
        return $this->company_id === null;
    }
}
