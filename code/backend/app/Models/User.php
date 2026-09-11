<?php

namespace App\Models;

use Illuminate\Contracts\Auth\Authenticatable as AuthenticatableContract;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Foundation\Auth\User as Authenticatable;

/**
 * A named person who may sign in.
 *
 * Three departures from the Laravel default, all of them the schema's:
 *   - the key is user_id, not id
 *   - the password lives in password_hash, not password
 *   - authorisation is a role's modules plus per-user overrides, rather than
 *     abilities on the user
 *
 * Users are archived rather than deleted, so that records created by someone
 * who has left stay attributable to them.
 */
class User extends Authenticatable implements AuthenticatableContract
{
    use SoftDeletes;

    protected $table = 'users';

    protected $primaryKey = 'user_id';

    protected $keyType = 'int';

    public const DELETED_AT = 'deleted_at';

    protected $guarded = ['*'];

    protected $fillable = [
        'employee_code', 'full_name', 'email', 'department',
        'designation', 'phone', 'avatar_url',
        // Set when an administrator adds somebody. The credential columns are
        // not here — those are written by forceFill from one service, so a
        // request can never reach them by naming them.
        'role_id', 'status', 'created_by',
    ];

    protected $hidden = ['password_hash'];

    protected function casts(): array
    {
        return [
            'last_login_at' => 'datetime',
            'password_changed_at' => 'datetime',
            'deleted_at' => 'datetime',
        ];
    }

    /**
     * Tell the framework where the password actually lives.
     */
    public function getAuthPassword(): string
    {
        return $this->password_hash;
    }

    public function role()
    {
        return $this->belongsTo(Role::class, 'role_id', 'role_id');
    }

    public function companies()
    {
        return $this->belongsToMany(Company::class, 'user_companies', 'user_id', 'company_id')
            ->withPivot(['is_default', 'role_id']);
    }

    public function sessions()
    {
        return $this->hasMany(UserSession::class, 'user_id', 'user_id');
    }

    public function isActive(): bool
    {
        return $this->status === 'active' && $this->deleted_at === null;
    }

    public function isLocked(): bool
    {
        return $this->status === 'locked';
    }

    /**
     * May this user act in the given company?
     */
    public function canActIn(int $companyId): bool
    {
        return $this->companies()
            ->where('user_companies.company_id', $companyId)
            ->exists();
    }

    public function defaultCompanyId(): ?int
    {
        $company = $this->companies()
            ->orderByDesc('user_companies.is_default')
            ->first();

        return $company?->company_id;
    }

    /**
     * Module permissions: the role's grants, with any per-user override applied
     * on top.
     *
     * Returns [module_key => ['read' => bool, 'write' => bool]].
     *
     * An override that revokes access wins over the role, which is what makes
     * it useful for taking something away as well as granting it.
     */
    public function modulePermissions(): array
    {
        $permissions = [];

        $roleModules = \Illuminate\Support\Facades\DB::table('role_modules as rm')
            ->join('modules as m', 'm.module_id', '=', 'rm.module_id')
            ->where('rm.role_id', $this->role_id)
            ->where('m.is_active', 1)
            ->get(['m.module_key', 'rm.can_read', 'rm.can_write']);

        foreach ($roleModules as $row) {
            $permissions[$row->module_key] = [
                'read' => (bool) $row->can_read,
                'write' => (bool) $row->can_write,
            ];
        }

        $overrides = \Illuminate\Support\Facades\DB::table('user_module_overrides as o')
            ->join('modules as m', 'm.module_id', '=', 'o.module_id')
            ->where('o.user_id', $this->getKey())
            ->get(['m.module_key', 'o.is_granted', 'o.can_write']);

        foreach ($overrides as $row) {
            if (! $row->is_granted) {
                unset($permissions[$row->module_key]);

                continue;
            }

            // A grant is not always both. Letting the QC manager see the
            // merchandise module without letting him move an order is the
            // request this exists for.
            $permissions[$row->module_key] = [
                'read' => true,
                'write' => (bool) $row->can_write,
            ];
        }

        return $permissions;
    }

    /**
     * The menu items this person may open, as routes.
     *
     * A screen is open when its module is open to them and their role is not
     * kept off that particular screen. The interface draws its menu from this,
     * so a route missing here is a menu item they never see.
     *
     * @return array<int, string>
     */
    public function allowedScreenRoutes(): array
    {
        $modules = array_keys(array_filter(
            $this->modulePermissions(),
            fn ($access) => (bool) ($access['read'] ?? false)
        ));

        if ($modules === []) {
            return [];
        }

        $blocked = \Illuminate\Support\Facades\DB::table('role_screens')
            ->where('role_id', $this->role_id)
            ->where('is_allowed', 0)
            ->pluck('screen_id')
            ->all();

        return \Illuminate\Support\Facades\DB::table('screens as s')
            ->join('modules as m', 'm.module_id', '=', 's.module_id')
            ->where('s.is_active', 1)
            ->whereIn('m.module_key', $modules)
            ->when($blocked !== [], fn ($q) => $q->whereNotIn('s.screen_id', $blocked))
            ->orderBy('m.sort_order')
            ->orderBy('s.sort_order')
            ->pluck('s.route')
            ->all();
    }

    public function canReadModule(string $moduleKey): bool
    {
        return (bool) ($this->modulePermissions()[$moduleKey]['read'] ?? false);
    }

    public function canWriteModule(string $moduleKey): bool
    {
        return (bool) ($this->modulePermissions()[$moduleKey]['write'] ?? false);
    }
}
