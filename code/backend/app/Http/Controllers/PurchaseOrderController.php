<?php

namespace App\Http\Controllers;

use App\Models\PoFieldDefinition;
use App\Models\PurchaseOrder;
use App\Models\PurchaseOrderExtra;
use App\Services\OrderMaterialViewService;
use App\Services\MasterSchedule\MyOrders;
use App\Services\MasterSchedule\ScheduleApprovals;
use App\Services\MasterSchedule\ScheduleRow;
use App\Services\PurchaseOrderService;
use App\Services\WorkflowService;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Buyer orders.
 *
 * No query here mentions the company: the global scope on the model applies it,
 * so a merchandiser acting in BWSL cannot reach a DISL order even by guessing
 * its id.
 */
class PurchaseOrderController extends Controller
{
    public function __construct(
        private readonly PurchaseOrderService $orders,
        private readonly WorkflowService $workflow,
        private readonly OrderMaterialViewService $materials,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'status_id' => ['nullable', 'integer'],
            'status_code' => ['nullable', 'string', 'max:40'],
            'buyer_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'order_type' => ['nullable', 'in:SAMPLE,BULK'],
            'search' => ['nullable', 'string', 'max:60'],
            // Up to a thousand at a time: the order book is a few thousand
            // orders, and the screens that list it read all of them.
            'per_page' => ['nullable', 'integer', 'min:1', 'max:1000'],
            // The yarn and accessories columns the PO list draws beside every
            // order. Asked for, because most callers do not want five extra
            // queries for figures they will not show.
            'with_materials' => ['nullable', 'boolean'],
        ]);

        // The administrator's list is both factories' orders together, each
        // marked with its factory; working on one is still done in its own
        // company, so everything else keeps the company boundary.
        $both = ActingContext::user()?->role?->role_code === 'super_admin';

        // The other factory's orders keep their own buyers and styles too.
        $across = fn ($q) => $both ? $q->acrossCompanies() : $q;

        $page = ($both ? PurchaseOrder::query()->withoutCompanyScope() : PurchaseOrder::query())
            ->with([
                'buyer' => fn ($q) => $across($q)->select('buyer_id', 'buyer_code', 'buyer_name'),
                'style' => $across,
                'status.stage', 'gauge',
                'createdBy:user_id,full_name', 'brand:brand_id,brand_name',
            ])
            ->when($filters['status_id'] ?? null, fn ($q, $v) => $q->where('status_id', $v))
            ->when($filters['status_code'] ?? null, fn ($q, $v) => $q->whereHas(
                'status', fn ($s) => $s->where('status_code', $v)
            ))
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['order_type'] ?? null, fn ($q, $v) => $q->where('order_type', $v))
            ->when($filters['search'] ?? null, function ($q, $v) use ($across) {
                $q->where(function ($w) use ($v, $across) {
                    $w->where('po_number', 'like', "%{$v}%")
                        ->orWhere('item_name_code', 'like', "%{$v}%")
                        ->orWhere('schedule_buyer_label', 'like', "%{$v}%")
                        ->orWhereHas('style', fn ($s) => $across($s)->where('style_no', 'like', "%{$v}%"))
                        ->orWhereHas('buyer', fn ($b) => $across($b)->where('buyer_name', 'like', "%{$v}%"));
                });
            })
            // A merchandiser's list is their own orders, as on My PO.
            ->when(MyOrders::appliesTo(ActingContext::user()), fn ($q) => MyOrders::scope($q, ActingContext::user()))
            ->orderByDesc('order_date')
            ->orderByDesc('po_id')
            ->paginate($filters['per_page'] ?? 50);

        $materials = ($filters['with_materials'] ?? false)
            ? $this->materials->forOrders(
                collect($page->items())->pluck('po_id')->map(fn ($id) => (int) $id)->all()
            )
            : [];

        // Each order's own fields, read in one go for the page rather than one
        // query per order.
        $extras = PurchaseOrderExtra::query()
            ->whereIn('po_id', collect($page->items())->pluck('po_id'))
            ->get(['po_id', 'field_key', 'field_value'])
            ->groupBy('po_id')
            ->map(fn ($rows) => $rows->pluck('field_value', 'field_key'));

        // What is waiting for the GM on these orders, likewise in one go.
        $waiting = ScheduleApprovals::waiting(collect($page->items())->pluck('po_id')->map(fn ($id) => (int) $id)->all())
            ->groupBy('po_id');

        // Each order's consumption sheet, so the list offers approving it only
        // where there is one waiting.
        $sheets = \App\Services\DesignRequestService::sheetsFor(collect($page->items())->pluck('po_id')->all());

        return ApiResponse::paginated(
            $page,
            collect($page->items())
                ->map(fn ($po) => $this->present($po, extras: $extras[$po->po_id] ?? collect(), waiting: $waiting[$po->po_id] ?? collect()) + [
                    'consumption_sheet' => isset($sheets[(int) $po->po_id])
                        ? ['id' => (int) $sheets[(int) $po->po_id]->request_id, 'status' => $sheets[(int) $po->po_id]->status]
                        : null,
                ] + array_filter([
                    'materials' => $materials[$po->po_id] ?? null,
                ], fn ($value) => $value !== null))
                ->values()
        );
    }

    /**
     * Where every open order is standing, and what is about to be late.
     *
     * A merchandiser's day is chasing orders that are sitting with somebody
     * else, so the pipeline is grouped by the module that currently owns the
     * stage rather than by status code: "Design has four of mine" is the
     * sentence, not "four are SENT_TO_DESIGN".
     *
     * Counted here rather than in the browser. The order list is paged, and a
     * screen that counts the page it was handed reports on fifty orders while
     * calling the number a total.
     *
     * Nothing is padded. A list with two rows is shown with two rows — a
     * heading that says "due this month" over an order due in March is worse
     * than an empty table, because the empty table is true.
     */
    public function summary(): JsonResponse
    {
        $today = now()->toDateString();
        $monthStart = now()->startOfMonth()->toDateString();
        $monthEnd = now()->endOfMonth()->toDateString();

        // The date an order is judged by. The client's orders carry a CCD; the
        // ones that do not fall back to the delivery date, because an order
        // with neither cannot be late and an order with one should not escape
        // the count for want of the other.
        $due = 'COALESCE(purchase_orders.ccd, purchase_orders.delivery_date)';

        // Not aliased. The company scope and the soft-delete scope each qualify
        // their column with the model's own table name, and an alias would
        // leave both pointing at a table the query no longer has — which is how
        // a boundary quietly stops being one.
        $open = fn () => PurchaseOrder::query()
            ->join('po_statuses as st', 'st.status_id', '=', 'purchase_orders.status_id')
            ->where('st.is_terminal', 0);

        $pipeline = $open()
            ->join('po_stages as sg', 'sg.stage_id', '=', 'st.stage_id')
            ->join('modules as m', 'm.module_id', '=', 'sg.owning_module_id')
            ->groupBy('sg.stage_id', 'sg.stage_name', 'sg.sequence_order', 'm.module_key', 'm.module_name')
            ->orderBy('sg.sequence_order')
            ->get([
                'sg.stage_name as stage',
                'm.module_key as owner_key',
                'm.module_name as owner',
                DB::raw('COUNT(*) as orders'),
                DB::raw('COALESCE(SUM(purchase_orders.confirmed_qty), 0) as qty'),
            ])
            ->map(fn ($row) => [
                'stage' => $row->stage,
                'owner' => $row->owner,
                'owner_key' => $row->owner_key,
                'orders' => (int) $row->orders,
                'qty' => (float) $row->qty,
                // Merchandising raised it, but it is not merchandising's move.
                'waiting_on_somebody_else' => $row->owner_key !== 'merchandise',
            ])
            ->values();

        // selectRaw rather than a raw select list: the dates are bindings that
        // belong to the select, and they have to travel with it.
        $totals = $open()
            ->selectRaw('COUNT(*) as open_orders')
            ->selectRaw('COUNT(DISTINCT purchase_orders.style_id) as styles')
            ->selectRaw('COALESCE(SUM(purchase_orders.confirmed_qty), 0) as confirmed_qty')
            ->selectRaw('COALESCE(SUM(purchase_orders.balance_qty), 0) as balance_qty')
            ->selectRaw("SUM(CASE WHEN {$due} < ? THEN 1 ELSE 0 END) as past_their_date", [$today])
            ->selectRaw(
                "SUM(CASE WHEN {$due} BETWEEN ? AND ? THEN 1 ELSE 0 END) as due_this_month",
                [$monthStart, $monthEnd]
            )
            ->first();

        $newOrders = PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_code,buyer_name', 'style', 'status.stage', 'gauge',
                'createdBy:user_id,full_name', 'brand:brand_id,brand_name'])
            ->whereHas('status', fn ($q) => $q->whereIn('status_code', ['DRAFT', 'CREATED']))
            ->orderByDesc('po_id')
            ->limit(12)
            ->get();

        $dueThisMonth = PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_code,buyer_name', 'style', 'status.stage', 'gauge',
                'createdBy:user_id,full_name', 'brand:brand_id,brand_name'])
            ->whereHas('status', fn ($q) => $q->where('is_terminal', 0))
            ->whereRaw('COALESCE(ccd, delivery_date) BETWEEN ? AND ?', [$monthStart, $monthEnd])
            ->orderByRaw('COALESCE(ccd, delivery_date)')
            ->limit(50)
            ->get();

        return ApiResponse::ok([
            'open_orders' => (int) ($totals->open_orders ?? 0),
            'styles' => (int) ($totals->styles ?? 0),
            // Cast because MySQL hands a SUM back as a decimal string, and
            // "0.00" is not zero to the comparison that colours a card.
            'confirmed_qty' => (float) ($totals->confirmed_qty ?? 0),
            'balance_qty' => (float) ($totals->balance_qty ?? 0),
            'past_their_date' => (int) ($totals->past_their_date ?? 0),
            'due_this_month' => (int) ($totals->due_this_month ?? 0),
            'waiting_on_others' => (int) $pipeline
                ->where('waiting_on_somebody_else', true)
                ->sum('orders'),
            'pipeline' => $pipeline,
            'new_orders' => $newOrders->map(fn ($po) => $this->present($po))->values(),
            'due_this_month_orders' => $dueThisMonth->map(fn ($po) => $this->present($po))->values(),
        ]);
    }

    public function show(int $id): JsonResponse
    {
        $order = PurchaseOrder::query()
            ->with([
                'buyer', 'style', 'status.stage', 'gauge',
                'items.colour', 'items.size',
                'workflowHistory.toStatus', 'workflowHistory.changedBy',
            ])
            ->findOrFail($id);

        return ApiResponse::ok(
            $this->present($order, detailed: true)
            + ['allowed_transitions' => $this->workflow->allowedTransitions($order)]
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request, creating: true);
        $extras = $data['extras'] ?? [];
        unset($data['extras']);

        // The form asks for BYR NAME rather than the buyer twice: the buyer is
        // whoever the sheet already files that name under.
        $data['buyer_id'] ??= $this->buyerFromLabel((string) ($data['schedule_buyer_label'] ?? ''));

        // And the style by its number, made the first time it is ordered, as the
        // master schedule makes it — or the sheet's STY column would be blank.
        if (empty($data['style_id']) && trim((string) ($extras['style_no'] ?? '')) !== '') {
            $data['style_id'] = $this->styleFromNumber(
                (string) $extras['style_no'],
                (int) $data['buyer_id'],
                $data['item_name_code'] ?? $extras['style_name'] ?? null,
                $data['schedule_yarn_composition'] ?? null,
            );
        }

        $order = $this->orders->create($data);

        $this->saveExtras($order, $extras);

        return ApiResponse::created(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge', 'items']), detailed: true)
        );
    }

    /**
     * Put the ticked orders on the master schedule.
     *
     * From the PO list, several at once: an order not on the GM's sheet —
     * kept off it, or with no month — goes onto its month, the month it is to
     * be inspected or delivered in where none was set. Put there by somebody
     * who does not keep the schedule, it waits for the GM or the administrator
     * as any new row does; put there by them, it simply is there.
     */
    public function sendToSchedule(Request $request): JsonResponse
    {
        $input = $request->validate([
            'po_ids' => ['required', 'array', 'min:1', 'max:500'],
            'po_ids.*' => ['integer'],
        ]);

        $user = ActingContext::user();

        if (! $user?->canWriteModule('merchandise') && ! ScheduleApprovals::keepsTheSchedule($user)) {
            return ApiResponse::error('not_your_step', 'Only merchandising, the GM or the administrator put orders on the master schedule.', 403);
        }

        $keeps = ScheduleApprovals::keepsTheSchedule($user);
        $placed = [];
        $already = 0;
        $reminded = 0;

        foreach (PurchaseOrder::query()->whereIn('po_id', $input['po_ids'])->get() as $order) {
            if (ScheduleRow::monthOf($order) !== null) {
                // Sent before and still waiting for the GM: tell them again.
                $asked = DB::table('schedule_change_requests')
                    ->where('po_id', $order->po_id)
                    ->where('kind', 'new_row')
                    ->where('status', 'pending')
                    ->value('request_id');

                if ($asked !== null && ! $keeps) {
                    ScheduleApprovals::remind($order, (int) $asked, $user?->user_id);
                    $reminded++;
                } else {
                    $already++;
                }

                continue;
            }

            $month = $order->schedule_month
                ?? collect([$order->inspection_date, $order->delivery_date, $order->order_date])->filter()->first()
                ?? now();

            DB::transaction(function () use ($order, $month, $keeps, $user) {
                $order->forceFill([
                    'schedule_hidden' => 0,
                    'schedule_month' => \Illuminate\Support\Carbon::parse($month)->startOfMonth()->toDateString(),
                ]);
                // A merchandiser's new order goes up YELLOW — new insert —
                // unless somebody has already given it a colour of their own.
                if (! $keeps && ! $order->schedule_highlight_is_manual) {
                    $order->schedule_highlight = 'new-insert';
                    $order->schedule_highlight_is_manual = 1;
                }
                $order->save();

                if (! $keeps) {
                    ScheduleApprovals::askForRow($order, $user?->user_id);
                }
            });

            $placed[] = [
                'po_id' => $order->po_id,
                'po_number' => $order->po_number,
                'month' => \Illuminate\Support\Carbon::parse($month)->format('Y-m'),
            ];
        }

        return ApiResponse::ok([
            'placed' => $placed,
            'already' => $already,
            'reminded' => $reminded,
            // Whether they are on the sheet now, or waiting for the GM.
            'approval' => ! $keeps,
        ]);
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $order = PurchaseOrder::query()->findOrFail($id);

        $data = $this->validated($request);
        $extras = $data['extras'] ?? null;
        unset($data['extras']);

        $order = $this->orders->update($order, $data);

        if ($extras !== null) {
            $this->saveExtras($order, $extras);
        }

        return ApiResponse::ok(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge', 'items']), detailed: true)
            // What this save asked of the GM rather than changed, so the form
            // can say so instead of looking as though it lost them.
            + ['held_for_approval' => array_map(
                fn ($column, $change) => ['column' => $column, 'head' => ScheduleApprovals::headOf($column), 'new_value' => $change['new']],
                array_keys($this->orders->held),
                $this->orders->held
            )]
        );
    }

    public function destroy(int $id, Request $request): JsonResponse
    {
        $data = $request->validate(['reason' => ['nullable', 'string', 'max:300']]);

        $this->orders->withdraw(
            PurchaseOrder::query()->findOrFail($id),
            $data['reason'] ?? null
        );

        return ApiResponse::ok(['withdrawn' => true]);
    }

    /**
     * The stretch of the workflow each floor moves on, by the status it moves from.
     *
     * Knitting takes an order on once its materials are ready and hands it to
     * Linking; Linking hands it to Finishing; Finishing makes it ready to ship.
     * The production manager and planning see the floors' steps too.
     */
    private const FLOOR_STEPS = [
        'knitting_user' => ['STORE_READY', 'SENT_TO_KNITTING', 'KNITTING_IN_PROGRESS', 'KNITTING_COMPLETED'],
        'linking_user' => ['SENT_TO_LINKING', 'LINKING_IN_PROGRESS', 'LINKING_COMPLETED'],
        'finishing_user' => ['SENT_TO_FINISHING', 'FINISHING_IN_PROGRESS'],
        'planning_user' => ['STORE_READY'],
        'production_user' => [
            'STORE_READY', 'SENT_TO_KNITTING', 'KNITTING_IN_PROGRESS', 'KNITTING_COMPLETED',
            'SENT_TO_LINKING', 'LINKING_IN_PROGRESS', 'LINKING_COMPLETED',
            'SENT_TO_FINISHING', 'FINISHING_IN_PROGRESS',
        ],
    ];

    /**
     * The orders whose next move belongs to the caller's department.
     *
     * What a design, yarn or store user opens their dashboard to find: the
     * orders sitting at a status only their role can move on from. Cancelled
     * orders are left out — they cannot move until restored.
     */
    public function waitingForMe(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $user = ActingContext::user();
        $roleCode = DB::table('roles')->where('role_id', $user->role_id)->value('role_code');

        // The floors' steps belong to no role in the workflow — any floor may
        // make them — so each floor is given the stretch that is its own.
        $floorFrom = self::FLOOR_STEPS[$roleCode] ?? [];

        $page = PurchaseOrder::query()
            ->with(['buyer:buyer_id,buyer_code,buyer_name', 'style', 'status.stage', 'gauge'])
            ->where('is_cancelled', 0)
            ->where(fn ($mine) => $mine
                ->whereExists(fn ($q) => $q->from('po_status_transitions as t')
                    ->whereColumn('t.from_status_id', 'purchase_orders.status_id')
                    ->where('t.required_role_id', $user->role_id)
                    ->where('t.requires_remark', 0))
                ->when($floorFrom !== [], fn ($q) => $q->orWhereExists(fn ($f) => $f->from('po_status_transitions as t')
                    ->join('po_statuses as fs', 'fs.status_id', '=', 't.from_status_id')
                    ->whereColumn('t.from_status_id', 'purchase_orders.status_id')
                    ->whereNull('t.required_role_id')
                    ->where('t.requires_remark', 0)
                    ->whereIn('fs.status_code', $floorFrom))))
            ->when($filters['search'] ?? null, fn ($q, $v) => $q->where(fn ($w) => $w
                ->where('po_number', 'like', "%{$v}%")
                ->orWhereHas('buyer', fn ($b) => $b->where('buyer_name', 'like', "%{$v}%"))))
            ->orderByRaw('COALESCE(schedule_month, order_date)')
            ->orderBy('po_id')
            ->paginate($filters['per_page'] ?? 50);

        return ApiResponse::paginated(
            $page,
            collect($page->items())
                ->map(fn ($po) => $this->present($po) + [
                    'schedule_month' => $po->schedule_month,
                    'inspection_date' => $po->inspection_date,
                    'next_moves' => array_values(array_filter(
                        $this->workflow->allowedTransitions($po),
                        fn ($t) => ! $t['requires_remark'] && ($t['required_role'] === $roleCode
                            || ($t['required_role'] === null && in_array($po->status?->status_code, $floorFrom, true))),
                    )),
                ])
                ->values()
        );
    }

    /**
     * Move an order to its next status.
     *
     * Whose move it is comes first: a step the workflow gives to a department
     * is that department's (Admin may make any), and a step it gives to nobody
     * in particular — the factory floors' — is for merchandising or production.
     * Whether the move is legal at all is then decided by the database, and a
     * refusal is passed back with the reason the procedure gave.
     */
    public function advance(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'to_status' => ['required', 'string', 'max:40'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $order = PurchaseOrder::query()->findOrFail($id);
        $user = ActingContext::user();

        $step = DB::table('po_status_transitions as t')
            ->join('po_statuses as s', 's.status_id', '=', 't.to_status_id')
            ->where('t.from_status_id', $order->status_id)
            ->where('s.status_code', $data['to_status'])
            ->first(['t.required_role_id']);

        $theirStep = $step !== null && $step->required_role_id !== null
            && (int) $step->required_role_id === (int) $user->role_id;
        $floorStep = $step !== null && $step->required_role_id === null && $user->canWriteModule('production');

        if (! $theirStep && ! $floorStep && ! $user->canWriteModule('merchandise')) {
            return ApiResponse::error(
                'not_your_step',
                'This move belongs to another department.',
                403
            );
        }

        $order = $this->workflow->advance($order, $data['to_status'], $data['remarks'] ?? null);

        return ApiResponse::ok(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge', 'workflowHistory.toStatus', 'workflowHistory.changedBy']), detailed: true)
            + ['allowed_transitions' => $this->workflow->allowedTransitions($order)]
        );
    }

    /**
     * Send an order straight to a department: Design, Yarn, Store, Knitting,
     * Linking, Finishing or Shipment. Merchandising's, as the PO list is.
     */
    public function sendTo(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'to_status' => ['required', 'string', 'in:'.implode(',', WorkflowService::SEND_TO)],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        if (! ActingContext::user()->canWriteModule('merchandise')) {
            return ApiResponse::error('not_your_step', 'Only merchandising sends an order between departments.', 403);
        }

        $order = PurchaseOrder::query()->findOrFail($id);
        $order = $this->workflow->sendTo($order, $data['to_status'], $data['remarks'] ?? null);

        return ApiResponse::ok(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge']), detailed: true)
        );
    }

    /**
     * Confirm a bulk order.
     *
     * Refused unless an approved sample round stands behind it. The gate is a
     * configuration setting read at the moment of confirmation, so it can be
     * relaxed or tightened without a release.
     */
    public function confirm(int $id, Request $request): JsonResponse
    {
        $data = $request->validate(['remarks' => ['nullable', 'string', 'max:500']]);

        $order = PurchaseOrder::query()->findOrFail($id);
        $order = $this->workflow->confirmBulkOrder($order, $data['remarks'] ?? null);

        return ApiResponse::ok(
            $this->present($order->load(['buyer', 'style', 'status.stage', 'gauge']), detailed: true)
        );
    }

    /**
     * The buyer a BYR NAME belongs to.
     *
     * First as the sheet already files it — "J&J(ESS)- MUSHFIQ" is on 158
     * orders, all of them Bestseller's — then by the brand or buyer it names,
     * ignoring spacing and punctuation, then by the part before a bracket.
     */
    private function buyerFromLabel(string $label): int
    {
        $label = trim($label);
        $house = str_contains($label, '- ') ? trim(substr($label, 0, strrpos($label, '- '))) : $label;
        $squash = fn (?string $text) => preg_replace('/[^A-Z0-9]/', '', strtoupper((string) $text));

        $found = $label === '' ? null : PurchaseOrder::query()->withoutCompanyScope()
            ->whereNotNull('buyer_id')
            ->where(function ($q) use ($label, $house) {
                $q->whereRaw('UPPER(TRIM(schedule_buyer_label)) = ?', [strtoupper($label)])
                    ->orWhereRaw('UPPER(TRIM(schedule_buyer_label)) LIKE ?', [strtoupper($house).'-%']);
            })
            ->groupBy('buyer_id')
            ->orderByRaw('COUNT(*) DESC')
            ->value('buyer_id');

        if ($found === null && $house !== '') {
            foreach ([$house, explode('(', $house)[0]] as $name) {
                $want = $squash($name);
                if ($want === '') {
                    continue;
                }

                $brand = DB::table('buyer_brands')->get(['buyer_id', 'brand_name', 'brand_code'])
                    ->first(fn ($b) => $squash($b->brand_name) === $want || $squash($b->brand_code) === $want);
                $buyer = DB::table('buyers')->whereNull('deleted_at')->get(['buyer_id', 'buyer_name', 'buyer_code'])
                    ->first(fn ($b) => $squash($b->buyer_name) === $want || $squash($b->buyer_code) === $want
                        || $squash(explode('(', (string) $b->buyer_name)[0]) === $want);
                $found = $brand?->buyer_id ?? $buyer?->buyer_id;

                if ($found !== null) {
                    break;
                }
            }
        }

        if ($found === null) {
            throw new \App\Exceptions\DomainRuleException(
                $label === ''
                    ? 'Fill in BYR NAME — it says whose order this is.'
                    : "BYR NAME \"{$label}\" does not name a buyer we know. Pick it from the list, or add the buyer under Master Data first.",
                'unknown_buyer'
            );
        }

        return (int) $found;
    }

    /** A style by its number — this buyer's if there is one — made the first time it is ordered. */
    private function styleFromNumber(string $number, int $buyerId, ?string $name, ?string $quality): int
    {
        $number = mb_substr(trim(preg_replace('/\s+/', ' ', $number) ?? ''), 0, 60);

        $existing = DB::table('styles')->whereRaw('UPPER(style_no) = ?', [mb_strtoupper($number)])
            ->orderByRaw('buyer_id = ? DESC', [$buyerId])
            ->value('style_id');

        if ($existing !== null) {
            return (int) $existing;
        }

        return (int) DB::table('styles')->insertGetId([
            'company_id' => ActingContext::companyId(),
            'style_no' => $number,
            'style_name' => mb_substr(trim((string) $name) !== '' ? trim((string) $name) : $number, 0, 150),
            'buyer_id' => $buyerId,
            'quality' => $quality === null ? null : mb_substr($quality, 0, 120),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function validated(Request $request, bool $creating = false): array
    {
        $required = $creating ? 'required' : 'sometimes';

        return $request->validate([
            'po_number' => ['nullable', 'string', 'max:40'],
            'buyer_po_numbers' => ['sometimes', 'array'],
            'buyer_po_numbers.*' => ['required', 'string', 'max:80'],
            'buyer_po_sources' => ['sometimes', 'array'],
            'buyer_po_sources.*.file_id' => ['required', 'integer'],
            'buyer_po_sources.*.style_key' => ['present', 'nullable', 'string', 'max:1000'],
            // On a new order the buyer may come from BYR NAME instead.
            'buyer_id' => [$creating ? 'required_without:schedule_buyer_label' : 'sometimes', 'nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'season_id' => ['nullable', 'integer'],
            'production_unit_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'order_type' => ['nullable', 'in:SAMPLE,BULK'],
            'order_qty' => ['nullable', 'numeric', 'min:0'],
            'confirmed_qty' => ['nullable', 'numeric', 'min:0'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'unit_price' => ['nullable', 'numeric', 'min:0'],
            'order_date' => ['nullable', 'date'],
            'delivery_date' => ['nullable', 'date'],
            'ccd' => ['nullable', 'date'],
            'yarn_eta' => ['nullable', 'date'],
            'item_name_code' => ['nullable', 'string', 'max:100'],
            'pp_status' => ['nullable', 'string', 'max:60'],
            'shipment_sample' => ['nullable', 'string', 'max:100'],
            'remarks' => ['nullable', 'string', 'max:1000'],
            'total_yarn_kg' => ['nullable', 'numeric', 'min:0'],
            'total_fabric_kg' => ['nullable', 'numeric', 'min:0'],
            'total_accessories_qty' => ['nullable', 'numeric', 'min:0'],
            'required_yarn_qty' => ['nullable', 'numeric', 'min:0'],
            'costing_minutes' => ['nullable', 'numeric', 'min:0', 'max:9999'],
            // The master schedule's columns, which are fields of the order.
            'inspection_date' => ['nullable', 'date'],
            'yarn_local_status' => ['nullable', 'string', 'max:120'],
            'yarn_import_status' => ['nullable', 'string', 'max:120'],
            'linking_yarn_status' => ['nullable', 'string', 'max:120'],
            'trims_eta' => ['nullable', 'string', 'max:120'],
            'attachment_note' => ['nullable', 'string', 'max:200'],
            'elastic_note' => ['nullable', 'string', 'max:200'],
            'production_status_note' => ['nullable', 'string', 'max:120'],
            'projected_local_start' => ['nullable', 'date'],
            'projected_import_start' => ['nullable', 'date'],
            'lead_time_local_days' => ['nullable', 'integer', 'min:0', 'max:999'],
            'lead_time_import_days' => ['nullable', 'integer', 'min:0', 'max:999'],
            'certificate' => ['nullable', 'string', 'max:60'],
            'yarn_local_month' => ['nullable', 'string', 'max:20'],
            'yarn_import_month' => ['nullable', 'string', 'max:20'],
            'schedule_yarn_composition' => ['nullable', 'string', 'max:300'],
            'merchandiser_name' => ['nullable', 'string', 'max:80'],
            'gauge' => ['nullable', 'string', 'max:20'],
            'schedule_buyer_label' => ['nullable', 'string', 'max:120'],
            'brand' => ['nullable', 'string', 'max:100'],
            'factory' => ['nullable', 'string', 'max:10'],
            'schedule_month' => ['nullable', 'date'],
            'schedule_highlight' => ['nullable', 'in:follow-up,pre-booking,new-insert,amendment,cancelled'],
            'schedule_awareness' => ['nullable', 'string', 'max:5'],
            'items' => ['nullable', 'array'],
            'items.*.colour_id' => ['nullable', 'integer'],
            'items.*.size_id' => ['nullable', 'integer'],
            'items.*.order_qty' => ['required_with:items', 'numeric', 'min:0'],
            'items.*.unit_price' => ['nullable', 'numeric', 'min:0'],

            // The fields with no column of their own — season, incoterm, the
            // buyer's floorset date. The form is one catalogue whether it is
            // filled in by hand or read off a document, so an order typed in
            // must be able to carry what an order read in carries.
            'extras' => ['nullable', 'array'],
            'extras.*' => ['nullable', 'string', 'max:1000'],
        ]);
    }

    /**
     * The buyer's own fields, kept beside the order rather than in it.
     *
     * Only fields the catalogue knows: a client that invents a key would
     * otherwise fill the table with values no screen can ever show, because no
     * form has a box for them.
     *
     * @param  array<string, string|null>  $extras
     */
    private function saveExtras(PurchaseOrder $order, array $extras): void
    {
        if ($extras === []) {
            return;
        }

        $known = PoFieldDefinition::query()
            ->where('is_active', 1)
            ->where('is_line_field', 0)
            ->whereNull('maps_to_column')
            ->where(fn ($q) => $q->whereNull('buyer_id')->orWhere('buyer_id', $order->buyer_id))
            ->pluck('field_key')
            ->all();

        foreach ($extras as $key => $value) {
            if (! in_array($key, $known, true)) {
                continue;
            }

            if (blank($value)) {
                PurchaseOrderExtra::query()
                    ->where('po_id', $order->po_id)
                    ->where('field_key', $key)
                    ->delete();

                continue;
            }

            PurchaseOrderExtra::query()->updateOrCreate(
                ['po_id' => $order->po_id, 'field_key' => $key],
                ['field_value' => Str::limit((string) $value, 999, ''), 'created_by' => ActingContext::userId()],
            );
        }
    }

    /**
     * One shape for an order, everywhere.
     *
     * The list and the detail differ only in how much is loaded, not in what
     * the same field is called — a screen should not have to know which
     * endpoint a record came from.
     */
    /** A date column as a plain date, whatever the model hands back for it. */
    private static function day(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }

        return $value instanceof \DateTimeInterface ? $value->format('Y-m-d') : substr((string) $value, 0, 10);
    }

    /**
     * @param  \Illuminate\Support\Collection<string, string>|null  $extras  already read, when listing
     */
    private function present(
        PurchaseOrder $po,
        bool $detailed = false,
        ?\Illuminate\Support\Collection $extras = null,
        ?\Illuminate\Support\Collection $waiting = null,
    ): array {
        $base = [
            'po_id' => $po->po_id,
            'po_number' => $po->po_number,
            // Changes to this order the GM has not yet decided on. Until they
            // do, the order reads as it did, here as on the schedule.
            'schedule_pending' => ($pending = ($waiting ?? ScheduleApprovals::waiting([(int) $po->po_id])))
                ->map(fn ($request) => ScheduleApprovals::present($request))
                ->values(),
            // Where the order stands with the GM's master schedule: not sent
            // yet, sent and waiting for approval, or on it.
            'schedule_state' => ScheduleRow::monthOf($po) === null
                ? 'not_sent'
                : ($pending->contains(fn ($request) => $request->kind === 'new_row') ? 'waiting' : 'on_schedule'),
            // The buyer's own fields, so the form that saved them can show them
            // again. Keyed by field so a screen looks up what it needs.
            'extras' => $extras ?? PurchaseOrderExtra::query()
                ->where('po_id', $po->po_id)
                ->pluck('field_value', 'field_key'),
            'order_type' => $po->order_type,
            'buyer_id' => $po->buyer_id,
            'buyer' => $po->buyer?->buyer_name,
            'style_id' => $po->style_id,
            'style_no' => $po->style?->style_no,
            'style_name' => $po->style?->style_name,
            'quality' => $po->style?->quality,
            'gauge' => $po->gauge?->gauge_code,
            'gauge_id' => $po->gauge_id,
            'status' => [
                'id' => $po->status_id,
                'code' => $po->status?->status_code,
                'label' => $po->status?->status_label,
                'progress_pct' => $po->status?->progress_pct,
                'stage' => $po->status?->stage?->stage_name,
                'is_terminal' => (bool) $po->status?->is_terminal,
            ],
            'order_qty' => $po->order_qty,
            'confirmed_qty' => $po->confirmed_qty,
            'shipped_qty' => $po->shipped_qty,
            'balance_qty' => $po->balance_qty,
            'currency_code' => $po->currency_code,
            'unit_price' => $po->unit_price,
            'order_value' => $po->order_value,
            'costing_minutes' => $po->costing_minutes,
            'total_minutes' => $po->total_minutes,
            'order_date' => $po->order_date?->toDateString(),
            'delivery_date' => $po->delivery_date?->toDateString(),
            'ccd' => $po->ccd?->toDateString(),
            'item_name_code' => $po->item_name_code,
            // Who raised the order, which in this building is who answers
            // for it. The management report has a column for this name and
            // had been filling it in from a list of demo users.
            'merchandiser' => $po->merchandiser_name ?: $po->createdBy?->full_name,
            'pp_status' => $po->pp_status,
            'shipment_sample' => $po->shipment_sample,
            'remarks' => $po->remarks,
            'yarn_eta' => self::day($po->yarn_eta),
            // The Design block of the PO list.
            'total_yarn_kg' => $po->total_yarn_kg === null ? null : (float) $po->total_yarn_kg,
            'total_fabric_kg' => $po->total_fabric_kg === null ? null : (float) $po->total_fabric_kg,
            'total_accessories_qty' => $po->total_accessories_qty === null ? null : (float) $po->total_accessories_qty,
            // The master schedule's columns, as fields of the order: the same
            // values the GM's sheet shows on this order's row.
            'schedule' => [
                'month' => self::day($po->schedule_month),
                // Where on the month's sheet the row sits, so a list can keep
                // the sheet's order.
                'line' => $po->schedule_line === null ? null : (int) $po->schedule_line,
                'inspection_date' => self::day($po->inspection_date),
                'yarn_local_status' => $po->yarn_local_status,
                'yarn_import_status' => $po->yarn_import_status,
                'linking_yarn_status' => $po->linking_yarn_status,
                'trims_eta' => $po->trims_eta,
                'attachment_note' => $po->attachment_note,
                'elastic_note' => $po->elastic_note,
                'production_status_note' => $po->production_status_note,
                'projected_local_start' => self::day($po->projected_local_start),
                'projected_import_start' => self::day($po->projected_import_start),
                'lead_time_local_days' => $po->lead_time_local_days,
                'lead_time_import_days' => $po->lead_time_import_days,
                'certificate' => $po->certificate,
                'yarn_local_month' => $po->yarn_local_month,
                'yarn_import_month' => $po->yarn_import_month,
                'yarn_composition' => $po->schedule_yarn_composition ?? $po->style?->quality,
                'style_details' => $po->schedule_style_details ?? $po->item_name_code,
                'buyer_label' => $po->schedule_buyer_label,
                'brand' => $po->brand?->brand_name,
                'total_minutes' => $po->total_minutes === null ? null : (float) $po->total_minutes,
                'merchandiser_name' => $po->merchandiser_name,
                'highlight' => $po->is_cancelled ? 'cancelled' : $po->schedule_highlight,
                'awareness' => (bool) $po->schedule_awareness,
                'is_cancelled' => (bool) $po->is_cancelled,
                'factory' => (int) $po->company_id === 2 ? 'DSIL' : 'BWSL',
            ],
        ];

        if (! $detailed) {
            return $base;
        }

        return $base + [
            'company_id' => $po->company_id,
            'season_id' => $po->season_id,
            'production_unit_id' => $po->production_unit_id,
            'yarn_eta' => $po->yarn_eta?->toDateString(),
            'total_yarn_kg' => $po->total_yarn_kg,
            'total_fabric_kg' => $po->total_fabric_kg,
            'total_accessories_qty' => $po->total_accessories_qty,
            'required_yarn_qty' => $po->required_yarn_qty,
            'consumption_requested_at' => $po->consumption_requested_at?->toIso8601String(),
            'approved_sample_round_id' => $po->approved_sample_round_id,
            'remarks' => $po->remarks,
            'items' => $po->relationLoaded('items')
                ? $po->items->map(fn ($i) => [
                    'po_item_id' => $i->po_item_id,
                    'colour_id' => $i->colour_id,
                    'colour' => $i->colour?->colour_name,
                    'size_id' => $i->size_id,
                    'size' => $i->size?->size_label,
                    'order_qty' => $i->order_qty,
                    'unit_price' => $i->unit_price,
                ])->values()
                : [],
            'workflow_history' => $po->relationLoaded('workflowHistory')
                ? $po->workflowHistory->map(fn ($h) => [
                    'status' => $h->toStatus?->status_label,
                    'status_code' => $h->toStatus?->status_code,
                    'changed_at' => $h->changed_at?->toIso8601String(),
                    'changed_by' => $h->changedBy?->full_name,
                    'remarks' => $h->remarks,
                ])->values()
                : [],
        ];
    }
}
