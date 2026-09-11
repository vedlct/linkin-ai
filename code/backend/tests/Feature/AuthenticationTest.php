<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserSession;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class AuthenticationTest extends TestCase
{
    public function test_a_user_can_sign_in_and_receives_their_permissions(): void
    {
        ['token' => $token] = $this->signIn('merch@linkin.ai');

        $response = $this->getJson('/api/v1/auth/me', $this->as($token));

        $response->assertOk()
            ->assertJsonPath('data.email', 'merch@linkin.ai')
            ->assertJsonPath('data.role.code', 'merchandising_user');

        $permissions = $response->json('data.permissions');

        $this->assertArrayHasKey('merchandise', $permissions);
        $this->assertTrue($permissions['merchandise']['write']);
        $this->assertArrayNotHasKey(
            'budget',
            $permissions,
            'A merchandiser must not be given the budget module.'
        );
    }

    public function test_the_wrong_password_is_refused_without_revealing_which_half_was_wrong(): void
    {
        $user = User::query()->where('email', 'merch@linkin.ai')->firstOrFail();
        $user->forceFill(['password_hash' => Hash::make(self::PASSWORD), 'status' => 'active'])->save();

        $wrongPassword = $this->postJson('/api/v1/auth/login', [
            'email' => 'merch@linkin.ai',
            'password' => 'not-the-password',
        ]);

        $unknownAddress = $this->postJson('/api/v1/auth/login', [
            'email' => 'nobody@linkin.ai',
            'password' => 'not-the-password',
        ]);

        $this->assertRefused($wrongPassword, 'invalid_credentials', 'A wrong password must be refused.');
        $this->assertSame(
            $wrongPassword->json('error.message'),
            $unknownAddress->json('error.message'),
            'The message must not reveal whether the address has an account.'
        );
    }

    public function test_repeated_failures_lock_the_account(): void
    {
        // Its own user: locking a demo account would lock it for every test
        // that runs after this one.
        $email = 'lockout-'.strtolower($this->unique()).'@linkin.ai';

        DB::table('users')->insert([
            'employee_code' => 'LOCK-'.$this->unique(),
            'full_name' => 'Lockout Subject',
            'email' => $email,
            'password_hash' => Hash::make(self::PASSWORD),
            'role_id' => DB::table('roles')->where('role_code', 'store_user')->value('role_id'),
            'status' => 'active',
            'failed_login_count' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        for ($attempt = 1; $attempt <= 5; $attempt++) {
            $this->postJson('/api/v1/auth/login', ['email' => $email, 'password' => 'wrong']);
        }

        $response = $this->postJson('/api/v1/auth/login', [
            'email' => $email,
            'password' => self::PASSWORD,
        ]);

        $this->assertRefused(
            $response,
            'account_locked',
            'Five consecutive failures must lock the account, even against the right password.'
        );
    }

    public function test_an_endpoint_cannot_be_reached_without_a_token(): void
    {
        $this->assertRefused(
            $this->getJson('/api/v1/auth/me'),
            'unauthenticated',
            'No token means no access.'
        );

        $this->assertRefused(
            $this->getJson('/api/v1/auth/me', $this->as('made-up-token')),
            'invalid_token',
            'An unrecognised token must not be accepted.'
        );
    }

    public function test_only_a_digest_of_the_token_is_stored(): void
    {
        ['token' => $token] = $this->signIn('merch@linkin.ai');

        $this->assertDatabaseMissing('user_sessions', ['access_token_hash' => $token]);
        $this->assertDatabaseHas('user_sessions', [
            'access_token_hash' => UserSession::hashToken($token),
        ]);
    }

    public function test_signing_out_revokes_that_session_and_leaves_others_alone(): void
    {
        ['token' => $laptop] = $this->signIn('merch@linkin.ai');
        ['token' => $phone] = $this->signIn('merch@linkin.ai');

        $this->postJson('/api/v1/auth/logout', [], $this->as($laptop))->assertOk();

        $this->assertRefused(
            $this->getJson('/api/v1/auth/me', $this->as($laptop)),
            'invalid_token',
            'The session that signed out must stop working.'
        );

        $this->getJson('/api/v1/auth/me', $this->as($phone))
            ->assertOk('Signing out on one device must not sign the user out everywhere.');
    }

    public function test_a_refresh_token_buys_a_new_access_token(): void
    {
        $login = $this->postJson('/api/v1/auth/login', [
            'email' => 'merch@linkin.ai',
            'password' => $this->preparePassword('merch@linkin.ai'),
        ]);

        $refreshed = $this->postJson('/api/v1/auth/refresh', [
            'refresh_token' => $login->json('data.refresh_token'),
        ]);

        $refreshed->assertOk();

        $newToken = $refreshed->json('data.access_token');
        $this->assertNotSame($login->json('data.access_token'), $newToken);

        $this->getJson('/api/v1/auth/me', $this->as($newToken))->assertOk();
    }

    private function preparePassword(string $email): string
    {
        User::query()->where('email', $email)->firstOrFail()
            ->forceFill(['password_hash' => Hash::make(self::PASSWORD), 'status' => 'active'])
            ->save();

        return self::PASSWORD;
    }
}
