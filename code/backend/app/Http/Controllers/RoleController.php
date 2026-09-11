<?php

namespace App\Http\Controllers;

use App\Models\Role;
use App\Services\UserAdminService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Roles, and what each one opens.
 *
 * A role is the answer to "what does a merchandiser see?", given once instead of
 * per person. The exceptions — this one merchandiser also sees quality — are on
 * the person, not here.
 *
 * Ten roles ship with the system and none of them can be deleted: every
 * permission check in the application is written against their codes, and the
 * database refuses. A client may add their own.
 */
class RoleController extends Controller
{
    public function __construct(private readonly UserAdminService $admin) {}

    public function index(): JsonResponse
    {
        $roles = Role::query()->orderBy('role_id')->get();

        $counts = DB::table('users')
            ->whereNull('deleted_at')
            ->groupBy('role_id')
            ->pluck(DB::raw('COUNT(*)'), 'role_id');

        $grants = DB::table('role_modules as rm')
            ->join('modules as m', 'm.module_id', '=', 'rm.module_id')
            ->where('m.is_active', 1)
            ->get(['rm.role_id', 'rm.module_id', 'm.module_key', 'm.module_name', 'rm.can_read', 'rm.can_write'])
            ->groupBy('role_id');

        $blocked = DB::table('role_screens')
            ->where('is_allowed', 0)
            ->get(['role_id', 'screen_id'])
            ->groupBy('role_id');

        return ApiResponse::ok(
            $roles->map(fn (Role $role) => [
                'role_id' => $role->role_id,
                'role_code' => $role->role_code,
                'role_name' => $role->role_name,
                'description' => $role->description,
                'is_system_role' => (bool) $role->is_system_role,
                'user_count' => (int) ($counts[$role->role_id] ?? 0),
                'modules' => collect($grants[$role->role_id] ?? [])->map(fn ($row) => [
                    'module_id' => (int) $row->module_id,
                    'module_key' => $row->module_key,
                    'module_name' => $row->module_name,
                    'can_read' => (bool) $row->can_read,
                    'can_write' => (bool) $row->can_write,
                ])->values(),
                // Only the screens this role is kept off. Everything else in a
                // module it holds is open, so the common case sends nothing.
                'blocked_screens' => collect($blocked[$role->role_id] ?? [])
                    ->map(fn ($row) => (int) $row->screen_id)->values(),
            ])->values(),
            [
                'modules' => $this->modules(),
                'screens' => $this->screens(),
            ],
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'role_name' => ['required', 'string', 'max:80'],
            'description' => ['nullable', 'string', 'max:255'],
            'permissions' => ['nullable', 'array'],
            'permissions.*.module_id' => ['required', 'integer', 'exists:modules,module_id'],
            'permissions.*.can_read' => ['required', 'boolean'],
            'permissions.*.can_write' => ['required', 'boolean'],
            'screens' => ['nullable', 'array'],
            'screens.*.screen_id' => ['required', 'integer', 'exists:screens,screen_id'],
            'screens.*.is_allowed' => ['required', 'boolean'],
        ]);

        $role = Role::query()->create([
            'role_code' => $this->codeFor($data['role_name']),
            'role_name' => $data['role_name'],
            'description' => $data['description'] ?? null,
            // Added by the client, so removable by the client.
            'is_system_role' => false,
        ]);

        if (($data['permissions'] ?? []) !== []) {
            $this->admin->setRolePermissions($role, $data['permissions']);
        }

        if (($data['screens'] ?? []) !== []) {
            $this->admin->setRoleScreens($role, $data['screens']);
        }

        return response()->json(['data' => $this->detail($role->fresh())], 201);
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $role = Role::query()->findOrFail($id);

        $data = $request->validate([
            'role_name' => ['sometimes', 'string', 'max:80'],
            'description' => ['nullable', 'string', 'max:255'],
            'permissions' => ['nullable', 'array'],
            'permissions.*.module_id' => ['required', 'integer', 'exists:modules,module_id'],
            'permissions.*.can_read' => ['required', 'boolean'],
            'permissions.*.can_write' => ['required', 'boolean'],
            'screens' => ['nullable', 'array'],
            'screens.*.screen_id' => ['required', 'integer', 'exists:screens,screen_id'],
            'screens.*.is_allowed' => ['required', 'boolean'],
        ]);

