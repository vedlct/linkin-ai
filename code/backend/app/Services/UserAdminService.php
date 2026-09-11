<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\Role;
use App\Models\User;
use App\Support\ActingContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * Administering the people who use the system.
 *
 * Three of the rules here are about not locking everybody out, and they are the
 * reason this is a service rather than a controller writing to a table. The
 * database refuses to leave the system without an administrator; this layer
 * refuses the narrower things a database cannot see — that the person doing the
 * administering is not quietly removing their own way back in.
 *
 * Passwords set here are temporary by construction. Somebody else knows them, so
 * they are not yet a secret between the system and the person, and the account
 * is flagged to ask for a new one.
 */
class UserAdminService
{
    /** Long enough that a temporary password is not guessed before it is used. */
    private const TEMPORARY_PASSWORD_LENGTH = 12;

    /**
     * Add a person.
     *
     * @param  array<string, mixed>  $data
     * @return array{user: User, temporary_password: ?string}
     */
    public function create(array $data): array
    {
        $password = $data['password'] ?? null;
        $generated = $password === null;

        if ($generated) {
            $password = $this->temporaryPassword();
        }

        $user = DB::transaction(function () use ($data, $password) {
            // forceFill, not create(): the credential columns are deliberately
            // absent from the model's fillable list so that no request can
            // reach them by naming them. They are written here, from one
            // service, where the value came from Hash::make and nowhere else.
            $user = (new User)->forceFill([
                'employee_code' => $data['employee_code'] ?? null,
                'full_name' => $data['full_name'],
                'email' => mb_strtolower(trim($data['email'])),
                'password_hash' => Hash::make($password),
                'role_id' => $data['role_id'],
                'department' => $data['department'] ?? null,
                'designation' => $data['designation'] ?? null,
                'phone' => $data['phone'] ?? null,
                'status' => $data['status'] ?? 'active',
                'failed_login_count' => 0,
                'password_changed_at' => now(),
                // Somebody else chose it, so it is not yet theirs.
                'must_change_password' => true,
                'created_by' => ActingContext::userId(),
            ]);

            $user->save();

            $this->setCompanies($user, $data['company_ids'] ?? [], $data['default_company_id'] ?? null);
            $this->setOverrides($user, $data['overrides'] ?? []);

            return $user;
        });

        return [
            'user' => $user->fresh(['role']),
            // Returned once, on creation, and never stored anywhere legible.
            'temporary_password' => $generated ? $password : null,
        ];
    }

    /**
     * Change a person's details, role, companies or exceptions.
     *
     * @param  array<string, mixed>  $data
     */
    public function update(User $user, array $data): User
    {
        $this->guardAgainstLockingYourselfOut($user, $data);

        return DB::transaction(function () use ($user, $data) {
            $attributes = array_filter([
                'employee_code' => $data['employee_code'] ?? null,
                'full_name' => $data['full_name'] ?? null,
                'email' => isset($data['email']) ? mb_strtolower(trim($data['email'])) : null,
                'role_id' => $data['role_id'] ?? null,
                'department' => $data['department'] ?? null,
                'designation' => $data['designation'] ?? null,
                'phone' => $data['phone'] ?? null,
                'status' => $data['status'] ?? null,
            ], fn ($value) => $value !== null);

            if ($attributes !== []) {
                $user->forceFill($attributes)->save();
            }

            if (array_key_exists('company_ids', $data)) {
                $this->setCompanies($user, $data['company_ids'], $data['default_company_id'] ?? null);
            }

            if (array_key_exists('overrides', $data)) {
                $this->setOverrides($user, $data['overrides']);
            }

            return $user->fresh(['role']);
        });
    }

    /**
     * Take a person off the system.
     *
     * Soft, always. Every order, sample and status change they ever touched
     * names them, and a hard delete would leave those records pointing at
     * nobody. The database refuses this outright if they are the last
     * administrator.
     */
    public function deactivate(User $user): User
    {
        $this->guardAgainstLockingYourselfOut($user, ['status' => 'inactive']);

        $user->forceFill([
            'status' => 'inactive',
            'deleted_at' => now(),
        ])->save();

        // Being taken off the system should end the sessions already open in
        // somebody's browser, not wait for them to expire.
        $this->revokeSessions($user);

        return $user->fresh();
    }

