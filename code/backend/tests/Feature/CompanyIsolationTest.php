<?php

namespace Tests\Feature;

use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * "The company is a boundary, not a filter."
 *
 * These are the tests that decide whether that sentence in the architecture
 * document is true. If any of them fails, one client can see the other's
 * orders, which is the single worst thing this system could do.
 */
class CompanyIsolationTest extends TestCase
{
    public function test_the_same_user_sees_different_orders_in_each_company(): void
    {
        ['token' => $bwsl] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $disl] = $this->signIn('merch@linkin.ai', companyId: 2);

        $inBwsl = $this->getJson('/api/v1/orders', $this->as($bwsl))->assertOk();
        $inDisl = $this->getJson('/api/v1/orders', $this->as($disl))->assertOk();

        $bwslNumbers = collect($inBwsl->json('data'))->pluck('po_number')->sort()->values();
        $dislNumbers = collect($inDisl->json('data'))->pluck('po_number')->sort()->values();

        $this->assertNotEmpty($bwslNumbers, 'BWSL should have orders in the demo data.');
        $this->assertNotEmpty($dislNumbers, 'DISL should have orders in the demo data.');
        $this->assertEmpty(
            $bwslNumbers->intersect($dislNumbers),
            'No order may appear in both companies.'
        );
    }

    public function test_an_order_in_the_other_company_is_not_reachable_by_its_id(): void
    {
        ['token' => $bwsl] = $this->signIn('merch@linkin.ai', companyId: 1);

        $dislOrderId = DB::table('purchase_orders')->where('company_id', 2)->value('po_id');
        $this->assertNotNull($dislOrderId, 'The demo data should contain a DISL order.');

        $response = $this->getJson("/api/v1/orders/{$dislOrderId}", $this->as($bwsl));

        $this->assertRefused(
            $response,
            'not_found',
            'Guessing the id of another company\'s order must not reach it.'
        );
    }

    public function test_the_other_company_cannot_be_entered_without_a_grant(): void
    {
        ['token' => $token] = $this->signIn('merch@linkin.ai', companyId: 1);

        // A company that exists for nobody, so no demo grant has to be removed
        // — removing one would break every later test that signs into DISL.
        $response = $this->postJson(
            '/api/v1/auth/switch-company',
            ['company_id' => 99],
            $this->as($token)
        );

        $this->assertRefused(
            $response,
            'company_forbidden',
            'A user may only act in a company they hold.'
        );
    }

    public function test_the_administrator_lists_both_factories_orders_and_nobody_else_does(): void
    {
        // Numbers repeat between the two series, so the orders are told apart by id.
        $latest = fn (int $company) => DB::table('purchase_orders')->where('company_id', $company)
            ->whereNull('deleted_at')->orderByDesc('po_id')->first(['po_id', 'po_number']);
        $bwsl = $latest(1);
        $disl = $latest(2);
        $this->assertNotNull($bwsl, 'The demo data should contain a BWSL order.');
        $this->assertNotNull($disl, 'The demo data should contain a DISL order.');

        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $found = fn (string $token, object $order) => collect(
            $this->getJson('/api/v1/orders?per_page=1000&search='.urlencode($order->po_number), $this->as($token))->assertOk()->json('data')
        )->firstWhere('po_id', $order->po_id);

        $this->assertSame('BWSL', $found($admin, $bwsl)['schedule']['factory'] ?? null, "The administrator's list has BWSL's orders.");
        $this->assertSame('DSIL', $found($admin, $disl)['schedule']['factory'] ?? null, "The administrator's list has DSIL's orders, marked DSIL.");
        $this->assertNull($found($merch, $disl), 'Anyone else lists only the company they act in.');
    }

    public function test_switching_company_keeps_the_same_token(): void
    {
        ['token' => $token] = $this->signIn('merch@linkin.ai', companyId: 1);

        $switched = $this->postJson('/api/v1/auth/switch-company', ['company_id' => 2], $this->as($token));

        $switched->assertOk()->assertJsonPath('data.acting_company_id', 2);

        // Same token, now seeing the other company — switching is not signing in again.
        $this->getJson('/api/v1/auth/me', $this->as($token))
            ->assertOk()
            ->assertJsonPath('data.acting_company_id', 2);
    }

    public function test_a_model_query_with_no_acting_company_returns_nothing(): void
    {
        ActingContext::reset();

        $this->assertSame(
            0,
            PurchaseOrder::query()->count(),
            'With no acting company the scope must return nothing, never everything.'
        );
    }

    public function test_crossing_the_boundary_requires_saying_so_explicitly(): void
    {
        ActingContext::set(null, 1);

        $scoped = PurchaseOrder::query()->count();
        $everything = PurchaseOrder::query()->withoutCompanyScope()->count();

        $this->assertGreaterThan(
            $scoped,
            $everything,
            'withoutCompanyScope() should be the only way to see both companies.'
        );
    }
}
