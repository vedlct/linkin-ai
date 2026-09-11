<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\UserAdminService;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * The people who use the system.
 *
 * Gated on the administration module, like every other screen is gated on its
 * own — not on a role code checked by name, which is the thing roles exist to
 * stop.
 *
 * Nothing here is company-scoped. A person belongs to companies rather than
 * living inside one, and an administrator of BWSL who could not see the DISL
 * accounts could not tell why somebody was seeing the wrong books.
 */
class UserController extends Controller
{
    public function __construct(private readonly UserAdminService $admin) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:80'],
            'role_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'in:active,inactive,locked,suspended'],
            'company_id' => ['nullable', 'integer'],
            'include_removed' => ['nullable', 'boolean'],
        ]);

        $users = User::query()
            ->with('role:role_id,role_code,role_name')
            ->when(! ($filters['include_removed'] ?? false), fn ($q) => $q->whereNull('deleted_at'))
            ->when($filters['role_id'] ?? null, fn ($q, $v) => $q->where('role_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['company_id'] ?? null, fn ($q, $v) => $q->whereExists(
                fn ($sub) => $sub->select(DB::raw(1))
                    ->from('user_companies')
                    ->whereColumn('user_companies.user_id', 'users.user_id')
                    ->where('user_companies.company_id', $v)
            ))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(
                fn ($inner) => $inner
                    ->where('full_name', 'like', '%'.$v.'%')
                    ->orWhere('email', 'like', '%'.$v.'%')
                    ->orWhere('employee_code', 'like', '%'.$v.'%')
            ))
            ->orderBy('full_name')
            ->get();

        $companies = $this->companiesByUser($users->pluck('user_id')->all());

        return ApiResponse::ok(
            $users->map(fn (User $u) => $this->summary($u, $companies[$u->user_id] ?? []))->values(),
            [
                'total' => $users->count(),
                'locked' => $users->where('status', 'locked')->count(),
                'inactive' => $users->where('status', 'inactive')->count(),
            ],
        );
    }

    public function show(int $id): JsonResponse
    {
        $user = User::query()->with('role')->findOrFail($id);

        return ApiResponse::ok($this->detail($user));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate($this->rules(creating: true));

        $result = $this->admin->create($data);

        return response()->json([
            'data' => $this->detail($result['user']),
            // Shown once, for the administrator to pass on. It is not stored
            // anywhere legible and cannot be asked for again.
            'meta' => array_filter(['temporary_password' => $result['temporary_password']]),
        ], 201);
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $user = User::query()->findOrFail($id);
        $data = $request->validate($this->rules(creating: false, userId: $id));

        return ApiResponse::ok($this->detail($this->admin->update($user, $data)));
    }

    /** Takes somebody off the system without destroying what they did on it. */
    public function destroy(int $id): JsonResponse
    {
        $user = User::query()->findOrFail($id);

        return ApiResponse::ok($this->detail($this->admin->deactivate($user)));
    }

    public function restore(int $id): JsonResponse
    {
        $user = User::query()->findOrFail($id);

        return ApiResponse::ok($this->detail($this->admin->restore($user)));
    }

    public function unlock(int $id): JsonResponse
    {
        $user = User::query()->findOrFail($id);

        return ApiResponse::ok($this->detail($this->admin->unlock($user)));
    }

    public function resetPassword(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            // Left out, the system invents one. Given, it is the
            // administrator's choice and still temporary.
            'password' => ['nullable', 'string', 'min:8', 'max:72'],
        ]);

        $user = User::query()->findOrFail($id);
        $result = $this->admin->resetPassword($user, $data['password'] ?? null);

        return ApiResponse::ok(
            $this->detail($result['user']),
            ['temporary_password' => $result['temporary_password']],
        );
    }

    /** Signs somebody out of every browser they are open in. */
    public function revokeSessions(int $id): JsonResponse
    {
        $user = User::query()->findOrFail($id);

        return ApiResponse::ok(['revoked' => $this->admin->revokeSessions($user)]);
    }

    // ---------------------------------------------------------------- shapes

    /**
     * @return array<string, mixed>
     */
    private function rules(bool $creating, ?int $userId = null): array
    {
        $required = $creating ? 'required' : 'sometimes';

        return [
            'full_name' => [$required, 'string', 'max:120'],
            'email' => [
                $required, 'email', 'max:150',
                Rule::unique('users', 'email')->ignore($userId, 'user_id'),
            ],
            'role_id' => [$required, 'integer', 'exists:roles,role_id'],
            'employee_code' => ['nullable', 'string', 'max:30'],
            'department' => ['nullable', 'string', 'max:80'],
            'designation' => ['nullable', 'string', 'max:80'],
            'phone' => ['nullable', 'string', 'max:30'],
            'status' => ['nullable', 'in:active,inactive,locked,suspended'],
            'password' => ['nullable', 'string', 'min:8', 'max:72'],

            'company_ids' => [$creating ? 'required' : 'sometimes', 'array', 'min:1'],
            'company_ids.*' => ['integer', 'exists:companies,company_id'],
            'default_company_id' => ['nullable', 'integer'],

            'overrides' => ['nullable', 'array'],
            'overrides.*.module_id' => ['required', 'integer', 'exists:modules,module_id'],
            'overrides.*.is_granted' => ['required', 'boolean'],
            'overrides.*.can_write' => ['nullable', 'boolean'],
            'overrides.*.reason' => ['nullable', 'string', 'max:255'],
        ];
    }

    /**
     * @param  array<int, array<string, mixed>>  $companies
     * @return array<string, mixed>
     */
    private function summary(User $user, array $companies): array
    {
        return [
            'user_id' => $user->user_id,
            'employee_code' => $user->employee_code,
            'full_name' => $user->full_name,
            'email' => $user->email,
            'department' => $user->department,
            'designation' => $user->designation,
            'phone' => $user->phone,
            'status' => $user->status,
            'role_id' => $user->role_id,
            'role' => $user->role?->role_name,
            'role_code' => $user->role?->role_code,
            'companies' => $companies,
            'failed_login_count' => $user->failed_login_count,
            'must_change_password' => (bool) $user->must_change_password,
            'last_login_at' => $user->last_login_at?->toDateTimeString(),
            'is_removed' => $user->deleted_at !== null,
            // A screen should not offer an administrator the buttons that would
            // sign them out of their own session.
            'is_you' => $user->user_id === ActingContext::userId(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function detail(User $user): array
    {
        $companies = $this->companiesByUser([$user->user_id])[$user->user_id] ?? [];

        $overrides = DB::table('user_module_overrides as o')
            ->join('modules as m', 'm.module_id', '=', 'o.module_id')
            ->where('o.user_id', $user->user_id)
            ->get(['o.module_id', 'm.module_key', 'm.module_name', 'o.is_granted', 'o.can_write', 'o.reason']);

        return $this->summary($user->loadMissing('role'), $companies) + [
            'overrides' => $overrides->map(fn ($row) => [
                'module_id' => (int) $row->module_id,
                'module_key' => $row->module_key,
                'module_name' => $row->module_name,
                'is_granted' => (bool) $row->is_granted,
                'can_write' => (bool) $row->can_write,
                'reason' => $row->reason,
            ])->values(),
            // What this person can actually open, role and exceptions together.
            // The screen shows it because a list of exceptions is not an answer
            // to "what will they see when they sign in?".
            'effective' => collect($user->modulePermissions())
                ->map(fn ($grant, $key) => [
                    'module_key' => $key,
                    'read' => $grant['read'],
                    'write' => $grant['write'],
                ])->values(),
            'active_sessions' => DB::table('user_sessions')
                ->where('user_id', $user->user_id)
                ->whereNull('revoked_at')
                ->where('expires_at', '>', now())
                ->count(),
        ];
    }

    /**
     * @param  array<int, int>  $userIds
     * @return array<int, array<int, array<string, mixed>>>
     */
    private function companiesByUser(array $userIds): array
    {
        if ($userIds === []) {
            return [];
        }

        return DB::table('user_companies as uc')
            ->join('companies as c', 'c.company_id', '=', 'uc.company_id')
            ->whereIn('uc.user_id', $userIds)
            ->get(['uc.user_id', 'c.company_id', 'c.company_code', 'c.company_name', 'uc.is_default'])
            ->groupBy('user_id')
            ->map(fn ($rows) => $rows->map(fn ($row) => [
                'company_id' => (int) $row->company_id,
                'code' => $row->company_code,
                'name' => $row->company_name,
                'is_default' => (bool) $row->is_default,
            ])->values()->all())
            ->all();
    }
}
