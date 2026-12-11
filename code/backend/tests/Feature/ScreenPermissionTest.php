<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Permission down to the menu item.
 *
 * A module is a coarse answer. The client's question is "who gets the PO list
 * but not Settings?", and these tests hold the answer in place: a role kept off
 * one screen loses that menu item and keeps the rest, and nobody can quietly
 * shut the administrator out of the screen that would undo it.
 */
class ScreenPermissionTest extends TestCase
{
    private string $token;

    private int $merchRole;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('admin@linkin.ai', companyId: 1);
        $this->merchRole = DB::table('roles')->where('role_code', 'merchandising_user')->value('role_id');
    }

    private function screenId(string $route): int
    {
        return (int) DB::table('screens')->where('route', $route)->value('screen_id');
    }

    public function test_the_menu_is_offered_as_a_catalogue(): void
    {
        $response = $this->getJson('/api/v1/roles', $this->as($this->token))->assertOk();

        $screens = $response->json('meta.screens');

        $this->assertNotEmpty($screens, 'A permission cannot point at a menu item nobody has listed.');

        $routes = array_column($screens, 'route');

        $this->assertContains('/merchandise', $routes);
        $this->assertContains('/sample/cycle', $routes);
        $this->assertContains('/admin/users', $routes);
    }

    public function test_a_role_can_be_kept_off_one_screen(): void
    {
        $settings = $this->screenId('/merchandise/settings');

        $this->putJson("/api/v1/roles/{$this->merchRole}", [
            'screens' => [
                ['screen_id' => $settings, 'is_allowed' => false],
            ],
        ], $this->as($this->token))->assertOk()
            ->assertJsonPath('data.blocked_screens', [$settings]);

        // What the merchandiser is handed on sign-in no longer names it.
        ['token' => $merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);

        $screens = $this->getJson('/api/v1/auth/me', $this->as($merchToken))
            ->assertOk()->json('data.screens');

        $this->assertNotContains('/merchandise/settings', $screens);
        $this->assertContains(
            '/merchandise',
            $screens,
            'Keeping somebody off one screen must not take away the rest of the module.'
        );
    }

    public function test_allowing_a_screen_again_leaves_no_trace(): void
    {
        $settings = $this->screenId('/merchandise/settings');

        $this->putJson("/api/v1/roles/{$this->merchRole}", [
            'screens' => [['screen_id' => $settings, 'is_allowed' => false]],
        ], $this->as($this->token))->assertOk();

        $this->putJson("/api/v1/roles/{$this->merchRole}", [
            'screens' => [['screen_id' => $settings, 'is_allowed' => true]],
        ], $this->as($this->token))->assertOk()
            ->assertJsonPath('data.blocked_screens', []);

        $this->assertSame(
            0,
            DB::table('role_screens')->where('role_id', $this->merchRole)->count(),
            'An allowance is the default, so storing one would be a row that says nothing.'
        );
    }

    public function test_a_screen_from_a_module_the_role_does_not_hold_is_never_offered(): void
    {
        ['token' => $merchToken] = $this->signIn('merch@linkin.ai', companyId: 1);

        $screens = $this->getJson('/api/v1/auth/me', $this->as($merchToken))
            ->assertOk()->json('data.screens');

        $this->assertNotContains('/admin/users', $screens);
        $this->assertNotContains('/yarn/pis', $screens);
    }

    public function test_the_administrator_cannot_be_kept_off_administration(): void
    {
        $adminRole = DB::table('roles')->where('role_code', 'super_admin')->value('role_id');
        $people = $this->screenId('/admin/users');

        $response = $this->putJson("/api/v1/roles/{$adminRole}", [
            'screens' => [['screen_id' => $people, 'is_allowed' => false]],
        ], $this->as($this->token));

        $this->assertTrue(
            $response->status() >= 400,
            'Keeping the administrator off the screen that sets permissions is a one-way door.'
        );

        $this->assertSame(
            0,
            DB::table('role_screens')->where('role_id', $adminRole)->count(),
            'The refusal must leave nothing behind.'
        );
    }

    public function test_the_production_floors_are_reachable(): void
    {
        // Ten pages sat written and unreachable because no module owned them:
        // every screen here is reached through one, and the factory floor had
        // none. Yarn goes up to knitting, comes down to linking, and leaves
        // through finishing.
        $screens = $this->getJson('/api/v1/roles', $this->as($this->token))
            ->assertOk()->json('meta.screens');

        $production = array_values(array_filter(
            $screens,
            fn ($s) => $s['module_key'] === 'production'
        ));

        $routes = array_column($production, 'route');

        foreach ([
            '/production/knitting',
            '/production/knitting/planning',
            '/production/knitting/requisition',
            '/production/knitting/issuance',
            // The daily sheet is the flowchart now: one board per section.
            '/production/flow',
            '/production/daily-report',
            '/production/flow/knitting',
            '/production/flow/shipment',
            '/production/linking',
            '/production/linking/requisition',
            '/production/linking/issuance',
            '/production/finishing',
            '/production/finishing/issuance',
        ] as $route) {
            $this->assertContains($route, $routes, "The menu cannot offer {$route}.");
        }

        // The sheets fold under the floor they belong to, rather than listing
        // ten items in a row.
        $planning = collect($production)->firstWhere('route', '/production/knitting/planning');
        $this->assertSame('/production/knitting', $planning['parent_route']);
    }

    public function test_the_floor_opens_for_the_people_who_watch_it(): void
    {
        // Nobody works the floor yet — the client has no floor roles. It opens
        // for the people who watch it, and a role they add on the Roles screen
        // gets exactly what they give it.
        ['token' => $management] = $this->signIn('management@linkin.ai', companyId: 1);

        $screens = $this->getJson('/api/v1/auth/me', $this->as($management))
            ->assertOk()->json('data.screens');

        $this->assertContains('/production/knitting', $screens);

        // The yarn user works upstream of it and is not given the floor.
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $this->assertNotContains(
            '/production/knitting',
            $this->getJson('/api/v1/auth/me', $this->as($yarn))->assertOk()->json('data.screens')
        );
    }

    public function test_an_administrator_still_sees_every_screen(): void
    {
        $screens = $this->getJson('/api/v1/auth/me', $this->as($this->token))
            ->assertOk()->json('data.screens');

        $this->assertSame(
            DB::table('screens')->where('is_active', 1)->count(),
            count($screens),
            'The administrator holds every module and is kept off nothing.'
        );
    }
}
