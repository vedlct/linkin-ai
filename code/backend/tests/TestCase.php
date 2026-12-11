<?php

namespace Tests;

use App\Models\SamplePhase;
use App\Models\User;
use App\Support\ActingContext;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * Tests run against a real MySQL copy of the real schema.
 *
 * SQLite would be faster and is the Laravel default, but it cannot host what
 * matters here: the budget ceiling, the sample gate, workflow legality, the
 * stock ledger and immutability are triggers, generated columns and stored
 * procedures. A test on SQLite would prove the PHP compiled, not that the rules
 * hold.
 *
 * NO TRANSACTION WRAPPING. Thirteen of the seventeen procedures issue their own
 * START TRANSACTION and COMMIT, and MySQL does not nest transactions — so the
 * usual "wrap each test in a transaction and roll back" gives isolation that
 * silently stops working the moment a test calls one. Rather than rely on
 * something that fails quietly, the suite starts from a freshly installed
 * database (php artisan erp:reset-test-database) and each test creates the data
 * it needs, with unique keys, so tests do not depend on each other's leftovers
 * or on the demo data staying as it was.
 */
abstract class TestCase extends BaseTestCase
{
    protected const PASSWORD = 'TestPassw0rd!';

    protected function setUp(): void
    {
        parent::setUp();

        $this->guardAgainstRunningOnTheLiveDatabase();

        // The sampling ladder is read once and kept, which is right for a
        // request and wrong for a suite that runs every test in one process and
        // may add or retire a phase along the way.
        SamplePhase::forgetLadder();
    }

    protected function tearDown(): void
    {
        ActingContext::reset();

        parent::tearDown();
    }

    /**
     * A test pointed at the live database would destroy a client's data.
     * Refuse to run at all rather than trust configuration to be right.
     */
    private function guardAgainstRunningOnTheLiveDatabase(): void
    {
        $database = DB::connection()->getDatabaseName();

        if (! str_ends_with($database, '_test')) {
            $this->fail(
                "Refusing to run: tests are pointed at '{$database}', which is not a test "
                .'database. The name must end in _test.'
            );
        }
    }

    // ---------------------------------------------------------------- signing in

    /**
     * Sign in as one of the demonstration users and return the bearer token.
     */
    protected function signIn(string $email, ?int $companyId = null): array
    {
        $user = User::query()->where('email', $email)->firstOrFail();

        $user->forceFill([
            'password_hash' => Hash::make(self::PASSWORD),
            'status' => 'active',
            'failed_login_count' => 0,
        ])->save();

        $response = $this->postJson('/api/v1/auth/login', array_filter([
            'email' => $email,
            'password' => self::PASSWORD,
            'company_id' => $companyId,
        ], fn ($v) => $v !== null));

        $response->assertOk();

        return [
            'token' => $response->json('data.access_token'),
            'user' => $user->refresh(),
        ];
    }

    protected function as(string $token): array
    {
        return ['Authorization' => "Bearer {$token}"];
    }

    // ---------------------------------------------------------------- fixtures

    /**
     * A short unique suffix, so fixtures from one test never collide with
     * another's.
     */
    protected function unique(): string
    {
        // Random alone is not enough: the test database is not emptied between
        // runs, so a thousand runs of the suite leave a thousand buyers named
        // TB-XXXXXX behind, and two of them eventually match. The counter makes
        // a repeat impossible within a run; the random part keeps runs apart.
        static $drawn = 0;

        return strtoupper(Str::random(4).base_convert((string) (++$drawn + (int) (microtime(true) * 10) % 1000000), 10, 36));
    }

