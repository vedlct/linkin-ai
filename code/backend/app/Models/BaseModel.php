<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Base for every model in this application.
 *
 * The database was designed before and independently of Laravel: primary keys
 * are named after their table (user_id, po_id) rather than "id", and several
 * tables have no timestamps at all. Rather than rename 115 tables to suit the
 * framework, each model states its own key and the framework is told to stop
 * guessing.
 *
 * Mass assignment is guarded the other way round from the Laravel default:
 * nothing is fillable unless a model says so, because these tables carry
 * columns — approved_by, budget_id, verdict — that a request must never set
 * directly.
 */
abstract class BaseModel extends Model
{
    /**
     * Keys are unsigned integers of varying width; Eloquent only needs to know
     * they are integers.
     */
    protected $keyType = 'int';

    public $incrementing = true;

    /**
     * Nothing is fillable by default. A model opts in per column.
     */
    protected $guarded = ['*'];

    protected $fillable = [];
}
