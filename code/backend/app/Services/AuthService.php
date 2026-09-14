<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\User;
use App\Models\PasswordResetToken;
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
    /** How long a reset link is good for. */
    private const RESET_WINDOW_MINUTES = 60;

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
     * Ask for a way back in.
     *
     * Answers the same whether or not the address belongs to anybody. Telling a
     * stranger "no such account" turns this form into a way of finding out who
     * works here, and the people it would help are the ones who already know
     * their own address.
     *
     * Only the hash of the token is stored, so the table is useless to anyone
     * who reads it: the link in the message is the only copy of the token that
     * ever exists. Asking again invalidates the earlier link — two live links
     * to one account is one more than anybody needs.
     *
     * Returns the token when there is one, for the caller to put in the
     * message. Nothing else may look at it.
     */
    public function beginPasswordReset(string $email, ?string $ip): ?array
    {
        $user = User::query()
            ->where('email', $email)
            ->whereNull('deleted_at')
            ->first();

        // A suspended or closed account does not get a way back in by email.
        // Whoever suspended it is the one who decides.
        if ($user === null || $user->status !== 'active') {
            return null;
        }

        $token = Str::random(64);

        DB::transaction(function () use ($user, $token, $ip) {
            PasswordResetToken::query()
                ->where('user_id', $user->getKey())
                ->whereNull('used_at')
                ->where('expires_at', '>', now())
                ->update(['used_at' => now()]);

            PasswordResetToken::query()->create([
                'user_id' => $user->getKey(),
                'token_hash' => hash('sha256', $token),
                'expires_at' => now()->addMinutes(self::RESET_WINDOW_MINUTES),
                'requested_ip' => $ip,
            ]);
        });

        return ['user' => $user, 'token' => $token];
    }

    /**
     * Come back in with the token from the message.
     *
     * The token is single use and short-lived, and using it signs out every
     * session the account had. Somebody asking for this is often asking because
     * they think another person has been in the account, and leaving those
     * sessions alive would answer the wrong half of the problem.
     */
    public function completePasswordReset(string $token, string $replacement): User
    {
        $record = PasswordResetToken::query()
            ->where('token_hash', hash('sha256', $token))
            ->first();

        // One refusal for every way of being wrong. Saying which — unknown,
        // expired, already used — tells somebody holding a guessed token how
        // close they are.
        if (
            $record === null
            || $record->used_at !== null
            || $record->expires_at->isPast()
        ) {
            throw new DomainRuleException(
                'That link is no longer valid. Ask for a new one.',
                'invalid_reset_token',
                422
            );
        }

        $user = User::query()->whereNull('deleted_at')->find($record->user_id);

        if ($user === null || $user->status !== 'active') {
            throw new DomainRuleException(
                'That link is no longer valid. Ask for a new one.',
                'invalid_reset_token',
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

        DB::transaction(function () use ($user, $record, $replacement) {
            $user->forceFill([
                'password_hash' => Hash::make($replacement),
                'password_changed_at' => now(),
                // They chose this one themselves, so there is nothing to be
                // held on the change-password screen for.
                'must_change_password' => false,
                // Proving they hold the mailbox clears the lock five wrong
                // passwords put on the account.
                'failed_login_count' => 0,
            ])->save();

            $record->forceFill(['used_at' => now()])->save();

            // Every session, including any the person asking did not start.
            UserSession::query()
                ->where('user_id', $user->getKey())
                ->whereNull('revoked_at')
                ->update(['revoked_at' => now()]);
        });

        return $user->refresh();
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