    public function restore(User $user): User
    {
        $user->forceFill(['status' => 'active', 'deleted_at' => null, 'failed_login_count' => 0])->save();

        return $user->fresh();
    }

    /**
     * Let somebody back in after five wrong passwords.
     *
     * The lock is deliberate and the unlock is deliberately a person's decision:
     * an account that unlocks itself after a few minutes is an account that can
     * be guessed at all night.
     */
    public function unlock(User $user): User
    {
        if ($user->status !== 'locked' && $user->failed_login_count === 0) {
            throw new DomainRuleException(
                'That account is not locked.',
                'not_locked',
            );
        }

        $user->forceFill([
            'status' => $user->status === 'locked' ? 'active' : $user->status,
            'failed_login_count' => 0,
        ])->save();

        return $user->fresh();
    }

    /**
     * Set a password for somebody who has lost theirs.
     *
     * Returned to the administrator once, to pass on, and flagged so the system
     * asks the person for their own at the next sign-in.
     *
     * @return array{user: User, temporary_password: string}
     */
    public function resetPassword(User $user, ?string $password = null): array
    {
        $password ??= $this->temporaryPassword();

        $user->forceFill([
            'password_hash' => Hash::make($password),
            'password_changed_at' => now(),
            'must_change_password' => true,
            'failed_login_count' => 0,
            'status' => $user->status === 'locked' ? 'active' : $user->status,
        ])->save();

        // Their old sessions are no longer theirs to keep.
        $this->revokeSessions($user);

        return ['user' => $user->fresh(), 'temporary_password' => $password];
    }

    /** Sign somebody out everywhere. */
    public function revokeSessions(User $user): int
    {
        return DB::table('user_sessions')
            ->where('user_id', $user->getKey())
            ->whereNull('revoked_at')
            ->update(['revoked_at' => now()]);
    }

    // ---------------------------------------------------------------- roles

    /**
     * What a role opens, and at what level.
     *
     * Replaces the role's whole grant rather than patching it: a permission
     * screen shows every module at once, and saving it should mean what it
     * shows. A module left out of the list is a module the role no longer opens.
     *
     * @param  array<int, array{module_id: int, can_read: bool, can_write: bool}>  $permissions
     */
    public function setRolePermissions(Role $role, array $permissions): Role
    {
        $this->guardAgainstLockingYourselfOutOfAdministration($role, $permissions);

        DB::transaction(function () use ($role, $permissions) {
            DB::table('role_modules')->where('role_id', $role->role_id)->delete();

            $rows = [];

            foreach ($permissions as $permission) {
                $read = (bool) ($permission['can_read'] ?? false);
                $write = (bool) ($permission['can_write'] ?? false);

                // Write without read is not a state a screen can be in.
                if (! $read && ! $write) {
                    continue;
                }

                $rows[] = [
                    'role_id' => $role->role_id,
                    'module_id' => $permission['module_id'],
                    'can_read' => true,
                    'can_write' => $write,
                ];
            }

            if ($rows !== []) {
                DB::table('role_modules')->insert($rows);
            }
        });

        return $role->fresh();
    }

    /**
     * Which menu items a role is kept off.
     *
     * Only refusals are stored. Everything the role's modules open stays open
     * unless it is named here, so a screen added later is visible by default
     * rather than hidden until somebody remembers it.
     *
     * @param  array<int, array{screen_id: int, is_allowed: bool}>  $screens
     */
    public function setRoleScreens(Role $role, array $screens): Role
    {
        DB::transaction(function () use ($role, $screens) {
            DB::table('role_screens')->where('role_id', $role->role_id)->delete();

            $rows = [];

            foreach ($screens as $screen) {
                // An allowance is the default, so recording one would only be
                // a row that says nothing.
                if ((bool) ($screen['is_allowed'] ?? true)) {
                    continue;
                }

                $rows[] = [
                    'role_id' => $role->role_id,
                    'screen_id' => (int) $screen['screen_id'],
                    'is_allowed' => 0,
                    'set_by' => ActingContext::user()?->getKey(),
                ];
            }

            if ($rows !== []) {
                // The database refuses to shut the administrator role out of
                // the administration screens; that refusal surfaces here.
                DB::table('role_screens')->insert($rows);
            }
        });

        return $role->fresh();
    }

    // ---------------------------------------------------------------- pieces

