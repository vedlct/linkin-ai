<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Administering the people who use the system.
 *
 * The tests that matter here are the refusals. Anybody can write a screen that
 * adds a user; what decides whether a client can be left alone with it is
 * whether it stops them removing their own way back in — and this system has
 * already been locked out once, when an account locked itself at five wrong
 * passwords and nothing could unlock it.
 */
class UserAdministrationTest extends TestCase
{
    private string $token;

    private int $adminRole;

    private int $merchRole;

    private int $companyId;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('admin@linkin.ai', companyId: 1);

        $this->adminRole = DB::table('roles')->where('role_code', 'super_admin')->value('role_id');
        $this->merchRole = DB::table('roles')->where('role_code', 'merchandising_user')->value('role_id');
        $this->companyId = DB::table('companies')->orderBy('company_id')->value('company_id');
    }

    // ---------------------------------------------------------------- people

    public function test_an_administrator_can_add_somebody(): void
    {
        $email = 'starter-'.mb_strtolower($this->unique()).'@bestwool.test';

        $response = $this->postJson('/api/v1/users', [
            'full_name' => 'New Merchandiser',
            'email' => $email,
            'role_id' => $this->merchRole,
            'department' => 'Merchandising',
            'company_ids' => [$this->companyId],
        ], $this->as($this->token));

        $response->assertCreated()
            ->assertJsonPath('data.email', $email)
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.must_change_password', true);

        $this->assertNotEmpty(
            $response->json('meta.temporary_password'),
            'The administrator has to be given something to pass on, once, at the moment they create the account.'
        );

        $this->assertSame(
            1,
            DB::table('user_companies')->where('user_id', $response->json('data.user_id'))->count(),
            'Somebody who belongs to no company can see nothing at all.'
        );
    }

    public function test_a_password_somebody_else_chose_is_temporary(): void
    {
        $user = $this->makeUser();

        $response = $this->postJson("/api/v1/users/{$user}/reset-password", [], $this->as($this->token))
            ->assertOk();

        $this->assertNotEmpty($response->json('meta.temporary_password'));

        $this->assertSame(
            1,
            (int) DB::table('users')->where('user_id', $user)->value('must_change_password'),
            'Somebody else knows it, so it is not yet a secret between the system and the person.'
        );
    }

    public function test_resetting_a_password_signs_the_person_out_everywhere(): void
    {
        $user = $this->makeUser();

        DB::table('user_sessions')->insert([
            'user_id' => $user,
            'active_company_id' => $this->companyId,
            'access_token_hash' => hash('sha256', 'a'.$this->unique()),
            'refresh_token_hash' => hash('sha256', 'r'.$this->unique()),
            'issued_at' => now(),
            'expires_at' => now()->addDay(),
        ]);

        $this->postJson("/api/v1/users/{$user}/reset-password", [], $this->as($this->token))->assertOk();

        $this->assertSame(
            0,
            DB::table('user_sessions')->where('user_id', $user)->whereNull('revoked_at')->count(),
            'A session opened with the old password is not theirs to keep.'
        );
    }

    public function test_a_locked_account_can_be_let_back_in(): void
    {
        $user = $this->makeUser();

        DB::table('users')->where('user_id', $user)->update(['status' => 'locked', 'failed_login_count' => 5]);

        $this->postJson("/api/v1/users/{$user}/unlock", [], $this->as($this->token))
            ->assertOk()
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.failed_login_count', 0);
    }

    public function test_removing_somebody_keeps_what_they_did(): void
    {
        $user = $this->makeUser();

        $this->deleteJson("/api/v1/users/{$user}", [], $this->as($this->token))->assertOk();

        $row = DB::table('users')->where('user_id', $user)->first();

        $this->assertNotNull($row, 'Every order and sample they touched names them; a hard delete orphans all of it.');
        $this->assertNotNull($row->deleted_at);
        $this->assertSame('inactive', $row->status);
    }

    // ---------------------------------------------------------------- refusals

    public function test_an_administrator_cannot_deactivate_themselves(): void
    {
        $me = DB::table('users')->where('email', 'admin@linkin.ai')->value('user_id');

        $this->assertRefused(
            $this->deleteJson("/api/v1/users/{$me}", [], $this->as($this->token)),
            'cannot_deactivate_yourself',
            'Signing yourself out with no way back in is the mistake this exists to prevent.'
        );
    }

    public function test_an_administrator_cannot_demote_themselves(): void
    {
        $me = DB::table('users')->where('email', 'admin@linkin.ai')->value('user_id');

        $this->assertRefused(
            $this->putJson("/api/v1/users/{$me}", ['role_id' => $this->merchRole], $this->as($this->token)),
            'cannot_demote_yourself',
            'Another administrator can make the change; doing it to yourself closes the door behind you.'
        );
    }

    public function test_the_last_administrator_cannot_be_removed(): void
    {
        // Every administrator but one, taken off the system.
        $admins = DB::table('users')
            ->where('role_id', $this->adminRole)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->pluck('user_id');

        $survivor = $this->makeUser(roleId: $this->adminRole);

        foreach ($admins as $id) {
            DB::table('users')->where('user_id', $id)->update(['status' => 'inactive']);
        }

        try {
            DB::table('users')->where('user_id', $survivor)->update(['status' => 'inactive']);
            $this->fail('Removing the last administrator locks everybody out of the thing that could put it right.');
        } catch (\Illuminate\Database\QueryException $e) {
            $this->assertStringContainsString('last administrator', $e->getMessage());
        } finally {
            foreach ($admins as $id) {
                DB::table('users')->where('user_id', $id)->update(['status' => 'active']);
            }
        }
    }

    public function test_a_role_that_ships_with_the_system_cannot_be_deleted(): void
    {
        $this->assertRefused(
            $this->deleteJson("/api/v1/roles/{$this->merchRole}", [], $this->as($this->token)),
            'rule_violation',
            'Every permission check in the application is written against these codes.'
        );
    }

    public function test_the_administrator_role_cannot_give_up_administration(): void
    {
        $dashboard = DB::table('modules')->where('module_key', 'dashboard')->value('module_id');

        $this->assertRefused(
            $this->putJson("/api/v1/roles/{$this->adminRole}", [
                'permissions' => [
                    ['module_id' => $dashboard, 'can_read' => true, 'can_write' => true],
                ],
            ], $this->as($this->token)),
            'admin_needs_administration',
            'Without the module nobody can reach this screen to put it back.'
        );
    }

    // ---------------------------------------------------------------- roles

    public function test_a_client_can_add_a_role_and_say_what_it_opens(): void
    {
        $sample = DB::table('modules')->where('module_key', 'sample')->value('module_id');
        $name = 'Sample Room '.$this->unique();

        $created = $this->postJson('/api/v1/roles', [
            'role_name' => $name,
            'description' => 'Makes the samples, sees nothing else',
            'permissions' => [
                ['module_id' => $sample, 'can_read' => true, 'can_write' => true],
            ],
        ], $this->as($this->token))->assertCreated();

        $roleId = $created->json('data.role_id');

        $this->assertFalse($created->json('data.is_system_role'), 'Added by the client, so removable by them.');
        $this->assertCount(1, $created->json('data.modules'));

        // And it can be taken away again while nobody is on it.
        $this->deleteJson("/api/v1/roles/{$roleId}", [], $this->as($this->token))->assertOk();
    }

    public function test_a_role_with_people_on_it_cannot_be_deleted(): void
    {
        $sample = DB::table('modules')->where('module_key', 'sample')->value('module_id');

        $roleId = $this->postJson('/api/v1/roles', [
            'role_name' => 'Temporary '.$this->unique(),
            'permissions' => [['module_id' => $sample, 'can_read' => true, 'can_write' => false]],
        ], $this->as($this->token))->assertCreated()->json('data.role_id');

        $this->makeUser(roleId: $roleId);

        $this->assertRefused(
            $this->deleteJson("/api/v1/roles/{$roleId}", [], $this->as($this->token)),
            'rule_violation',
            'Deleting the role would take its people\'s access with it.'
        );
    }

    // ---------------------------------------------------------------- permissions

    public function test_an_exception_can_grant_sight_without_the_right_to_change(): void
    {
        $user = $this->makeUser();
        $quality = DB::table('modules')->where('module_key', 'quality')->value('module_id');

        $this->putJson("/api/v1/users/{$user}", [
            'overrides' => [
                [
                    'module_id' => $quality,
                    'is_granted' => true,
                    'can_write' => false,
                    'reason' => 'Covers for the QC manager on Fridays',
                ],
            ],
        ], $this->as($this->token))->assertOk();

        $effective = collect($this->getJson("/api/v1/users/{$user}", $this->as($this->token))
            ->assertOk()->json('data.effective'))
            ->firstWhere('module_key', 'quality');

        $this->assertNotNull($effective, 'The exception grants the module.');
        $this->assertTrue($effective['read']);
        $this->assertFalse(
            $effective['write'],
            'Letting somebody see the quality module without letting them change it is the request this exists for.'
        );
    }

    public function test_an_exception_can_take_a_module_away(): void
    {
        $user = $this->makeUser();
        $sample = DB::table('modules')->where('module_key', 'sample')->value('module_id');

        $this->putJson("/api/v1/users/{$user}", [
            'overrides' => [['module_id' => $sample, 'is_granted' => false, 'reason' => 'Moved off sampling']],
        ], $this->as($this->token))->assertOk();

        $keys = collect($this->getJson("/api/v1/users/{$user}", $this->as($this->token))
            ->json('data.effective'))->pluck('module_key');

        $this->assertNotContains('sample', $keys, 'A revocation beats the role.');
    }

    public function test_somebody_without_the_administration_module_cannot_reach_any_of_this(): void
    {
        ['token' => $merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/users', $this->as($merchToken))
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'module_forbidden');

        $this->getJson('/api/v1/roles', $this->as($merchToken))->assertStatus(403);
    }

    // ---------------------------------------------------------------- fixtures

    private function makeUser(?int $roleId = null): int
    {
        return (int) $this->postJson('/api/v1/users', [
            'full_name' => 'Test Person '.$this->unique(),
            'email' => 'person-'.mb_strtolower($this->unique()).'@bestwool.test',
            'role_id' => $roleId ?? $this->merchRole,
            'company_ids' => [$this->companyId],
        ], $this->as($this->token))->assertCreated()->json('data.user_id');
    }
}
