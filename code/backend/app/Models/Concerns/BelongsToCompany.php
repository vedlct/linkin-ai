<?php

namespace App\Models\Concerns;

use App\Support\ActingContext;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;

/**
 * Company scoping for aggregate roots.
 *
 * "The company is a boundary, not a filter" is the architecture's first
 * principle, and a boundary that each query has to remember to apply is one
 * that will eventually be forgotten. Any model using this trait is filtered to
 * the acting company automatically, and has its company_id stamped on create.
 *
 * The scope is deliberately hard to remove: withoutCompanyScope() exists, but
 * it is a named method a reviewer can grep for rather than something that
 * happens by omission.
 */
trait BelongsToCompany
{
    public static function bootBelongsToCompany(): void
    {
        static::addGlobalScope('company', function (Builder $builder) {
            $companyId = ActingContext::companyId();

            // No acting company means an unauthenticated or console context.
            // Returning everything there would be the exact failure this scope
            // exists to prevent, so nothing is returned instead.
            if ($companyId === null) {
                if (ActingContext::isConsole()) {
                    return;
                }
                $builder->whereRaw('1 = 0');

                return;
            }

            $builder->where(
                $builder->getModel()->qualifyColumn('company_id'),
                $companyId
            );
        });

        static::creating(function (Model $model) {
            if ($model->getAttribute('company_id') === null) {
                $model->setAttribute('company_id', ActingContext::companyId());
            }
        });
    }

    /**
     * Drop the company filter for this query.
     *
     * For management reporting that legitimately spans both companies, and for
     * console work. Every call site should be able to say which of those it is.
     */
    public function scopeWithoutCompanyScope(Builder $query): Builder
    {
        return $query->withoutGlobalScope('company');
    }

    /**
     * Restrict to a company other than the acting one.
     */
    public function scopeForCompany(Builder $query, int $companyId): Builder
    {
        return $query->withoutGlobalScope('company')
            ->where($query->getModel()->qualifyColumn('company_id'), $companyId);
    }

    public function company()
    {
        return $this->belongsTo(\App\Models\Company::class, 'company_id', 'company_id');
    }
}
