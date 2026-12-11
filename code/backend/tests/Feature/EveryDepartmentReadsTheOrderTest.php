<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Artisan;
use Tests\TestCase;

/**
 * The order behind each department's own screen.
 *
 * Walking every role through the screens it is given turned up the same refusal
 * forty-two times: Design opens the consumption request, Yarn opens the PO
 * list, the store opens receiving — and each screen asks for the orders it is
 * about and is told 403, because reading an order needed the merchandise
 * module. An order is what the whole factory works on; 061 gave every one of
 * them the read, and none of them the write.
 *
 * And the other half of that walk: a mistyped or stale link used to answer with
 * a fault rather than with "not found".
 */
class EveryDepartmentReadsTheOrderTest extends TestCase
{
    /** @return array<int, array{0: string}> */
    public static function departments(): array
    {
        return [
            'design' => ['design@linkin.ai'],
            'yarn' => ['yarn@linkin.ai'],
            'store' => ['store@linkin.ai'],
            'sourcing' => ['sourcing@linkin.ai'],
            'the GM' => ['gm@linkin.ai'],
            'management' => ['management@linkin.ai'],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('departments')]
    public function test_a_department_can_read_the_orders_its_own_screen_is_about(string $email): void
    {
        ['token' => $token] = $this->signIn($email, companyId: 1);

        $this->getJson('/api/v1/orders?per_page=5', $this->as($token))->assertOk();
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('departments')]
    public function test_but_cannot_raise_one(string $email): void
    {
        ['token' => $token] = $this->signIn($email, companyId: 1);

        $this->postJson('/api/v1/orders', [
            'buyer_id' => $this->makeBuyer(),
            'order_type' => 'BULK',
            'order_qty' => 500,
        ], $this->as($token))->assertForbidden();
    }

    public function test_reading_the_order_does_not_put_merchandising_in_their_menu(): void
    {
        ['token' => $yarn] = $this->signIn('yarn@linkin.ai', companyId: 1);

        $screens = $this->getJson('/api/v1/auth/me', $this->as($yarn))->assertOk()->json('data.screens');

        $this->assertContains('/yarn/pis', $screens);
        $this->assertNotContains('/merchandise', $screens, 'The yarn officer reads orders; the section is not their work.');
        $this->assertNotContains('/merchandise/pre-booking', $screens);
    }

    public function test_commercial_reads_the_invoice_a_credit_covers(): void
    {
        ['token' => $commercial] = $this->signIn('commercial@linkin.ai', companyId: 1);

        $this->getJson('/api/v1/supplier-pis?per_page=5', $this->as($commercial))->assertOk();

        $screens = $this->getJson('/api/v1/auth/me', $this->as($commercial))->assertOk()->json('data.screens');

        $this->assertNotContains('/sourcing/requirements', $screens);
    }

    /**
     * A screen a role is handed must be a screen that opens.
     *
     * Reading a module opens every screen under it, so the roles given the
     * merchandise module for the orders behind their own work were handed
     * thirteen of merchandising's own screens as well — which their menu never
     * offers and the application refuses on arrival. What is offered and what
     * opens have to be the same list.
     */
    public function test_nobody_is_handed_a_screen_their_own_menu_will_not_open(): void
    {
        // The floors, the sample room and the planners are people, not schema:
        // their accounts are opened by the command, not by the installer.
        Artisan::call('erp:create-team-accounts', ['--no-merchandisers' => true]);

        $merchandising = ['/merchandise', '/merchandise/dashboard', '/merchandise/pre-booking', '/merchandise/shipment'];

        foreach ([
            'gm@linkin.ai', 'management@linkin.ai', 'production@linkin.ai',
            'planning@linkin.ai', 'sample@linkin.ai', 'yarn@linkin.ai',
            'store@linkin.ai', 'design@linkin.ai', 'knitting@linkin.ai',
        ] as $email) {
            ['token' => $token] = $this->signIn($email, companyId: 1);

            $screens = $this->getJson('/api/v1/auth/me', $this->as($token))->assertOk()->json('data.screens');

            foreach ($merchandising as $route) {
                $this->assertNotContains($route, $screens, "{$email} is offered {$route}, which is not theirs to open.");
            }
        }

        // And the sample room is not handed the design team's own screens.
        ['token' => $sample] = $this->signIn('sample@linkin.ai', companyId: 1);
        $screens = $this->getJson('/api/v1/auth/me', $this->as($sample))->assertOk()->json('data.screens');

        $this->assertNotContains('/design/dashboard', $screens);
        $this->assertContains('/sample/rounds', $screens, 'What the sample room does have is its own.');
    }

    /**
     * The four master lists now have a screen each, under Settings.
     *
     * Which is a new way to make the old mistake: a screen handed to somebody
     * whose own application will refuse it. Buyers and styles are behind the
     * merchandise module and suppliers and materials behind sourcing, and the
     * session's screen list has to say exactly that — no more, and no less,
     * because a person who may add a supplier and is not offered the screen is
     * the same fault seen from the other side.
     */
    public function test_a_master_list_is_offered_to_whoever_may_add_one_and_to_nobody_else(): void
    {
        Artisan::call('erp:create-team-accounts', ['--no-merchandisers' => true]);

        $whoMay = [
            '/settings/buyers' => ['merch@linkin.ai', 'admin@linkin.ai'],
            '/settings/styles' => ['merch@linkin.ai', 'admin@linkin.ai'],
            '/merchandise/masters' => ['merch@linkin.ai', 'admin@linkin.ai'],
            '/settings/suppliers' => ['merch@linkin.ai', 'sourcing@linkin.ai', 'admin@linkin.ai'],
            '/settings/materials' => ['merch@linkin.ai', 'sourcing@linkin.ai', 'admin@linkin.ai'],
        ];

        $everybody = [
            'admin@linkin.ai', 'merch@linkin.ai', 'sourcing@linkin.ai', 'design@linkin.ai',
            'yarn@linkin.ai', 'store@linkin.ai', 'commercial@linkin.ai', 'qc@linkin.ai',
            'gm@linkin.ai', 'management@linkin.ai', 'production@linkin.ai',
            'planning@linkin.ai', 'sample@linkin.ai', 'knitting@linkin.ai',
            'linking@linkin.ai', 'finishing@linkin.ai',
        ];

        $screensOf = [];

        foreach ($everybody as $email) {
            ['token' => $token] = $this->signIn($email, companyId: 1);

            $screensOf[$email] = $this->getJson('/api/v1/auth/me', $this->as($token))
                ->assertOk()
                ->json('data.screens');
        }

        foreach ($whoMay as $route => $theirs) {
            foreach ($everybody as $email) {
                if (in_array($email, $theirs, true)) {
                    $this->assertContains(
                        $route,
                        $screensOf[$email],
                        "{$email} may add one and is not offered {$route}."
                    );

                    continue;
                }

                $this->assertNotContains(
                    $route,
                    $screensOf[$email],
                    "{$email} is offered {$route}, which their own menu will not open."
                );
            }
        }
    }

    public function test_a_mistyped_link_is_not_found_rather_than_a_fault(): void
    {
        ['token' => $token] = $this->signIn('admin@linkin.ai', companyId: 1);

        foreach (['/api/v1/orders/anything', '/api/v1/samples/x', '/api/v1/capacity/planning', '/api/v1/inspections/none'] as $path) {
            $this->getJson($path, $this->as($token))->assertNotFound();
        }

        // A number that names nothing is still a 404, and a real one still works.
        $this->getJson('/api/v1/orders/99999999', $this->as($token))->assertNotFound();
    }
}
