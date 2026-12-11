<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * What the system has to tell you.
 *
 * Every alert is written by a database trigger at the moment the thing it
 * reports actually happened, so an alert and the fact behind it cannot
 * disagree. What is being protected here is the other half — who gets to see
 * one, and who gets to dismiss it:
 *
 *   An alert is addressed to a person or to a role, never both. The approval
 *   request goes to the role holding the authority so it survives a change of
 *   staff; the outcome goes back to whoever raised the document.
 *
 *   An alert addressed to somebody else cannot be read or dismissed by guessing
 *   its number.
 *
 *   A company-wide alert belongs to one company. An alert with no company
 *   belongs to both.
 */
class NotificationTest extends TestCase
{
    private string $token;

    private int $userId;

    private int $roleId;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token, 'user' => $user] = $this->signIn('merch@linkin.ai', companyId: 1);

        $this->userId = (int) ($user['user_id'] ?? 0);
        $this->roleId = (int) DB::table('users')->where('user_id', $this->userId)->value('role_id');
    }

    public function test_an_alert_addressed_to_me_reaches_me(): void
    {
        $title = 'Invoice approved '.$this->unique();

        $this->raise(['user_id' => $this->userId, 'title' => $title]);

        $mine = collect($this->getJson('/api/v1/notifications', $this->as($this->token))->json('data'));

        $this->assertNotNull($mine->firstWhere('title', $title));
    }

    public function test_an_alert_addressed_to_my_role_reaches_me_too(): void
    {
        $title = 'Invoice awaiting approval '.$this->unique();

        $this->raise(['role_id' => $this->roleId, 'title' => $title]);

        $mine = collect($this->getJson('/api/v1/notifications', $this->as($this->token))->json('data'));
        $alert = $mine->firstWhere('title', $title);

        $this->assertNotNull($alert);
        $this->assertTrue(
            $alert['to_role'],
            'The screen can say somebody else may answer it first.'
        );
    }

    public function test_somebody_else_s_alert_does_not_reach_me(): void
    {
        $title = 'Not for me '.$this->unique();
        $otherUser = (int) DB::table('users')
            ->where('user_id', '!=', $this->userId)
            ->where('role_id', '!=', $this->roleId)
            ->value('user_id');

        $this->raise(['user_id' => $otherUser, 'title' => $title]);

        $mine = collect($this->getJson('/api/v1/notifications', $this->as($this->token))->json('data'));

        $this->assertNull($mine->firstWhere('title', $title));
    }

    public function test_the_other_company_s_alert_does_not_reach_me(): void
    {
        $title = 'DISL only '.$this->unique();

        $this->raise(['role_id' => $this->roleId, 'company_id' => 2, 'title' => $title]);

        $mine = collect($this->getJson('/api/v1/notifications', $this->as($this->token))->json('data'));

        $this->assertNull($mine->firstWhere('title', $title));
    }

    public function test_an_alert_belonging_to_neither_company_reaches_both(): void
    {
        $title = 'Group-wide '.$this->unique();

        $this->raise(['role_id' => $this->roleId, 'company_id' => null, 'title' => $title]);

        foreach ([1, 2] as $companyId) {
            ['token' => $token] = $this->signIn('merch@linkin.ai', companyId: $companyId);

            $mine = collect($this->getJson('/api/v1/notifications', $this->as($token))->json('data'));

            $this->assertNotNull(
                $mine->firstWhere('title', $title),
                "A group-wide alert should reach company {$companyId}."
            );
        }
    }

    public function test_an_expired_alert_drops_out_of_the_inbox_without_being_deleted(): void
    {
        $title = 'Yesterday\'s warning '.$this->unique();

        $this->raise([
            'user_id' => $this->userId,
            'title' => $title,
            'expires_at' => now()->subDay(),
        ]);

        $mine = collect($this->getJson('/api/v1/notifications', $this->as($this->token))->json('data'));

        $this->assertNull($mine->firstWhere('title', $title));
        $this->assertDatabaseHas('notifications', ['title' => $title]);
    }

    // ---------------------------------------------------------- the badge

    public function test_the_badge_counts_what_is_unread_and_what_is_wrong(): void
    {
        $before = $this->getJson('/api/v1/notifications/unread-count', $this->as($this->token))
            ->json('data');

        $this->raise(['user_id' => $this->userId, 'notification_type' => 'danger', 'category' => 'quality']);
        $this->raise(['user_id' => $this->userId, 'notification_type' => 'info', 'category' => 'sample']);

        $after = $this->getJson('/api/v1/notifications/unread-count', $this->as($this->token))
            ->json('data');

        $this->assertSame($before['unread'] + 2, $after['unread']);
        $this->assertSame(
            $before['urgent'] + 1,
            $after['urgent'],
            'What is actually wrong, as opposed to what merely happened.'
        );
    }

    // --------------------------------------------------------- the reading

    public function test_reading_an_alert_marks_it_read_and_records_when(): void
    {
        $id = $this->raise(['user_id' => $this->userId]);

        $this->postJson("/api/v1/notifications/{$id}/read", [], $this->as($this->token))
            ->assertOk();

        $alert = DB::table('notifications')->where('notification_id', $id)->first();

        $this->assertSame(1, (int) $alert->is_read);
        $this->assertNotNull($alert->read_at);
    }

    public function test_somebody_else_s_alert_cannot_be_dismissed_by_guessing_its_number(): void
    {
        $otherUser = (int) DB::table('users')
            ->where('user_id', '!=', $this->userId)
            ->where('role_id', '!=', $this->roleId)
            ->value('user_id');

        $id = $this->raise(['user_id' => $otherUser]);

        $response = $this->postJson("/api/v1/notifications/{$id}/read", [], $this->as($this->token));

        $this->assertRefused($response, 'not_found', 'A notification id is a guessable number.');
        $this->assertSame(
            0,
            (int) DB::table('notifications')->where('notification_id', $id)->value('is_read'),
            'And it stays unread for the person it was actually for.'
        );
    }

    public function test_clearing_the_inbox_clears_only_mine(): void
    {
        $otherUser = (int) DB::table('users')
            ->where('user_id', '!=', $this->userId)
            ->where('role_id', '!=', $this->roleId)
            ->value('user_id');

        $mine = $this->raise(['user_id' => $this->userId]);
        $theirs = $this->raise(['user_id' => $otherUser]);

        $this->postJson('/api/v1/notifications/read-all', [], $this->as($this->token))->assertOk();

        $this->assertSame(1, (int) DB::table('notifications')->where('notification_id', $mine)->value('is_read'));
        $this->assertSame(0, (int) DB::table('notifications')->where('notification_id', $theirs)->value('is_read'));
    }

    public function test_a_role_alert_is_read_and_cleared_by_each_person_for_themselves(): void
    {
        // Another merchandiser: the same role, the same alert, a bell of their own.
        $colleague = (int) DB::table('users')
            ->where('role_id', $this->roleId)
            ->where('user_id', '!=', $this->userId)
            ->where('status', 'active')
            ->value('user_id');
        $this->assertNotSame(0, $colleague, 'The test needs two people in one role.');
        $email = DB::table('users')->where('user_id', $colleague)->value('email');
        ['token' => $theirs] = $this->signIn($email, companyId: 1);

        $title = 'Order sent to your department '.$this->unique();
        $alert = $this->raise(['role_id' => $this->roleId, 'title' => $title]);
        $read = fn (string $token) => collect($this->getJson('/api/v1/notifications', $this->as($token))->json('data'))->firstWhere('id', $alert);

        $this->postJson("/api/v1/notifications/{$alert}/read", [], $this->as($this->token))->assertOk();
        $this->assertTrue($read($this->token)['is_read']);
        $this->assertFalse($read($theirs)['is_read'], 'One merchandiser reading it did not read it for all twenty-one.');

        $this->postJson('/api/v1/notifications/clear-all', [], $this->as($this->token))->assertOk();
        $this->assertNull($read($this->token), 'Cleared from my bell.');
        $this->assertNotNull($read($theirs), 'Still on theirs.');
        $this->assertSame(1, DB::table('notifications')->where('notification_id', $alert)->count(), 'Kept in the record.');
    }

    // ----------------------------------------------------------- the rules

    public function test_the_rules_say_when_an_alert_is_raised_and_who_is_told(): void
    {
        $rules = collect($this->getJson('/api/v1/notification-rules', $this->as($this->token))->json('data'));

        $budget = $rules->firstWhere('event_key', 'budget.threshold');

        $this->assertNotNull($budget, 'Twelve rules ship with the schema.');
        $this->assertNotNull(
            $budget['threshold_value'],
            'Warn at 75 per cent is a judgement that gets tuned, which is why it is a row.'
        );
    }

    public function test_a_merchandiser_cannot_quieten_everybody_else_s_inbox(): void
    {
        $ruleId = (int) DB::table('notification_rules')->where('event_key', 'budget.threshold')->value('rule_id');

        $response = $this->patchJson(
            "/api/v1/notification-rules/{$ruleId}",
            ['is_active' => false],
            $this->as($this->token)
        );

        $this->assertSame('module_forbidden', $response->json('error.code'));
    }

    public function test_an_administrator_can_tune_a_threshold(): void
    {
        ['token' => $adminToken] = $this->signIn('admin@linkin.ai', companyId: 1);

        $ruleId = (int) DB::table('notification_rules')->where('event_key', 'budget.threshold')->value('rule_id');
        $original = DB::table('notification_rules')->where('rule_id', $ruleId)->value('threshold_value');

        $response = $this->patchJson(
            "/api/v1/notification-rules/{$ruleId}",
            ['threshold_value' => 90],
            $this->as($adminToken)
        );

        $response->assertOk();

        $this->assertEquals(
            90,
            DB::table('notification_rules')->where('rule_id', $ruleId)->value('threshold_value')
        );

        // Put it back: the rules are shared and every other test reads them.
        DB::table('notification_rules')->where('rule_id', $ruleId)->update(['threshold_value' => $original]);
    }

    public function test_the_event_key_cannot_be_changed_out_from_under_its_trigger(): void
    {
        ['token' => $adminToken] = $this->signIn('admin@linkin.ai', companyId: 1);

        $ruleId = (int) DB::table('notification_rules')->where('event_key', 'budget.threshold')->value('rule_id');

        $this->patchJson(
            "/api/v1/notification-rules/{$ruleId}",
            ['event_key' => 'budget.something-else'],
            $this->as($adminToken)
        )->assertOk();

        $this->assertSame(
            'budget.threshold',
            DB::table('notification_rules')->where('rule_id', $ruleId)->value('event_key'),
            'Renaming the key would silently stop the alert it belongs to.'
        );
    }

    // ----------------------------------------------------------- the sweep

    public function test_the_sweep_warns_about_a_credit_that_is_about_to_expire(): void
    {
        $lcId = $this->aCreditExpiringIn(5);

        $this->artisan('notifications:sweep')->assertSuccessful();

        $this->assertDatabaseHas('notifications', [
            'entity_type' => 'letters_of_credit',
            'entity_id' => $lcId,
            'category' => 'commercial',
        ]);
    }

    public function test_the_sweep_does_not_say_the_same_thing_every_morning(): void
    {
        $lcId = $this->aCreditExpiringIn(5);

        $this->artisan('notifications:sweep')->assertSuccessful();
        $this->artisan('notifications:sweep')->assertSuccessful();

        $this->assertSame(
            1,
            DB::table('notifications')
                ->where('entity_type', 'letters_of_credit')
                ->where('entity_id', $lcId)
                ->count(),
            'An inbox that repeats itself every morning is an inbox people stop reading.'
        );
    }

    public function test_a_credit_expiring_next_year_is_left_alone(): void
    {
        $lcId = $this->aCreditExpiringIn(300);

        $this->artisan('notifications:sweep')->assertSuccessful();

        $this->assertDatabaseMissing('notifications', [
            'entity_type' => 'letters_of_credit',
            'entity_id' => $lcId,
        ]);
    }

    // ----------------------------------------------------------- fixtures

    private function raise(array $attributes = []): int
    {
        return DB::table('notifications')->insertGetId([
            'company_id' => array_key_exists('company_id', $attributes)
                ? $attributes['company_id']
                : 1,
            'user_id' => $attributes['user_id'] ?? null,
            'role_id' => $attributes['role_id'] ?? null,
            'title' => $attributes['title'] ?? ('Test alert '.$this->unique()),
            'message' => $attributes['message'] ?? 'Something happened.',
            'notification_type' => $attributes['notification_type'] ?? 'info',
            'category' => $attributes['category'] ?? 'workflow',
            'entity_type' => $attributes['entity_type'] ?? null,
            'entity_id' => $attributes['entity_id'] ?? null,
            'link_url' => $attributes['link_url'] ?? null,
            'is_read' => 0,
            'expires_at' => $attributes['expires_at'] ?? null,
            'created_at' => now(),
        ]);
    }

    private function aCreditExpiringIn(int $days): int
    {
        $supplierId = DB::table('suppliers')->where('company_id', 1)->value('supplier_id');
        $bankId = DB::table('banks')->value('bank_id');

        return DB::table('letters_of_credit')->insertGetId([
            'company_id' => 1,
            'lc_number' => 'TLC-'.$this->unique(),
            'supplier_id' => $supplierId,
            'issuing_bank_id' => $bankId,
            'lc_type' => 'Sight',
            'currency_code' => 'USD',
            'lc_amount' => 50000,
            'original_amount' => 50000,
            'application_date' => now()->subMonths(2)->toDateString(),
            'issue_date' => now()->subMonths(2)->toDateString(),
            'expiry_date' => now()->addDays($days)->toDateString(),
            'status' => 'Issued',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
