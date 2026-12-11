<?php

namespace App\Console\Commands;

use App\Exceptions\DomainRuleException;
use App\Models\SampleRound;
use App\Models\User;
use App\Services\SampleService;
use App\Support\ActingContext;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Sample rounds for orders the master schedule already carries.
 *
 * The sample screens were empty: the schedule brought in two and a half
 * thousand orders and not one sample, because the workbook does not record the
 * sampling — the sample room's own sheet does. This opens a round for orders
 * that are waiting on one, so the board, the cycle and the status report have
 * real orders on them from the first sign-in.
 *
 * Nothing here is invented. The buyer, the style, the merchandiser, the date
 * the sample is needed by and where the yarn and trims stand all come off the
 * order. What this decides is only how far each round has got, so that the
 * board shows every state a sample passes through rather than twelve identical
 * rows: some still with the merchandiser, some with the people making them,
 * some with the buyer, one approved and one sent back.
 *
 * Every round it opens carries the same remark, so `--remove` can take exactly
 * these out again and leave anything the factory has since raised alone.
 */
class OpenSampleRoundsFromSchedule extends Command
{
    protected $signature = 'erp:open-sample-rounds
                            {--count=12 : How many rounds to open}
                            {--remove : Take the rounds this command opened out again}
                            {--dry-run : Show what would be opened and open nothing}';

    protected $description = 'Open sample rounds for orders from the master schedule that have none';

    /** What marks a round as this command's, for --remove. */
    private const MARK = 'Raised from the master schedule.';

    /** A sample is wanted well before the order is inspected. */
    private const DAYS_BEFORE_INSPECTION = 21;

    public function handle(SampleService $samples): int
    {
        ActingContext::runAsConsole();

        if ($this->option('remove')) {
            return $this->remove();
        }

        $candidates = $this->candidates((int) $this->option('count'));

        if ($candidates === []) {
            $this->warn('Every order that could take a sample round already has one.');

            return self::SUCCESS;
        }

        $phases = DB::table('sample_phases')->pluck('phase_id', 'phase_code')->all();
        $today = CarbonImmutable::today();
        $plan = [];

        foreach ($candidates as $i => $order) {
            $plan[] = [
                'order' => $order,
                // Development for most: that is where a buyer's idea goes. The
                // rest sit where a running order's sampling actually is.
                'phase' => ['DEVELOPMENT', 'DEVELOPMENT', 'SMS', 'PRE_PROD'][$i % 4],
                'stage' => $i % 6,
                'qty' => [2, 3, 4][$i % 3],
            ];
        }

        $this->table(
            ['Buyer', 'Style', 'Phase', 'Merchandiser', 'Wanted by', 'Will stand at'],
            array_map(fn (array $row) => [
                $row['order']->buyer_name,
                $row['order']->style_no,
                $row['phase'],
                $row['order']->merchandiser_name ?? '—',
                $this->wantedBy($row['order'], $today),
                $this->stageName($row['stage']),
            ], $plan),
        );

        if ($this->option('dry-run')) {
            $this->warn('Dry run: '.count($plan).' rounds would be opened, and none were.');

            return self::SUCCESS;
        }

        $opened = 0;

        foreach ($plan as $row) {
            try {
                $this->open($samples, $row, $phases, $today);
                $opened++;
            } catch (DomainRuleException $e) {
                $this->warn("{$row['order']->style_no}: {$e->getMessage()}");
            } catch (Throwable $e) {
                $this->error("{$row['order']->style_no}: {$e->getMessage()}");
            } finally {
                ActingContext::clearDatabaseBinding();
                ActingContext::set(null, null);
            }
        }

        $this->info("{$opened} sample rounds opened, against orders from the schedule.");
        $this->line('Sample → Sample Rounds, and the status board beside it.');

        return self::SUCCESS;
    }

