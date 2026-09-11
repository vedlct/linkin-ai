<?php

namespace App\Http\Controllers;

use App\Models\SampleAttachment;
use App\Models\SamplePhase;
use App\Models\SampleRound;
use App\Services\SampleService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

class SampleController extends Controller
{
    public function __construct(private readonly SampleService $samples) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:30'],
            // 200 to match the orders list. The screen has no pager yet and
            // asks for the whole set in one call; a lower cap here refused the
            // request outright and the page showed only "could not load".
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = SampleRound::query()
            ->withRoundTotals()
            ->with($this->boardRelations())
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->orderByDesc('sample_round_id')
            ->paginate($filters['per_page'] ?? 25);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($r) => $this->summary($r))->values()
        );
    }

    /**
     * The sample status board — the workbook the merchandising team circulates.
     *
     * Grouped the way the sheets are cut: by brand where a buyer runs several,
     * by buyer where it does not. Returned as groups rather than as a flat list
     * the client has to bucket itself, because the grouping is the report — a
     * sheet per buyer/brand is what the recipients read and what gets exported.
     *
     * Unpaginated on purpose. The whole point is a full picture as at today, and
     * the source workbook's largest sheet is a few hundred rows; a page boundary
     * through the middle of a buyer's sheet would be worse than the volume.
     */
    public function statusReport(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer_id' => ['nullable', 'integer'],
            'brand' => ['nullable', 'string', 'max:80'],
            'brand_id' => ['nullable', 'integer'],
            'phase_id' => ['nullable', 'integer'],
            'custody' => ['nullable', 'in:Merchandiser,Designer,Sample Section,Buyer,Closed'],
            'merchandiser_id' => ['nullable', 'integer'],
            'sample_type_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:30'],
            'priority' => ['nullable', 'in:Normal,High,First Priority,Urgent,Fire Urgent'],
            'required_from' => ['nullable', 'date'],
            'required_to' => ['nullable', 'date', 'after_or_equal:required_from'],
            // Everything still owed, whatever its dates — the question most
            // often asked of this board.
            'outstanding_only' => ['nullable', 'boolean'],
        ]);

        $rounds = SampleRound::query()
            ->withRoundTotals()
            ->with($this->boardRelations())
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['brand_id'] ?? null, fn ($q, $v) => $q->where('brand_id', $v))
            // The typed word still filters, for rows imported before the brand
            // existed on the list.
            ->when($filters['brand'] ?? null, fn ($q, $v) => $q->where('brand', $v))
            // Either half of a pair counts as theirs — a sheet owned by two
            // people is on both their lists.
            ->when($filters['merchandiser_id'] ?? null, fn ($q, $v) => $q->where(
                fn ($inner) => $inner->where('merchandiser_id', $v)->orWhere('merchandiser_2_id', $v)
            ))
            ->when($filters['phase_id'] ?? null, fn ($q, $v) => $q->where('phase_id', $v))
            ->when($filters['custody'] ?? null, fn ($q, $v) => $q->where('custody', $v))
            ->when($filters['sample_type_id'] ?? null, fn ($q, $v) => $q->where('sample_type_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['priority'] ?? null, fn ($q, $v) => $q->where('priority', $v))
            ->when($filters['required_from'] ?? null, fn ($q, $v) => $q->whereDate('required_by_date', '>=', $v))
            ->when($filters['required_to'] ?? null, fn ($q, $v) => $q->whereDate('required_by_date', '<=', $v))
            ->when($filters['outstanding_only'] ?? false, fn ($q) => $q
                ->whereNull('received_date')
                ->whereNotIn('status', ['Approved', 'Cancelled']))
            // The sheets read in date order within a buyer, oldest first, which
            // is the order the work is chased in.
            ->orderBy('buyer_id')
            ->orderBy('brand')
            ->orderByRaw('required_by_date IS NULL, required_by_date')
            ->orderBy('style_id')
            ->orderBy('round_number')
            ->get();

        $groups = $rounds
            // Grouped on the buyer as well as the label, not on the label
            // alone: two buyers may both sell a brand of the same name, and
            // merging their sheets would put one buyer's samples in front of
            // another.
            ->groupBy(fn (SampleRound $r) => $r->buyer_id.'|'.$r->reportGroup())
            ->map(fn ($rows, $key) => [
                'key' => $key,
                'group' => $rows->first()->reportGroup(),
                'buyer' => $rows->first()->buyer?->buyer_name,
                'brand' => $rows->first()->brand,
                'merchandisers' => $rows
                    ->map(fn (SampleRound $r) => $r->merchandiserLabel())
                    ->filter()->unique()->values(),
                'rows' => $rows->map(fn (SampleRound $r) => $this->boardRow($r))->values(),
                // The same sheet, cut by category. A buyer's sheet runs from
                // development to shipment at once, and "24 samples" says
                // nothing about which of those conversations is in trouble.
                'phases' => $this->phaseBreakdown($rows, false),
                'totals' => [
                    'samples' => $rows->count(),
                    'qty_required' => (float) $rows->sum(fn (SampleRound $r) => (float) $r->sample_qty),
                    'overdue' => $rows->filter(fn (SampleRound $r) => $r->isOverdue())->count(),
                    'delayed' => $rows->filter(fn (SampleRound $r) => ($r->delayDays() ?? 0) > 0)->count(),
                    'awaiting_yarn' => $rows->filter(fn (SampleRound $r) => ! $r->yarn_in_house)->count(),
                    'approved' => $rows->where('status', 'Approved')->count(),
                ],
            ])
            ->values();

        return ApiResponse::ok($groups, [
            // The workbook is titled by the day it went out; a board with no
            // date on it cannot be told from last week's.
            'as_at' => now()->toDateString(),
            'groups' => $groups->count(),
            'samples' => $rounds->count(),
            'overdue' => $rounds->filter(fn (SampleRound $r) => $r->isOverdue())->count(),
            'phases' => $this->phaseBreakdown($rounds, true),
        ]);
    }

    /**
     * The board counted by category, in the order sampling runs.
     *
     * Sampling does not stop when a design is settled — it carries on through
     * SMS, pre-production and shipment, and a merchandiser's real question is
     * "which category is stuck?", not "how many samples are there". This is the
     * answer to the first one.
     *
     * $ladder keeps the phases that have nothing in them. On the module
     * dashboard that is the point — an empty Pre-Production against a full
     * Development says where the work has reached. On a single sheet it is
     * noise, so the sheets get only the categories they actually have.
     *
     * @param  \Illuminate\Support\Collection<int, SampleRound>  $rounds
     * @return array<int, array<string, mixed>>
     */
    private function phaseBreakdown($rounds, bool $ladder): array
    {
        $counted = $rounds->groupBy(fn (SampleRound $r) => (int) $r->phase_id);

        $phases = $ladder
            ? SamplePhase::query()->where('is_active', 1)->orderBy('sequence_order')->get()
            : SamplePhase::query()
                ->whereIn('phase_id', $counted->keys()->filter()->all())
                ->orderBy('sequence_order')
                ->get();

        $breakdown = $phases->map(function (SamplePhase $phase) use ($counted) {
            $rows = $counted->get((int) $phase->phase_id, collect());

            return $this->phaseCounts(
                $phase->phase_name,
                $phase->phase_code,
                (int) $phase->phase_id,
                $phase->made_by,
                $rows,
            );
        })->values()->all();

        // Rows opened before the categories existed, or imported without one.
        // They are still somebody's work; leaving them out of the count would
        // make the board's own total disagree with the sum of its categories.
        $unfiled = $counted->get(0, collect());

        if ($unfiled->isNotEmpty()) {
            $breakdown[] = $this->phaseCounts('Uncategorised', null, null, null, $unfiled);
        }

        return $breakdown;
    }

    /**
     * @param  \Illuminate\Support\Collection<int, SampleRound>  $rows
     * @return array<string, mixed>
     */
    private function phaseCounts(
        string $name,
        ?string $code,
        ?int $phaseId,
        ?string $madeBy,
        $rows
    ): array {
        return [
            'phase_id' => $phaseId,
            'phase' => $name,
            'phase_code' => $code,
            'made_by' => $madeBy,
            'samples' => $rows->count(),
            'styles' => $rows->pluck('style_id')->unique()->count(),
            // Still owed: not back, and no verdict that ends it.
            'outstanding' => $rows->filter(fn (SampleRound $r) => ! $r->received_date
                && ! in_array($r->status, ['Approved', 'Cancelled'], true))->count(),
            'overdue' => $rows->filter(fn (SampleRound $r) => $r->isOverdue())->count(),
            'with_buyer' => $rows->where('custody', 'Buyer')->count(),
            'with_maker' => $rows->whereIn('custody', ['Designer', 'Sample Section'])->count(),
            'approved' => $rows->where('status', 'Approved')->count(),
        ];
    }

    public function show(int $id): JsonResponse
    {
        $round = SampleRound::query()
            ->withRoundTotals()
            ->with([
                ...$this->boardRelations(),
                'items.colour', 'items.size', 'previousRound',
                'handovers.handedBy:user_id,full_name',
                'handovers.receivedBy:user_id,full_name',
                'developmentRound:sample_round_id,round_number,style_id',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->detail($round));
    }

    /**
     * Everything a status line needs to read as a sentence rather than as ids.
     *
     * @return array<int, string>
     */
    private function boardRelations(): array
    {
        return [
            'buyer:buyer_id,buyer_name',
            'style:style_id,style_no,style_name',
            'phase:phase_id,phase_code,phase_name,sequence_order,made_by',
            'sampleType:sample_type_id,type_code,type_name',
            'brandRecord:brand_id,buyer_id,brand_code,brand_name',
            'feedback',
            'merchandiser:user_id,full_name',
            'merchandiser2:user_id,full_name',
            'designer:user_id,full_name',
            'designer2:user_id,full_name',
            'attachments',
            'attachments.uploader:user_id,full_name',
            'handovers',
            'approval',
        ];
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'buyer_id' => ['required', 'integer'],
            'style_id' => ['required', 'integer'],
            'phase_id' => ['nullable', 'integer', 'exists:sample_phases,phase_id'],
            'sample_name' => ['nullable', 'string', 'max:80'],
            'sample_qty' => ['nullable', 'numeric', 'min:0.01'],
            'previous_round_id' => ['nullable', 'integer'],
            'items' => ['nullable', 'array'],
            'items.*.colour_id' => ['nullable', 'integer'],
            'items.*.size_id' => ['nullable', 'integer'],
            'items.*.quantity' => ['nullable', 'numeric', 'min:0.01'],
            'items.*.remarks' => ['nullable', 'string', 'max:255'],
        ] + $this->boardRules());

        $result = $this->samples->openRound(
            $data['buyer_id'],
            $data['style_id'],
            $data['sample_name'] ?? null,
            (float) ($data['sample_qty'] ?? 1),
            $data['previous_round_id'] ?? null,
            $data['items'] ?? [],
            $this->boardInput($request, $data),
            $data['phase_id'] ?? null,
        );

        return response()->json([
            'data' => $this->detail($result['round']),
            // The warning is advice, not a refusal: a style past the usual
            // number of rounds is worth someone's attention, but the round is
            // opened either way.
            'meta' => array_filter(['warning' => $result['warning']]),
        ], 201);
    }

    /**
     * Revise the status board on a round already open.
     *
     * Separate from decide() because a position report is not a verdict. The
     * yarn arriving, the buyer moving a date and a quality note being added all
     * happen repeatedly on one round; the buyer's decision happens once.
     */
    public function update(int $id, Request $request): JsonResponse
    {
        $data = $request->validate($this->boardRules());

        $round = SampleRound::query()->findOrFail($id);
        $round = $this->samples->updateBoard($round, $this->boardInput($request, $data));

        return ApiResponse::ok($this->detail($round));
    }

    public function submit(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'submitted_date' => ['nullable', 'date'],
        ]);

        $round = SampleRound::query()->findOrFail($id);
        $round = $this->samples->submit($round, $data['submitted_date'] ?? null);

        return ApiResponse::ok($this->detail($round->load($this->boardRelations())));
    }

    public function decide(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'decision' => ['required', 'in:Approved,Rejected,Revision Requested'],
            'decision_date' => ['required', 'date'],
            'remarks' => ['nullable', 'string', 'max:1000'],
            'buyer_reference' => ['nullable', 'string', 'max:80'],
        ]);

        $round = SampleRound::query()->findOrFail($id);

        $result = $this->samples->decide(
            $round,
            $data['decision'],
            $data['decision_date'],
            $data['remarks'] ?? null,
            $data['buyer_reference'] ?? null,
        );

        return ApiResponse::ok([
            'round' => $this->detail($result['round']->load($this->boardRelations())),
            'next_round' => $result['next_round']
                ? $this->summary($result['next_round'])
                : null,
        ], array_filter(['warning' => $result['warning']]));
    }

    /**
     * Open the next sampling category from a settled one.
     *
     * The client's rule: sampling does not finish when the design is settled. An
     * approved development design is what the SMS product is made from; the SMS
     * round is answered by the buyer in its own right, then pre-production, then
     * shipment. Each is a fresh conversation with its own round 1, so this opens
     * a round rather than moving the old one on.
     *
     * A merchandiser calls it. The settled round is not touched.
     */
    public function advancePhase(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            // Given only when skipping a category — a factory that runs no SMS
            // for this buyer goes straight to pre-production.
            'phase_id' => ['nullable', 'integer', 'exists:sample_phases,phase_id'],
            'sample_name' => ['nullable', 'string', 'max:80'],
            'sample_qty' => ['nullable', 'numeric', 'min:0.01'],
        ] + $this->boardRules());

        $round = SampleRound::query()->with('phase')->findOrFail($id);

        $result = $this->samples->advanceToNextPhase(
            $round,
            $data['phase_id'] ?? null,
            $data['sample_name'] ?? null,
            isset($data['sample_qty']) ? (float) $data['sample_qty'] : null,
            $this->boardInput($request, $data),
        );

        return response()->json([
            'data' => $this->detail($result['round']->load($this->boardRelations())),
            'meta' => array_filter([
                'warning' => $result['warning'],
                'from_round_id' => $round->sample_round_id,
            ]),
        ], 201);
    }

    /**
     * Pass the sample to the next pair of hands.
     *
     * The cycle the client works to: the merchandiser hands the buyer's idea to
     * the designer team, the designer team hands a sample back, the merchandiser
     * sends it to the buyer. Each pass is recorded, so "how long has the designer
     * had it" is a question the system can answer.
     */
    public function handOver(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'to' => ['required', 'in:Merchandiser,Designer,Sample Section,Buyer'],
            'received_by' => ['nullable', 'integer', 'exists:users,user_id'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $round = SampleRound::query()->findOrFail($id);

        $round = $this->samples->handOver(
            $round,
            $data['to'],
            $data['received_by'] ?? null,
            $data['remarks'] ?? null,
        );

        return ApiResponse::ok($this->detail($round));
    }

    /**
     * Record what the buyer said about style, size and colour.
     *
     * Separate from the verdict: a buyer comments long before they decide, and
     * a round can pass on two aspects while the third sends it back. One row per
     * aspect is what lets the next sample be made by someone who was not in the
     * conversation.
     */
    public function recordFeedback(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'received_on' => ['nullable', 'date'],
            'aspects' => ['required', 'array', 'min:1'],
            'aspects.*.aspect' => ['required', 'in:Style,Size,Colour,Other'],
            'aspects.*.verdict' => ['required', 'in:Accepted,Change Requested,Rejected'],
            'aspects.*.comment' => ['nullable', 'string', 'max:1000'],
        ]);

        $round = SampleRound::query()->findOrFail($id);

        $this->samples->recordFeedback(
            $round,
            $data['aspects'],
            $data['received_on'] ?? null,
        );

        return ApiResponse::ok($this->detail(
            $round->refresh()->load([...$this->boardRelations(), 'handovers'])
        ));
    }

    /**
     * The sampling history — every style, or one of them.
     *
     * Every phase, every round, who held it and what the buyer said, which is
     * what "keep track of the client's feedback until shipment" means when it is
     * asked of a system rather than of somebody's memory.
     *
     * A style is no longer required. It was, and that made the screen a lookup:
     * a person had to know which style they wanted before it would tell them
     * anything, which is the wrong way round — the question is usually "what is
     * going on?" and only then "with this one". Without a style it answers for
     * all of them, newest first, and the filters narrow it.
     *
     * The reply is a list of styles either way. One style is a list of one, so
     * the screen has a single shape to draw rather than two.
     */
    public function cycle(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'style_id' => ['nullable', 'integer'],
            'buyer_id' => ['nullable', 'integer'],
            'phase_id' => ['nullable', 'integer'],
            'custody' => ['nullable', 'in:Merchandiser,Designer,Sample Section,Buyer,Closed'],
            // Whether the buyer has ruled on the round yet.
            'outcome' => ['nullable', 'in:open,settled'],
            'search' => ['nullable', 'string', 'max:60'],
            // How many styles to draw. The whole history of a season is a long
            // page, and a person reads the top of it.
            'limit' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $limit = (int) ($filters['limit'] ?? 40);

        $rounds = SampleRound::query()
            ->withRoundTotals()
            ->with([...$this->boardRelations(), 'handovers.handedBy:user_id,full_name', 'developmentRound',
                'statusTrail.changedBy:user_id,full_name'])
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('sample_rounds.style_id', $v))
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('sample_rounds.buyer_id', $v))
            ->when($filters['phase_id'] ?? null, fn ($q, $v) => $q->where('sample_rounds.phase_id', $v))
            ->when($filters['custody'] ?? null, fn ($q, $v) => $q->where('sample_rounds.custody', $v))
            // "Not yet decided" is the queue; "already decided" is the archive.
            ->when(($filters['outcome'] ?? null) === 'open', fn ($q) => $q
                ->whereNotIn('sample_rounds.status', ['Approved', 'Rejected', 'Cancelled']))
            ->when(($filters['outcome'] ?? null) === 'settled', fn ($q) => $q
                ->whereIn('sample_rounds.status', ['Approved', 'Rejected', 'Cancelled']))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q
                ->whereHas('style', fn ($s) => $s
                    ->where('style_no', 'like', '%'.$v.'%')
                    ->orWhere('style_name', 'like', '%'.$v.'%')))
            ->join('sample_phases', 'sample_phases.phase_id', '=', 'sample_rounds.phase_id')
            ->orderBy('sample_phases.sequence_order')
            ->orderBy('sample_rounds.round_number')
            ->select('sample_rounds.*')
            ->get();

        // Styles in the order they were last worked on, so what is moving is at
        // the top. A style whose last round was in January is not what someone
        // opening this screen in July is looking for.
        $byStyle = $rounds
            ->groupBy(fn (SampleRound $r) => (int) $r->style_id)
            ->sortByDesc(fn ($rows) => $rows->max('sample_round_id'));

        $total = $byStyle->count();

        $styles = $byStyle
            ->take($limit)
            ->map(function ($rows) {
                $phases = $rows
                    ->groupBy(fn (SampleRound $r) => $r->phase?->phase_code ?? 'UNASSIGNED')
                    ->map(fn ($inPhase) => [
                        'phase' => $inPhase->first()->phase?->phase_name,
                        'phase_code' => $inPhase->first()->phase?->phase_code,
                        'made_by' => $inPhase->first()->phase?->made_by,
                        'rounds' => $inPhase->map(fn (SampleRound $r) => $this->detail($r))->values(),
                        'settled' => $inPhase->contains(fn (SampleRound $r) => $r->status === 'Approved'),
                    ])
                    ->values();

                $first = $rows->first();

                return [
                    'style_id' => $first->style_id,
                    'style_no' => $first->style?->style_no,
                    'style_name' => $first->style?->style_name,
                    'buyer' => $first->buyer?->buyer_name,
                    'buyer_id' => $first->buyer_id,
                    'rounds' => $rows->count(),
                    // Where this style's conversation stands.
                    'current_phase' => $phases->first(fn ($p) => ! $p['settled'])['phase'] ?? null,
                    'custody' => $rows->sortByDesc('sample_round_id')->first()?->custody,
                    'last_moved_at' => $rows->max(fn (SampleRound $r) => $r->custody_since?->toDateTimeString()),
                    'phases' => $phases,
                ];
            })
            ->values();

        return ApiResponse::ok($styles, [
            'as_at' => now()->toDateString(),
            'styles' => $total,
            'styles_shown' => $styles->count(),
            'rounds' => $rounds->count(),
            'buyers' => $rounds->pluck('buyer_id')->unique()->count(),
            // True when there is more history than was drawn, so the screen can
            // say so rather than quietly ending.
            'truncated' => $total > $styles->count(),
        ]);
    }

    /**
     * Attach a photograph or a document to a round.
     *
     * A sample is judged on how it looks, so what settles an argument is
     * usually the buyer's marked-up photograph of the garment. Kept with the
     * round rather than in somebody's inbox, it is still there when the same
     * question comes up on round three.
     */
    public function attach(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            // 15 MB: a phone photograph of a garment is 3–8 MB, and a buyer's
            // comment sheet scanned at the other end is rarely more.
            'file' => ['required', 'file', 'max:15360'],
            'kind' => ['nullable', 'in:Sample Photo,Buyer Comment,Tech Pack,Other'],
            'caption' => ['nullable', 'string', 'max:255'],
        ]);

        $round = SampleRound::query()->findOrFail($id);

        $attachment = $this->samples->attach(
            $round,
            $data['file'],
            $data['kind'] ?? 'Other',
            $data['caption'] ?? null,
        );

        return response()->json(['data' => $this->attachmentOf($attachment)], 201);
    }

    /**
     * Hand a file back.
     *
     * Streamed through here rather than served from a public folder: the round
     * is company-scoped, so finding it at all is the permission check, and an
     * unreleased garment's photograph never sits on a guessable URL.
     */
    public function downloadAttachment(int $id, int $attachmentId): StreamedResponse
    {
        $round = SampleRound::query()->findOrFail($id);

        $attachment = $round->attachments()->where('attachment_id', $attachmentId)->firstOrFail();

        return $this->samples->download($attachment);
    }

    public function deleteAttachment(int $id, int $attachmentId): JsonResponse
    {
        $round = SampleRound::query()->findOrFail($id);

        $attachment = $round->attachments()->where('attachment_id', $attachmentId)->firstOrFail();

        $this->samples->detach($attachment);

        return ApiResponse::noContent();
    }

    /**
     * Validation for the status-board columns, shared by open and update.
     *
     * All nullable: the workbook is filled in over days, not at once. A sample
     * is raised with a style and a date, the yarn position lands a week later,
     * the merchandiser's comment only once the buyer has looked at it.
     */
    private function boardRules(): array
    {
        return [
            'brand' => ['nullable', 'string', 'max:80'],
            'brand_id' => ['nullable', 'integer', 'exists:buyer_brands,brand_id'],
            'sample_type_id' => ['nullable', 'integer', 'exists:sample_types,sample_type_id'],
            'merchandiser_id' => ['nullable', 'integer', 'exists:users,user_id'],
            'merchandiser_2_id' => ['nullable', 'integer', 'exists:users,user_id', 'different:merchandiser_id'],
            // The typed names stay accepted: an imported sheet names people who
            // have no login, and a row with no owner at all is worse than one
            // owned by a name.
            'merchandiser_name' => ['nullable', 'string', 'max:120'],
            'designer_id' => ['nullable', 'integer', 'exists:users,user_id'],
            'designer_2_id' => ['nullable', 'integer', 'exists:users,user_id', 'different:designer_id'],
            'designer_name' => ['nullable', 'string', 'max:120'],
            'yarn_position' => ['nullable', 'string', 'max:255'],
            'yarn_in_house' => ['nullable', 'boolean'],
            'trims_position' => ['nullable', 'string', 'max:255'],
            'trims_in_house' => ['nullable', 'boolean'],
            'required_by_date' => ['nullable', 'date'],
            'tp_sending_date' => ['nullable', 'date'],
            'received_date' => ['nullable', 'date'],
            'priority' => ['nullable', 'in:Normal,High,First Priority,Urgent,Fire Urgent'],
            'priority_note' => ['nullable', 'string', 'max:255'],
            'merchandiser_comment' => ['nullable', 'string', 'max:500'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ];
    }

    /**
     * The board columns the caller actually sent.
     *
     * Keyed off the request rather than the validated array so that an explicit
     * null survives: clearing a priority note is an edit, and a filter that
     * dropped nulls would make it impossible to undo one.
     *
     * @param  array<string, mixed>  $validated
     * @return array<string, mixed>
     */
    private function boardInput(Request $request, array $validated): array
    {
        $sent = [];

        foreach (array_keys($this->boardRules()) as $column) {
            if ($request->exists($column)) {
                $sent[$column] = $validated[$column] ?? null;
            }
        }

        return $sent;
    }

    private function summary(SampleRound $r): array
    {
        $next = $r->status === 'Approved' ? $r->phase?->next() : null;

        return [
            'sample_round_id' => $r->sample_round_id,
            'phase' => $r->phase?->phase_name,
            'phase_code' => $r->phase?->phase_code,
            'phase_id' => $r->phase_id,
            'phase_made_by' => $r->phase?->made_by,
            'development_round_id' => $r->development_round_id,
            // Sampling carries on past a settled design, so an approved round
            // is a beginning as much as an end: this is the category that comes
            // next, offered to the merchandiser rather than opened behind them.
            'next_phase' => $next ? [
                'phase_id' => $next->phase_id,
                'phase' => $next->phase_name,
                'made_by' => $next->made_by,
            ] : null,
            'custody' => $r->custody,
            'custody_since' => $r->custody_since?->toDateTimeString(),
            'days_in_custody' => $r->daysInCustody(),
            'round_number' => $r->round_number,
            'sample_name' => $r->sample_name,
            'sample_type' => $r->sampleType?->type_name,
            'sample_type_id' => $r->sample_type_id,
            'buyer' => $r->buyer?->buyer_name,
            'brand' => $r->brandLabel(),
            'brand_id' => $r->brand_id,
            'brand_name' => $r->brand,
            'report_group' => $r->reportGroup(),
            'merchandiser' => $r->merchandiserLabel(),
            'merchandiser_id' => $r->merchandiser_id,
            'merchandiser_2_id' => $r->merchandiser_2_id,
            'merchandiser_name' => $r->merchandiser_name,
            'designer' => $r->designerLabel(),
            'designer_id' => $r->designer_id,
            'designer_2_id' => $r->designer_2_id,
            'designer_name' => $r->designer_name,
            // How many rounds this style has run to. A sample on its fourth
            // attempt is the one thing the workbook cannot show, because a
            // spreadsheet row does not know about its siblings.
            'total_rounds' => $r->totalRounds(),
            'style_no' => $r->style?->style_no,
            'status' => $r->status,
            'is_final' => (bool) $r->is_final,
            'sample_qty' => $r->sample_qty,
            'yarn_position' => $r->yarn_position,
            'yarn_in_house' => (bool) $r->yarn_in_house,
            'trims_position' => $r->trims_position,
            'trims_in_house' => (bool) $r->trims_in_house,
            'required_by_date' => $r->required_by_date?->toDateString(),
            'tp_sending_date' => $r->tp_sending_date?->toDateString(),
            'received_date' => $r->received_date?->toDateString(),
            'submitted_date' => $r->submitted_date?->toDateString(),
            'priority' => $r->priority,
            'priority_note' => $r->priority_note,
            'merchandiser_comment' => $r->merchandiser_comment,
            'remarks' => $r->remarks,
            'delay_days' => $r->delayDays(),
            'is_overdue' => $r->isOverdue(),
            'decision' => $r->approval?->decision,
            'attachments' => $r->relationLoaded('attachments')
                ? $r->attachments->map(fn ($a) => $this->attachmentOf($a))->values()
                : [],
            // What the buyer said about the three things they judge.
            'feedback' => $r->relationLoaded('feedback')
                ? $r->feedback->map(fn ($f) => [
                    'feedback_id' => $f->feedback_id,
                    'aspect' => $f->aspect,
                    'verdict' => $f->verdict,
                    'comment' => $f->comment,
                    'received_on' => $f->received_on?->toDateString(),
                ])->values()
                : [],
            'open_aspects' => $r->relationLoaded('feedback') ? $r->openAspects() : [],
        ];
    }

    private function attachmentOf(SampleAttachment $a): array
    {
        return [
            'attachment_id' => $a->attachment_id,
            'sample_round_id' => $a->sample_round_id,
            'kind' => $a->kind,
            'file_name' => $a->file_name,
            'mime_type' => $a->mime_type,
            'file_size_bytes' => $a->file_size_bytes,
            'checksum_sha256' => $a->checksum_sha256,
            'is_image' => $a->isImage(),
            'caption' => $a->caption,
            'uploaded_by' => $a->uploader?->full_name,
            'uploaded_at' => $a->uploaded_at?->toDateTimeString(),
            // Relative: the client already knows the API's address, and a
            // stored absolute URL would be wrong the moment the host changes.
            'download_path' => "/samples/{$a->sample_round_id}/attachments/{$a->attachment_id}",
        ];
    }

    /**
     * One line of the status sheet, in the workbook's own column order.
     */
    private function boardRow(SampleRound $r): array
    {
        return $this->summary($r) + [
            'style_name' => $r->style?->style_name,
            'style_id' => $r->style_id,
            'buyer_id' => $r->buyer_id,
        ];
    }

    private function detail(SampleRound $r): array
    {
        return $this->summary($r) + [
            // The cycle as it happened: who passed the sample to whom, and when.
            'handovers' => $r->relationLoaded('handovers')
                ? $r->handovers->map(fn ($h) => [
                    'handover_id' => $h->handover_id,
                    'from' => $h->handed_from,
                    'to' => $h->handed_to,
                    'handed_at' => $h->handed_at?->toDateTimeString(),
                    'handed_by' => $h->handedBy?->full_name,
                    'received_by' => $h->receivedBy?->full_name,
                    'remarks' => $h->remarks,
                ])->values()
                : [],
            // Dated, in order, and only where it was asked for: the cycle
            // loads it, the board does not.
            'status_trail' => $r->relationLoaded('statusTrail')
                ? $r->statusTrail->map(fn ($step) => [
                    'history_id' => $step->history_id,
                    'from_status' => $step->from_status,
                    'to_status' => $step->to_status,
                    'from_custody' => $step->from_custody,
                    'to_custody' => $step->to_custody,
                    'changed_at' => $step->changed_at?->toDateTimeString(),
                    'changed_on' => $step->changed_at?->toDateString(),
                    'changed_by' => $step->changedBy?->full_name,
                    'days_in_previous' => $step->daysInPrevious(),
                    'is_custody_only' => $step->isCustodyOnly(),
                    'remarks' => $step->remarks,
                ])->values()
                : [],
            'buyer_id' => $r->buyer_id,
            'style_id' => $r->style_id,
            'style_name' => $r->style?->style_name,
            'previous_round_id' => $r->previous_round_id,
            'items' => $r->items->map(fn ($i) => [
                'item_id' => $i->item_id,
                'colour' => $i->colour?->colour_name,
                'colour_id' => $i->colour_id,
                'size' => $i->size?->size_label,
                'size_id' => $i->size_id,
                'quantity' => $i->quantity,
            ])->values(),
            'approval' => $r->approval ? [
                'decision' => $r->approval->decision,
                'decision_date' => $r->approval->decision_date?->toDateString(),
                'remarks' => $r->approval->remarks,
                'buyer_reference' => $r->approval->buyer_reference,
                'next_round_id' => $r->approval->next_round_id,
            ] : null,
        ];
    }
}