    /**
     * Which companies a person works in.
     *
     * @param  array<int, int>  $companyIds
     */
    private function setCompanies(User $user, array $companyIds, ?int $defaultCompanyId): void
    {
        $companyIds = array_values(array_unique(array_map('intval', $companyIds)));

        if ($companyIds === []) {
            throw new DomainRuleException(
                'Choose at least one company. Somebody who belongs to neither cannot see anything at all.',
                'no_company',
            );
        }

        $default = in_array((int) $defaultCompanyId, $companyIds, true)
            ? (int) $defaultCompanyId
            : $companyIds[0];

        DB::table('user_companies')->where('user_id', $user->getKey())->delete();

        DB::table('user_companies')->insert(array_map(fn ($id) => [
            'user_id' => $user->getKey(),
            'company_id' => $id,
            'is_default' => $id === $default ? 1 : 0,
        ], $companyIds));
    }

    /**
     * The exceptions to a person's role.
     *
     * @param  array<int, array{module_id: int, is_granted: bool, can_write?: bool, reason?: string}>  $overrides
     */
    private function setOverrides(User $user, array $overrides): void
    {
        DB::table('user_module_overrides')->where('user_id', $user->getKey())->delete();

        $rows = [];

        foreach ($overrides as $override) {
            $rows[] = [
                'user_id' => $user->getKey(),
                'module_id' => $override['module_id'],
                'is_granted' => (bool) ($override['is_granted'] ?? true),
                'can_write' => (bool) ($override['can_write'] ?? false),
                'reason' => $override['reason'] ?? null,
                'granted_by' => ActingContext::userId(),
                'granted_at' => now(),
            ];
        }

        if ($rows !== []) {
            DB::table('user_module_overrides')->insert($rows);
        }
    }

    /**
     * A temporary password somebody has to read aloud or type from a note.
     *
     * No l, I, 1, O or 0: the point of the thing is that it is passed from one
     * person to another, and a character pair nobody can tell apart turns a
     * two-minute handover into a support call.
     */
    private function temporaryPassword(): string
    {
        $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
        $password = '';

        for ($i = 0; $i < self::TEMPORARY_PASSWORD_LENGTH; $i++) {
            $password .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }

        return $password;
    }

    /**
     * Refuse the changes that would take away the administrator's own way back.
     *
     * The database already refuses to leave the system with no administrator at
     * all. This is the narrower case it cannot see: one administrator of
     * several, removing their own access by accident while editing their own
     * record. They are told rather than stopped from ever doing it — another
     * administrator can.
     *
     * @param  array<string, mixed>  $data
     */
    private function guardAgainstLockingYourselfOut(User $user, array $data): void
    {
        if ($user->getKey() !== ActingContext::userId()) {
            return;
        }

        if (isset($data['status']) && $data['status'] !== 'active') {
            throw new DomainRuleException(
                'That is your own account. Ask another administrator to deactivate it, '
                .'or you will be signed out with no way back in.',
                'cannot_deactivate_yourself',
            );
        }

        if (isset($data['role_id']) && (int) $data['role_id'] !== (int) $user->role_id) {
            $adminRole = Role::query()->where('role_code', 'super_admin')->value('role_id');

            if ((int) $user->role_id === (int) $adminRole) {
                throw new DomainRuleException(
                    'That is your own account, and the change takes away your administrator role. '
                    .'Ask another administrator to make the change.',
                    'cannot_demote_yourself',
                );
            }
        }
    }

    /**
     * Refuse to take administration away from the role that administers.
     *
     * @param  array<int, array{module_id: int, can_read?: bool, can_write?: bool}>  $permissions
     */
    private function guardAgainstLockingYourselfOutOfAdministration(Role $role, array $permissions): void
    {
        if ($role->role_code !== 'super_admin') {
            return;
        }

        $adminModule = DB::table('modules')->where('module_key', 'admin')->value('module_id');

        foreach ($permissions as $permission) {
            if ((int) $permission['module_id'] === (int) $adminModule
                && ($permission['can_read'] ?? false)
                && ($permission['can_write'] ?? false)) {
                return;
            }
        }

        throw new DomainRuleException(
            'The administrator role has to keep the Administration module. Without it nobody can '
            .'reach this screen to put it back.',
            'admin_needs_administration',
        );
    }
}