    /**
     * A buyer nobody else's test is using.
     */
    /**
     * Design fills in an order's consumption sheet and hands it over — which
     * is what completes Design.
     */
    protected function submitConsumptionSheet(int $poId, string $designToken): void
    {
        $requestId = \Illuminate\Support\Facades\DB::table('design_consumption_requests')
            ->where('po_id', $poId)->where('is_current', 1)->value('request_id');
        $material = \Illuminate\Support\Facades\DB::table('materials')->orderBy('material_id')->first(['material_id', 'uom_id']);

        $this->putJson("/api/v1/design-requests/{$requestId}/lines", ['lines' => [[
            'material_id' => $material->material_id,
            'uom_id' => $material->uom_id,
            'yarn_count' => '2/32 Nm',
            // A line for one size and colour, as Design often writes them: the
            // sheet has to read back with both.
            'size_id' => \Illuminate\Support\Facades\DB::table('sizes')->orderBy('size_id')->value('size_id'),
            'colour_id' => \Illuminate\Support\Facades\DB::table('colours')->orderBy('colour_id')->value('colour_id'),
            'consumption_per_unit' => 0.45,
            'wastage_pct' => 5,
        ]]], $this->as($designToken))->assertOk();

        $this->postJson("/api/v1/design-requests/{$requestId}/submit", [], $this->as($designToken))->assertOk();
    }

    /** Merchandising approves the sheet — which sends the order to Yarn. */
    protected function approveConsumptionSheet(int $poId, string $merchToken): void
    {
        $requestId = \Illuminate\Support\Facades\DB::table('design_consumption_requests')
            ->where('po_id', $poId)->where('is_current', 1)->value('request_id');

        $this->postJson("/api/v1/design-requests/{$requestId}/approve", [], $this->as($merchToken))->assertOk();
    }

    protected function statusCodeOf(int $poId): ?string
    {
        return \Illuminate\Support\Facades\DB::table('purchase_orders as po')
            ->join('po_statuses as s', 's.status_id', '=', 'po.status_id')
            ->where('po.po_id', $poId)->value('s.status_code');
    }

    protected function makeBuyer(?int $companyId = 1): int
    {
        $code = 'TB-'.$this->unique();

        return DB::table('buyers')->insertGetId([
            'company_id' => $companyId,
            'buyer_code' => $code,
            'buyer_name' => 'Test Buyer '.$code,
            'default_currency' => 'USD',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /**
     * A style nobody else's test is using.
     */
    protected function makeStyle(?int $buyerId = null, ?int $companyId = 1): int
    {
        $buyerId ??= $this->makeBuyer($companyId);
        $code = 'TS-'.$this->unique();

        return DB::table('styles')->insertGetId([
            'company_id' => $companyId,
            'style_no' => $code,
            'style_name' => 'Test Style '.$code,
            'buyer_id' => $buyerId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /**
     * A style with a current, approved consumption sheet — the state most of
     * the sourcing and production tests need to start from.
     */
    protected function makeStyleWithConsumption(?int $buyerId = null, ?int $companyId = 1): array
    {
        $styleId = $this->makeStyle($buyerId, $companyId);

        $consumptionId = DB::table('style_consumptions')->insertGetId([
            'company_id' => $companyId,
            'style_id' => $styleId,
            'version_no' => 1,
            'is_current' => 1,
            'status' => 'Approved',
            'effective_from' => now()->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $material = DB::table('materials')->first();

        DB::table('style_consumption_items')->insert([
            'consumption_id' => $consumptionId,
            'material_id' => $material->material_id,
            'uom_id' => $material->uom_id,
            'consumption_per_unit' => 0.5,
            'wastage_pct' => 10,
        ]);

        return ['style_id' => $styleId, 'consumption_id' => $consumptionId];
    }

    // ---------------------------------------------------------------- assertions

    /**
     * Assert the API refused something, and say why it should have.
     */
    protected function assertRefused($response, string $expectedCode, string $because): void
    {
        $actual = $response->json('error.code');

        $this->assertSame(
            $expectedCode,
            $actual,
            "{$because}\nExpected error code '{$expectedCode}', got '"
            .($actual ?? 'none')."'.\nBody: ".$response->getContent()
        );
    }
}
