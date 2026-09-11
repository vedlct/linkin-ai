<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\User;
use App\Models\UserSession;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * Signing in, switching company, and signing out.
 *
 * Tokens are random strings the server never stores; only their SHA-256 goes
 * into user_sessions. Issuing a token and revoking one are therefore both
 * writes to that table, and a stolen database yields nothing replayable.
 */
class AuthService
{
    /** Sessions last this long before the caller must sign in again. */
    private const ACCESS_TTL_HOURS = 12;

    private const REFRESH_TTL_DAYS = 30;

    /** Consecutive failures before the account is locked. */
    private const MAX_FAILED_LOGINS = 5;

    /**
     * @return array{user: User, session: UserSession, access_token: string, refresh_token: string}
     */
    public function login(string $email, string $password, ?int $companyId, ?string $ip, ?string $userAgent): array
    {
        $user = User::query()->where('email', $email)->first();

        // The same message whichever half is wrong, so the endpoint cannot be
        // used to find out which addresses have accounts.
        $invalid = fn () => throw new DomainRuleException(
            'Those sign-in details were not recognised.',
            'invalid_credentials',
            401
        );

        if (! $user) {
            $invalid();
        }

        if ($user->isLocked()) {
            throw new DomainRuleException(
                'This account is locked. An administrator must unlock it.',
                'account_locked',
                403
            );
        }

        if (! $user->isActive()) {
            throw new DomainRuleException(
                'This account is no longer active.',
                'account_unavailable',
                403
            );
        }

        if (! Hash::check($password, $user->password_hash)) {
            $failed = $user->failed_login_count + 1;
            $user->forceFill([
                'failed_login_count' => $failed,
                'status' => $failed >= self::MAX_FAILED_LOGINS ? 'locked' : $user->status,
            ])->save();

            $invalid();
        }

        $companyId = $this->resolveCompany($user, $companyId);

        $accessToken = Str::random(64);
        $refreshToken = Str::random(64);

        $session = DB::transaction(function () use ($user, $companyId, $accessToken, $refreshToken, $ip, $userAgent) {
            $user->forceFill([
                'failed_login_count' => 0,
                'last_login_at' => now(),
            ])->save();

            return UserSession::create([
                'user_id' => $user->getKey(),
                'active_company_id' => $companyId,
                'access_token_hash' => UserSession::hashToken($accessToken),
                'refresh_token_hash' => UserSession::hashToken($refreshToken),
                'issued_at' => now(),
                'expires_at' => now()->addHours(self::ACCESS_TTL_HOURS),
                'last_seen_at' => now(),
                'ip_address' => $ip,
                'user_agent' => Str::limit((string) $userAgent, 250, ''),
            ]);
        });

        return [
            'user' => $user,
            'session' => $session,
            'access_token' => $accessToken,
            'refresh_token' => $refreshToken,
        ];
    }

    /**
     * Move an existing session into the user's other company.
     *
     * The session is updated rather than replaced, so the caller keeps their
     * token — switching company is not signing in again.
     */
    public function switchCompany(UserSession $session, User $user, int $companyId): UserSession
    {
        if (! $user->canActIn($companyId)) {
            throw new DomainRuleException(
                'You do not hold access to that company.',
                'company_forbidden',
                403
            );
        }

        $session->forceFill(['active_company_id' => $companyId])->save();

        return $session->refresh();
    }

    /**
     * Exchange a refresh token for a new access token.
     */
    public function refresh(string $refreshToken, ?string $ip): array
    {
        $session = UserSession::query()
            ->where('refresh_token_hash', UserSession::hashToken($refreshToken))
            ->first();

        if (! $session || $session->revoked_at !== null) {
            throw new DomainRuleException(
                'That refresh token is no longer valid. Sign in again.',
                'invalid_token',
                401
            );
        }

        if ($session->issued_at?->addDays(self::REFRESH_TTL_DAYS)->isPast()) {
            throw new DomainRuleException(
                'This session is too old to refresh. Sign in again.',
                'session_expired',
                401
            );
        }

        $accessToken = Str::random(64);

        $session->forceFill([
            'access_token_hash' => UserSession::hashToken($accessToken),
            'expires_at' => now()->addHours(self::ACCESS_TTL_HOURS),
            'last_seen_at' => now(),
            'ip_address' => $ip,
        ])->save();

        return ['session' => $session, 'access_token' => $accessToken];
    }

    /**
     * Somebody changing their own password.
     *
     * Their current one is asked for even though they are already signed in:
     * the person at the keyboard is not necessarily the person who signed in,
     * and an unattended screen should not be enough to take an account over.
     *
     * Every other session is dropped. A password is usually changed because
     * somebody else may know the old one, and a session opened with it would
     * otherwise outlive the change by up to thirty days.
     */
    public function changePassword(User $user, string $current, string $replacement, ?UserSession $keep = null): void
    {
        if (! Hash::check($current, $user->password_hash)) {
            throw new DomainRuleException(
                'That is not your current password.',
                'invalid_credentials',
                422
            );
        }

        if (Hash::check($replacement, $user->password_hash)) {
            throw new DomainRuleException(
                'Choose a password you have not been using.',
                'password_unchanged',
                422
            );
        }

        DB::transaction(function () use ($user, $replacement, $keep) {
            $user->forceFill([
                'password_hash' => Hash::make($replacement),
                'password_changed_at' => now(),
                // Whatever an administrator handed them has now been replaced.
                'must_change_password' => false,
                'failed_login_count' => 0,
            ])->save();

            UserSession::query()
                ->where('user_id', $user->getKey())
                ->whereNull('revoked_at')
                ->when($keep, fn ($q) => $q->where('session_id', '!=', $keep->getKey()))
                ->update(['revoked_at' => now()]);
        });
    }

    /**
     * Revoke one session, leaving the user's other sessions alone.
     */
    public function logout(UserSession $session): void
    {
        $session->forceFill(['revoked_at' => now()])->save();
    }

    private function resolveCompany(User $user, ?int $requested): int
    {
        if ($requested !== null) {
            if (! $user->canActIn($requested)) {
                throw new DomainRuleException(
                    'You do not hold access to that company.',
                    'company_forbidden',
                    403
                );
            }

            return $requested;
        }

        $default = $user->defaultCompanyId();

        if ($default === null) {
            throw new DomainRuleException(
                'This account is not attached to any company. An administrator must grant one.',
                'no_company',
                403
            );
        }

        return $default;
    }
}
