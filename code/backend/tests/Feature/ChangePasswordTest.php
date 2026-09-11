<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Replacing the password an administrator handed you.
 *
 * The administration screens issue a temporary password and mark the account
 * as still holding one. That mark means nothing unless there is a way to clear
 * it and the way clears it — which is what these tests hold in place.
 */
class ChangePasswordTest extends TestCase
{
    private const NEW_PASSWORD = 'Sweater-2026-knit';

    public function test_somebody_can_change_their_own_password(): void
    {
        ['token' => $token, 'user' => $user] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->postJson('/api/v1/auth/change-password', [
            'current_password' => self::PASSWORD,
            'password' => self::NEW_PASSWORD,
            'password_confirmation' => self::NEW_PASSWORD,
        ], $this->as($token))->assertOk();

        // The old one no longer works and the new one does.
        $this->postJson('/api/v1/auth/login', [
            'email' => $user->email,
            'password' => self::PASSWORD,
        ])->assertStatus(401);

        $this->postJson('/api/v1/auth/login', [
            'email' => $user->email,
            'password' => self::NEW_PASSWORD,
        ])->assertOk();
    }

    public function test_the_current_password_has_to_be_right(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $response = $this->postJson('/api/v1/auth/change-password', [
            'current_password' => 'not-the-one',
            'password' => self::NEW_PASSWORD,
            'password_confirmation' => self::NEW_PASSWORD,
        ], $this->as($token));

        $this->assertRefused(
            $response,
            'invalid_credentials',
            'An unattended signed-in screen must not be enough to take the account over.'
        );
    }

    public function test_changing_it_clears_the_temporary_password_mark(): void
    {
        ['token' => $token, 'user' => $user] = $this->signIn('admin@linkin.ai', companyId: 1);

        DB::table('users')->where('user_id', $user->getKey())
            ->update(['must_change_password' => 1]);

        $this->postJson('/api/v1/auth/change-password', [
            'current_password' => self::PASSWORD,
            'password' => self::NEW_PASSWORD,
            'password_confirmation' => self::NEW_PASSWORD,
        ], $this->as($token))->assertOk()
            ->assertJsonPath('data.must_change_password', false);
    }

    public function test_the_new_password_cannot_be_the_old_one(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $response = $this->postJson('/api/v1/auth/change-password', [
            'current_password' => self::PASSWORD,
            'password' => self::PASSWORD,
            'password_confirmation' => self::PASSWORD,
        ], $this->as($token));

        $this->assertRefused(
            $response,
            'password_unchanged',
            'Being made to change a password and keeping the same one is not a change.'
        );
    }

    public function test_changing_it_signs_out_every_other_session(): void
    {
        // Two sessions, as somebody signed in on the floor terminal and on
        // their own machine.
        ['token' => $other] = $this->signIn('admin@linkin.ai', companyId: 1);
        ['token' => $mine] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->postJson('/api/v1/auth/change-password', [
            'current_password' => self::PASSWORD,
            'password' => self::NEW_PASSWORD,
            'password_confirmation' => self::NEW_PASSWORD,
        ], $this->as($mine))->assertOk();

        $this->getJson('/api/v1/auth/me', $this->as($mine))->assertOk();

        $this->getJson('/api/v1/auth/me', $this->as($other))->assertStatus(401);
    }

    public function test_a_short_password_is_refused(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->postJson('/api/v1/auth/change-password', [
            'current_password' => self::PASSWORD,
            'password' => 'short',
            'password_confirmation' => 'short',
        ], $this->as($token))->assertStatus(422);
    }
}