        // The name and description of a role that ships with the system may be
        // changed — a factory calling merchandising "Marketing" is their
        // business. The code may not: it is what the checks are written against.
        $role->forceFill(array_filter([
            'role_name' => $data['role_name'] ?? null,
            'description' => $data['description'] ?? null,
        ], fn ($v) => $v !== null))->save();

        if (array_key_exists('permissions', $data)) {
            $this->admin->setRolePermissions($role, $data['permissions'] ?? []);
        }

        if (array_key_exists('screens', $data)) {
            $this->admin->setRoleScreens($role, $data['screens'] ?? []);
        }

        return ApiResponse::ok($this->detail($role->fresh()));
    }

    /**
     * Remove a role the client added.
     *
     * The database refuses a system role, and refuses any role somebody is still
     * on — which is the whole check, so there is nothing to repeat here.
     */
    public function destroy(int $id): JsonResponse
    {
        $role = Role::query()->findOrFail($id);
        $role->delete();

        return ApiResponse::ok(['deleted' => true, 'role_id' => $id]);
    }

    /** @return array<int, array<string, mixed>> */
    private function modules(): array
    {
        return DB::table('modules')
            ->where('is_active', 1)
            ->orderBy('sort_order')
            ->get(['module_id', 'module_key', 'module_name', 'base_route'])
            ->map(fn ($row) => [
                'module_id' => (int) $row->module_id,
                'module_key' => $row->module_key,
                'module_name' => $row->module_name,
                'base_route' => $row->base_route,
            ])->all();
    }

    /**
     * Every menu item a permission can point at, in menu order.
     *
     * @return array<int, array<string, mixed>>
     */
    private function screens(): array
    {
        return DB::table('screens as s')
            ->join('modules as m', 'm.module_id', '=', 's.module_id')
            ->where('s.is_active', 1)
            ->where('m.is_active', 1)
            ->orderBy('m.sort_order')
            ->orderBy('s.sort_order')
            ->get(['s.screen_id', 's.module_id', 'm.module_key', 's.route', 's.screen_name', 's.parent_route'])
            ->map(fn ($row) => [
                'screen_id' => (int) $row->screen_id,
                'module_id' => (int) $row->module_id,
                'module_key' => $row->module_key,
                'route' => $row->route,
                'screen_name' => $row->screen_name,
                'parent_route' => $row->parent_route,
            ])->all();
    }

    /** @return array<string, mixed> */
    private function detail(Role $role): array
    {
        $grants = DB::table('role_modules as rm')
            ->join('modules as m', 'm.module_id', '=', 'rm.module_id')
            ->where('rm.role_id', $role->role_id)
            ->get(['rm.module_id', 'm.module_key', 'm.module_name', 'rm.can_read', 'rm.can_write']);

        return [
            'role_id' => $role->role_id,
            'role_code' => $role->role_code,
            'role_name' => $role->role_name,
            'description' => $role->description,
            'is_system_role' => (bool) $role->is_system_role,
            'user_count' => DB::table('users')->where('role_id', $role->role_id)->whereNull('deleted_at')->count(),
            'modules' => $grants->map(fn ($row) => [
                'module_id' => (int) $row->module_id,
                'module_key' => $row->module_key,
                'module_name' => $row->module_name,
                'can_read' => (bool) $row->can_read,
                'can_write' => (bool) $row->can_write,
            ])->values(),
            'blocked_screens' => DB::table('role_screens')
                ->where('role_id', $role->role_id)
                ->where('is_allowed', 0)
                ->pluck('screen_id')
                ->map(fn ($id) => (int) $id)
                ->values(),
        ];
    }

    /**
     * A stable key derived from the name the client typed.
     *
     * Suffixed where it is taken, because two factories will eventually both
     * want a role called "Supervisor" meaning different things.
     */
    private function codeFor(string $name): string
    {
        $base = Str::slug($name, '_') ?: 'role';
        $code = Str::limit($base, 35, '');
        $suffix = 2;

        while (Role::query()->where('role_code', $code)->exists()) {
            $code = Str::limit($base, 32, '').'_'.$suffix++;
        }

        return $code;
    }
}
