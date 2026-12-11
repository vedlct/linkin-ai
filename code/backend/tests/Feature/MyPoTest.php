<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * My PO: the master schedule cut down to one merchandiser.
 *
 * An order is theirs when BYR NAME names them — the merchandiser after the
 * dash, alone or with a colleague — or when they raised it. Nobody else's.
 */
class MyPoTest extends TestCase
{
    private function order(string $month, ?string $merchandiser, ?int $createdBy = null): int
    {
        $styleId = $this->makeStyle();

        return DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            'po_number' => 'MY-'.$this->unique(),
            'buyer_id' => DB::table('styles')->where('style_id', $styleId)->value('buyer_id'),
            'style_id' => $styleId,
            'order_type' => 'BULK',
            'status_id' => DB::table('po_statuses')->where('status_code', 'CREATED')->value('status_id'),
            'order_qty' => 1000,
            'order_date' => $month,
            'schedule_month' => $month,
            'merchandiser_name' => $merchandiser,
            'created_by' => $createdBy,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_the_po_list_shows_a_merchandiser_only_their_own_orders(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        ['token' => $admin] = $this->signIn('admin@linkin.ai', companyId: 1);
        $name = strtoupper((string) DB::table('users')->where('email', 'merch@linkin.ai')->value('full_name'));

        $theirs = $this->order('2040-06-01', $name);
        $other = $this->order('2040-06-01', 'SOMEBODY ELSE');

        $listed = fn (string $token) => collect($this->getJson('/api/v1/orders?per_page=1000', $this->as($token))->assertOk()->json('data'))->pluck('po_id');

        $this->assertContains($theirs, $listed($merch)->all());
        $this->assertNotContains($other, $listed($merch)->all());

        // Everyone else still sees the whole order book.
        $this->assertContains($other, $listed($admin)->all());
    }

    /** @return int[] */
    private function mine(string $token): array
    {
        return collect($this->getJson('/api/v1/my-orders/schedule', $this->as($token))->assertOk()->json('data.months'))
            ->flatMap(fn ($month) => array_column($month['rows'], 'po_id'))
            ->all();
    }

    public function test_a_merchandiser_sees_the_orders_that_name_them_and_the_ones_they_raised(): void
    {
        ['token' => $merch, 'user' => $user] = $this->signIn('merch@linkin.ai', companyId: 1);
        $name = strtoupper((string) DB::table('users')->where('email', 'merch@linkin.ai')->value('full_name'));
        $userId = (int) DB::table('users')->where('email', 'merch@linkin.ai')->value('user_id');

        $alone = $this->order('2040-01-01', $name);
        $shared = $this->order('2040-02-01', 'SOMEBODY/'.$name);
        $prefixed = $this->order('2040-02-01', 'NOS '.$name);
        $raised = $this->order('2040-03-01', 'SOMEBODY ELSE', $userId);
        $other = $this->order('2040-01-01', 'SOMEBODY ELSE');

        $mine = $this->mine($merch);

        foreach ([$alone, $shared, $prefixed, $raised] as $poId) {
            $this->assertContains($poId, $mine);
        }

        $this->assertNotContains($other, $mine);

        // Month by month, as the schedule lays them out.
        $months = collect($this->getJson('/api/v1/my-orders/schedule', $this->as($merch))->json('data.months'))->keyBy('key');
        $this->assertSame('JANUARY 2040', $months['2040-01']['label']);
        $this->assertContains($shared, array_column($months['2040-02']['rows'], 'po_id'));
    }
}