    /**
     * Orders that could take a sample round: confirmed business, a style of
     * their own company, an inspection far enough ahead, and no round yet.
     *
     * One per style — a style ordered for three months is one sample, not three
     * — and at most two per buyer, so the board is not four rows of Bestseller.
     *
     * @return array<int, object>
     */
    private function candidates(int $count): array
    {
        $rows = DB::table('purchase_orders as po')
            ->join('styles as s', 's.style_id', '=', 'po.style_id')
            ->join('buyers as b', 'b.buyer_id', '=', 'po.buyer_id')
            // A style is recorded under the company whose order first named it,
            // and a company sees its own. A round raised in one company against
            // the other's style shows a blank where the style should be, so the
            // two are kept together.
            ->whereColumn('s.company_id', 'po.company_id')
            ->whereNull('po.deleted_at')
            ->where('po.is_cancelled', 0)
            ->where('po.order_qty', '>', 0)
            ->whereNotNull('po.inspection_date')
            // Far enough ahead that the sample is genuinely still wanted: an
            // order inspected next week is not one the sample room is opening a
            // development round for.
            ->where('po.inspection_date', '>=', CarbonImmutable::today()->addDays(self::DAYS_BEFORE_INSPECTION)->toDateString())
            ->whereNotExists(fn ($q) => $q->from('sample_rounds as sr')
                ->whereColumn('sr.style_id', 'po.style_id')
                ->whereColumn('sr.buyer_id', 'po.buyer_id'))
            ->groupBy('po.buyer_id', 'po.style_id', 'b.buyer_name', 's.style_no')
            ->selectRaw(
                'po.buyer_id, po.style_id, b.buyer_name, s.style_no,
                 MIN(po.company_id) AS company_id,
                 MIN(po.inspection_date) AS inspection_date,
                 MIN(po.merchandiser_name) AS merchandiser_name,
                 MIN(po.brand_id) AS brand_id,
                 MIN(po.gauge_id) AS gauge_id,
                 MIN(po.yarn_local_status) AS yarn_position,
                 MIN(po.trims_eta) AS trims_position,
                 MIN(po.item_name_code) AS item_name'
            )
            ->orderBy('inspection_date')
            ->limit(max($count, 1) * 12)
            ->get();

        $picked = [];
        $perBuyer = [];

        foreach ($rows as $row) {
            if (count($picked) >= $count) {
                break;
            }

            $seen = $perBuyer[$row->buyer_id] ?? 0;

            if ($seen >= 2) {
                continue;
            }

            $perBuyer[$row->buyer_id] = $seen + 1;
            $picked[] = $row;
        }

        return $picked;
    }

    /**
     * Open one round and carry it as far as its stage says.
     *
     * @param  array<string, mixed>  $row
     * @param  array<string, int>  $phases
     */
    private function open(SampleService $samples, array $row, array $phases, CarbonImmutable $today): void
    {
        $order = $row['order'];
        // The round belongs to the company the order is being made in, and to
        // the merchandiser the schedule says is handling it — so it lands in
        // their own "waiting for me" rather than in nobody's.
        $merchandiser = $this->merchandiserFor($order->merchandiser_name);

        ActingContext::set($merchandiser, (int) $order->company_id, 'sample-rounds');
        ActingContext::bindToDatabase();

        $wantedBy = $this->wantedBy($order, $today);

        ['round' => $round] = $samples->openRound(
            (int) $order->buyer_id,
            (int) $order->style_id,
            null,
            (float) $row['qty'],
            null,
            [],
            array_filter([
                'brand_id' => $order->brand_id,
                'merchandiser_id' => $merchandiser?->getKey(),
                'merchandiser_name' => $merchandiser === null ? $order->merchandiser_name : null,
                'required_by_date' => $wantedBy,
                'yarn_position' => $order->yarn_position,
                'trims_position' => $order->trims_position,
                'remarks' => self::MARK,
            ], fn ($value) => $value !== null && $value !== ''),
            $phases[$row['phase']] ?? null,
        );

        $this->carry($samples, $round, (int) $row['stage'], $today);
    }

