<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The roles for the part of the order the first ten roles did not cover.
 *
 * An order is made on three floors, sampled in a room of its own and planned
 * against machine minutes. Until 059 none of those had a role: the production
 * module was writable by the administrator alone, so the knitting floor's daily
 * progress was recorded by whoever had the admin password, or not at all.
 *
 * What these tests hold to: each floor reaches its own screens and not its
 * neighbours', a floor can move an order through its own step, and the accounts
 * the command creates can sign in and see something.
 */
class FloorAndSampleRolesTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        // Created once and left alone afterwards, which is what the command is
        // for; a second run in a later test finds them already there.
        Artisan::call('erp:create-team-accounts', ['--no-merchandisers' => true]);
    }

    public function test_the_six_roles_are_set_up_with_what_each_department_may_open(): void
    {
        $grants = DB::table('role_modules as rm')
            ->join('roles as r', 'r.role_id', '=', 'rm.role_id')
            ->join('modules as m', 'm.module_id', '=', 'rm.module_id')
            ->whereIn('r.role_code', ['production_user', 'knitting_user', 'sample_user', 'planning_user'])
            ->get(['r.role_code', 'm.module_key', 'rm.can_write'])
            ->groupBy('role_code')
            ->map(fn ($rows) => $rows->filter(fn ($row) => (int) $row->can_write === 1)->pluck('module_key')->sort()->values()->all());

        $this->assertSame(['production'], $grants['production_user']);
        $this->assertSame(['production'], $grants['knitting_user']);
        $this->assertSame(['sample'], $grants['sample_user']);
        $this->assertSame(['capacity'], $grants['planning_user']);
    }

    public function test_each_floor_signs_in_to_its_own_screens_and_not_the_others(): void
    {
        $screens = function (string $email) {
            ['token' => $token] = $this->signIn($email, companyId: 1);

            return $this->getJson('/api/v1/auth/me', $this->as($token))->assertOk()->json('data.screens');
        };

        $knitting = $screens('knitting@linkin.ai');

        $this->assertContains('/production/flow/knitting', $knitting);
        $this->assertContains('/production/flow/planning', $knitting);
        $this->assertNotContains('/production/flow/linking', $knitting);
        $this->assertNotContains('/production/linking', $knitting);
        $this->assertNotContains('/production/finishing', $knitting);
        // Handing work to the next floor belongs to every floor.
        $this->assertContains('/production/transfers', $knitting);

        $linking = $screens('linking@linkin.ai');

        $this->assertContains('/production/linking/requisition', $linking);
        $this->assertContains('/production/flow/linking', $linking);
        $this->assertNotContains('/production/flow/knitting', $linking);
        $this->assertNotContains('/production/knitting', $linking);

        $finishing = $screens('finishing@linkin.ai');

        $this->assertContains('/production/flow/trimming', $finishing);
        $this->assertContains('/production/flow/shipment', $finishing);
        $this->assertNotContains('/production/flow/knitting', $finishing);

        // The production manager keeps all three.
        $manager = $screens('production@linkin.ai');

        foreach (['/production/knitting', '/production/linking', '/production/finishing'] as $route) {
            $this->assertContains($route, $manager);
        }
    }

    public function test_a_floor_moves_an_order_through_its_own_step_and_not_designs(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $knitting] = $this->signIn('knitting@linkin.ai', companyId: 1);

        $orderId = $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 900,
            'delivery_date' => now()->addMonths(2)->toDateString(),
        ], $this->as($merch))->assertCreated()->json('data.po_id');

        $move = fn (string $token, string $to) => $this->postJson(
            "/api/v1/orders/{$orderId}/advance", ['to_status' => $to], $this->as($token)
        );

        // The knitting floor has no part in the design step, whoever else is busy.
        $move($merch, 'CREATED')->assertOk();
        $move($merch, 'SENT_TO_DESIGN')->assertOk();
        $move($knitting, 'DESIGN_COMPLETED')
            ->assertForbidden()
            ->assertJsonPath('error.code', 'not_your_step');

        ['token' => $design] = $this->signIn('design@linkin.ai', companyId: 1);
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);
        ['token' => $store] = $this->signIn('store@linkin.ai', companyId: 1);

        $this->submitConsumptionSheet($orderId, $design);
        $this->approveConsumptionSheet($orderId, $merch);
        $move($yarn, 'YARN_PROCESSING')->assertOk();
        $move($yarn, 'YARN_READY')->assertOk();
        $move($yarn, 'SENT_TO_STORE')->assertOk();
        $move($store, 'STORE_PROCESSING')->assertOk();
        $move($store, 'STORE_READY')->assertOk();

        // From here the order is on the floors, and the floors move it.
        $move($knitting, 'SENT_TO_KNITTING')->assertOk();
        $move($knitting, 'KNITTING_IN_PROGRESS')->assertOk();
        $move($knitting, 'KNITTING_COMPLETED')->assertOk();

        ['token' => $linking] = $this->signIn('linking@linkin.ai', companyId: 1);

        $move($linking, 'SENT_TO_LINKING')->assertOk();
        $move($linking, 'LINKING_IN_PROGRESS')->assertOk();
        $move($linking, 'LINKING_COMPLETED')->assertOk();

        ['token' => $finishing] = $this->signIn('finishing@linkin.ai', companyId: 1);

        $move($finishing, 'SENT_TO_FINISHING')->assertOk();
        $move($finishing, 'FINISHING_IN_PROGRESS')->assertOk();
        $move($finishing, 'READY_TO_SHIP')->assertOk();

        $this->assertSame('READY_TO_SHIP', DB::table('purchase_orders as po')
            ->join('po_statuses as s', 's.status_id', '=', 'po.status_id')
            ->where('po.po_id', $orderId)
            ->value('s.status_code'));
    }

    public function test_the_sample_room_reads_samples_and_the_planner_reads_the_dashboard(): void
    {
        ['token' => $sample] = $this->signIn('sample@linkin.ai', companyId: 1);
        ['token' => $planner] = $this->signIn('planning@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/samples?per_page=5', $this->as($sample))->assertOk();
        $this->getJson('/api/v1/reports/production-dashboard', $this->as($planner))->assertOk();

        // And neither strays: the sample room does not write orders, and the
        // planner does not sign off quality.
        $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 100,
        ], $this->as($sample))->assertForbidden();

        $this->getJson('/api/v1/inspections', $this->as($planner))->assertForbidden();
    }

    public function test_the_command_creates_an_account_once_and_then_leaves_it_alone(): void
    {
        $before = DB::table('users')->where('email', 'knitting@linkin.ai')->first();

        DB::table('users')->where('email', 'knitting@linkin.ai')->update(['full_name' => 'Rafiq Islam']);

        Artisan::call('erp:create-team-accounts', ['--no-merchandisers' => true]);

        $after = DB::table('users')->where('email', 'knitting@linkin.ai')->first();

        $this->assertSame($before->user_id, $after->user_id, 'A second run must not add the account again.');
        $this->assertSame('Rafiq Islam', $after->full_name, 'The person who holds the account keeps their name.');
        $this->assertSame(
            2,
            DB::table('user_companies')->where('user_id', $after->user_id)->count(),
            'A new account can act in both companies.',
        );
    }
}