    /**
     * How far along this one is.
     *
     * A board on which every row says the same thing teaches nobody how the
     * cycle runs; these are the states a sample passes through, one each.
     */
    private function carry(SampleService $samples, SampleRound $round, int $stage, CarbonImmutable $today): void
    {
        if ($stage === 0) {
            return; // Just raised, still with the merchandiser.
        }

        $maker = $round->phase?->made_by === 'Designer' ? 'Designer' : 'Sample Section';

        $round = $samples->handOver($round, $maker, null, 'Passed on to be made.');

        if ($stage === 1) {
            return; // Being made.
        }

        $round = $samples->handOver($round, 'Merchandiser', null, 'Sample back from the floor.');

        if ($stage === 2) {
            return; // Back, and being checked before it goes out.
        }

        $round = $samples->handOver($round, 'Buyer', null, 'Sent to the buyer.');
        $round = $samples->submit($round, $today->subDays(4)->toDateString());

        if ($stage === 3) {
            return; // With the buyer, waiting.
        }

        // Style, size and colour are answered one by one, the way a buyer
        // answers them: a sample can be right in shape and wrong in length.
        $samples->recordFeedback($round, $stage === 4
            ? [
                ['aspect' => 'Style', 'verdict' => 'Accepted', 'comment' => 'Shape and length as asked.'],
                ['aspect' => 'Size', 'verdict' => 'Accepted', 'comment' => null],
                ['aspect' => 'Colour', 'verdict' => 'Accepted', 'comment' => 'Matches the swatch.'],
            ]
            : [
                ['aspect' => 'Style', 'verdict' => 'Accepted', 'comment' => null],
                ['aspect' => 'Size', 'verdict' => 'Rejected', 'comment' => 'Body length 2 cm long.'],
                ['aspect' => 'Colour', 'verdict' => 'Change Requested', 'comment' => 'Navy reads too dark beside the swatch.'],
            ], $today->subDay()->toDateString());

        $samples->decide(
            $round,
            $stage === 4 ? 'Approved' : 'Rejected',
            $today->subDay()->toDateString(),
            $stage === 4 ? 'Approved as sent.' : 'Body length 2 cm long; navy to be matched to the swatch.',
            null,
        );
    }

    /** The account of the person the schedule names, where they have one. */
    private function merchandiserFor(?string $name): ?User
    {
        if ($name === null || trim($name) === '') {
            return null;
        }

        return User::query()
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->where('full_name', trim(explode('/', $name)[0]))
            ->first();
    }

    /** Three weeks before the order is inspected, and never in the past. */
    private function wantedBy(object $order, CarbonImmutable $today): string
    {
        $wanted = CarbonImmutable::parse($order->inspection_date)->subDays(self::DAYS_BEFORE_INSPECTION);

        return $wanted->lt($today) ? $today->addWeek()->toDateString() : $wanted->toDateString();
    }

    private function stageName(int $stage): string
    {
        return [
            'With the merchandiser',
            'Being made',
            'Back, being checked',
            'With the buyer',
            'Approved',
            'Sent back — second round open',
        ][$stage];
    }

    private function remove(): int
    {
        $rounds = SampleRound::query()->where('remarks', self::MARK)->pluck('sample_round_id')->all();

        if ($rounds === []) {
            $this->info('There are none of these rounds to remove.');

            return self::SUCCESS;
        }

        // A rejection opens the next round, and that one is this command's
        // doing too even though it carries the merchandiser's own remark.
        $followOn = SampleRound::query()->whereIn('previous_round_id', $rounds)->pluck('sample_round_id')->all();
        $all = array_unique(array_merge($rounds, $followOn));

        if ($this->option('dry-run')) {
            $this->warn(count($all).' rounds would be removed, and none were.');

            return self::SUCCESS;
        }

        $held = DB::table('purchase_orders')->whereIn('approved_sample_round_id', $all)->count()
            + DB::table('raw_material_requirements')->whereIn('sample_round_id', $all)->count();

        if ($held > 0) {
            $this->error("{$held} orders or requirements now stand on these rounds. Nothing was removed.");

            return self::FAILURE;
        }

        $removed = SampleRound::query()->whereIn('sample_round_id', $all)->delete();

        $this->info("{$removed} sample rounds removed.");

        return self::SUCCESS;
    }
}
