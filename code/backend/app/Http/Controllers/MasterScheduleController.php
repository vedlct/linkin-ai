<?php

namespace App\Http\Controllers;

use App\Models\PurchaseOrder;
use App\Services\PurchaseOrderService;
use App\Services\MasterSchedule\MyOrders;
use App\Services\MasterSchedule\ScheduleApprovals;
use App\Services\MasterSchedule\ScheduleOrderRules;
use App\Services\MasterSchedule\ScheduleColours;
use App\Services\MasterSchedule\ScheduleRow;
use App\Services\MasterSchedule\ScheduleWorkbookStore;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;

/**
 * The master schedule, laid out the way the client's own workbook lays it out.
 *
 * The workbook is how this factory has planned its year for as long as anybody
 * remembers, and the people who read it read it by shape: the tabs across the
 * bottom, the twenty-six columns in their order, and above all the colours. So
 * this does not offer a tidier arrangement of the same facts — it returns the
 * sheet, and the screen draws the sheet.
 *
 * Two things it does that the workbook cannot. The rows are the live orders, so
 * a change made anywhere in the system is on this screen the moment it happens;
 * and a colour the record already implies is worked out rather than remembered,
 * while a colour a person chose is left exactly as they chose it.
 */
class MasterScheduleController extends Controller
{
    /**
     * The twenty-six columns, in the workbook's order and under its own headings.
     *
     * The headings are abbreviated to the point of being cryptic — PRPSED INSP
     * DT, TEN.YRN IN-HOUSE DT LOC — and they stay that way. The people who use
     * this sheet have read those abbreviations for years; spelling them out
     * would make the screen a different document from the one in their hands.
     */
    private const COLUMNS = ScheduleRow::COLUMNS;

    /**
     * How each column is headed, across the thirteen month sheets.
     *
     * The sheets do not agree with each other — PRPSED INSP DT on one is
     * PROPOSED INSP on another, and a planner is free to reword a heading or
     * move the column. So a column on the spreadsheet is recognised by how its
     * heading starts, which is the rule the import reads the workbook by.
     */
    private const HEADED = [
        'sl' => ['SL'],
        'buyer_name' => ['BYR NAME', 'BUYER NAME'],
        'style_no' => ['STY/ART/ORD', 'STYLE/ART'],
        'gauge' => ['GG'],
        'order_qty' => ['ORDER QTY'],
        'inspection_date' => ['PRPSED INSP', 'PROPOSED INSP'],
        'yarn_local_status' => ['TEN.YRN IN-HOUSE DT LOC', 'YRN IN-HOUSE DT LOC'],
        'yarn_import_status' => ['TEN YRN IN-HOUSE DT IMP', 'YRN IN-HOUSE DT IMP'],
        'linking_yarn_status' => ['LINKING YRN STATUS'],
        'trims_eta' => ['TEN. TRMS', 'TRMS(SWING'],
        'attachment_note' => ['ATTACHMENT'],
        'elastic_note' => ['NYL-SPAN'],
        'pp_status' => ['PROD APPROVAL'],
        'production_status_note' => ['PROD STATUS'],
        'projected_local_start' => ['PROJECTED LOC YRN'],
        'projected_import_start' => ['PROJECTED IMP YRN'],
        'lead_time_local_days' => ['LT FOR LOC YRN'],
        'lead_time_import_days' => ['LT FOR IMP YRN'],
        'yarn_composition' => ['YARN COMPOSITION'],
        'style_details' => ['STYLE DETAILS'],
        'remarks' => ['REMARKS'],
        'certificate' => ['CRTFCTE', 'CERTIFICATE'],
        'costing_minutes' => ['SMPL/COSTING MIN', 'COSTING MIN'],
        'yarn_local_month' => ['LOC'],
        'yarn_import_month' => ['IMP'],
        'total_minutes' => ['TTL MIN', 'TOTAL MIN'],
        'dsil_order' => ['DSIL ORD'],
    ];

    /**
     * Which month sheet a row belongs on.
     *
     * The import wrote it down; everything raised since is placed by the month
     * it was ordered in, which is the same rule the workbook follows — for all
     * 2,466 imported rows the two agree exactly.
     */
    private const MONTH_OF = ScheduleRow::MONTH_OF;

    /** The draft that says a row was deleted on My PO. */
    private const REMOVE = '__remove';

    /** The columns a person may change from this screen. */
    private const EDITABLE = [
        'order_qty' => ['numeric', 'min:0'],
        'inspection_date' => ['nullable', 'date'],
        'yarn_local_status' => ['nullable', 'string', 'max:120'],
        'yarn_import_status' => ['nullable', 'string', 'max:120'],
        'linking_yarn_status' => ['nullable', 'string', 'max:120'],
        'trims_eta' => ['nullable', 'string', 'max:120'],
        'attachment_note' => ['nullable', 'string', 'max:200'],
        'elastic_note' => ['nullable', 'string', 'max:200'],
        'pp_status' => ['nullable', 'string', 'max:60'],
        'production_status_note' => ['nullable', 'string', 'max:120'],
        'projected_local_start' => ['nullable', 'date'],
        'projected_import_start' => ['nullable', 'date'],
        'lead_time_local_days' => ['nullable', 'integer', 'min:0', 'max:999'],
        'lead_time_import_days' => ['nullable', 'integer', 'min:0', 'max:999'],
        'remarks' => ['nullable', 'string', 'max:1000'],
        'certificate' => ['nullable', 'string', 'max:60'],
        'costing_minutes' => ['nullable', 'numeric', 'min:0'],
        'yarn_local_month' => ['nullable', 'string', 'max:20'],
        'yarn_import_month' => ['nullable', 'string', 'max:20'],
    ];

    /**
     * The eight columns that live somewhere other than the order.
     *
     * A style number belongs to the style, a gauge code to the gauge, the
     * factory to the company, and the total minutes are worked out by the
     * database from the quantity and the minutes a garment takes. They are
     * every bit as editable as the rest — they simply have to be written to
     * the right place, which is what writeDerived() does.
     */
    private const DERIVED = [
        'sl' => ['nullable', 'integer', 'min:1', 'max:99999'],
        'buyer_name' => ['nullable', 'string', 'max:120'],
        'style_no' => ['nullable', 'string', 'max:60'],
        'gauge' => ['nullable', 'string', 'max:20'],
        'yarn_composition' => ['nullable', 'string', 'max:300'],
        'style_details' => ['nullable', 'string', 'max:300'],
        'total_minutes' => ['nullable', 'numeric', 'min:0'],
        'dsil_order' => ['nullable', 'string', 'max:20'],
    ];

    /**
     * The tabs, in the order the workbook puts them along the bottom.
     */
    public function tabs(): JsonResponse
    {
        // An order raised on any other screen in the system belongs on this
        // sheet too, and belongs on the month it was ordered in — which is what
        // the import itself did for all 2,466 rows it brought in. Worked out on
        // the way out rather than stamped on the record, so an order whose date
        // is corrected moves to the right tab by itself.
        $months = DB::table('purchase_orders')
            ->selectRaw(self::MONTH_OF.' AS schedule_month, COUNT(*) AS rows_on_it')
            ->whereNull('deleted_at')
            ->whereRaw(self::MONTH_OF.' IS NOT NULL')
            ->groupByRaw(self::MONTH_OF)
            ->orderByRaw(self::MONTH_OF)
            ->get();

        // The worked sheets are offered only where they have been read in. An
        // installation holding a single month has no year-wide comparison to
        // show, and a tab that opens onto "not loaded" is worse than no tab.
        $loaded = DB::table('schedule_sheet_cells')
            ->whereIn('sheet_key', ['comparison', 'booking-summary', 'capacity'])
            ->distinct()
            ->pluck('sheet_key')
            ->all();

        $tabs = array_values(array_filter([
            ['key' => 'comparison', 'label' => 'COMPARISON- 1ST BKNG+CFMD+LFT', 'tab_hex' => '#FF0000', 'kind' => 'comparison'],
            ['key' => 'booking-summary', 'label' => 'ORDER BOOKING SUMMARY OF 2026', 'tab_hex' => '#00B050', 'kind' => 'summary'],
        ], fn ($tab) => in_array($tab['key'], $loaded, true)));

        foreach ($months as $month) {
            $date = \Carbon\Carbon::parse($month->schedule_month);

            $tabs[] = [
                'key' => $date->format('Y-m'),
                'label' => strtoupper($date->format('F Y')),
                'tab_hex' => null,
                'kind' => 'month',
                'rows' => (int) $month->rows_on_it,
            ];
        }

        if (in_array('capacity', $loaded, true)) {
            $tabs[] = ['key' => 'capacity', 'label' => 'CAPACITY', 'tab_hex' => null, 'kind' => 'capacity'];
        }

        return ApiResponse::ok([
            'tabs' => $tabs,
            'columns' => self::COLUMNS,
            'key' => DB::table('schedule_highlight_key')->orderBy('sort_order')->get(),
            'legend' => 'HIGHLIGHTS: GREEN- FOLLOW UP NEEDED; GREY- PRE-BOOKING; YELLOW- NEW INSERT; '
                .'BLUE- AMENDMENT+COMMENTS; RED- CANCELLED; LETTERING RED- AWARENESS',
        ]);
    }

    /**
     * One month sheet: its rows in the sheet's own order, and its footer blocks.
     */
    public function month(Request $request, string $month): JsonResponse
    {
        if (! preg_match('/^\d{4}-\d{2}$/', $month)) {
            return ApiResponse::error('not_a_month', 'A tab is named by its year and month, as 2026-09.', 422);
        }

        $first = $month.'-01';

        $orders = PurchaseOrder::query()
            // One workbook covers both factories — it has a column headed
            // DSIL ORD'S — so the sheet is read across the company boundary
            // rather than inside whichever one the reader happens to be acting
            // in. This is the management reporting case the scope allows for.
            ->withoutCompanyScope()
            ->with(ScheduleRow::relations())
            ->whereRaw(self::MONTH_OF.' = ?', [$first])
            // The sheet's own order, and anything raised since at the bottom of
            // it — which is where a new line goes in the workbook too.
            ->orderByRaw('schedule_line IS NULL')
            ->orderBy('schedule_line')
            ->orderBy('po_id')
            ->get();

        $rows = $orders->values()->map(fn ($po, $i) => ScheduleRow::of($po, $i + 1));

        return ApiResponse::ok([
            'month' => $first,
            'label' => strtoupper(\Carbon\Carbon::parse($first)->format('F Y')),
            // Row 1 of the sheet: the heading it gives itself, which is not the
            // tab's name and is not the same wording on every month.
            'title' => DB::table('schedule_sheet_cells')
                ->where('sheet_key', $month)->where('row_no', 1)->value('value_text'),
            // Where the data starts on the sheet: row 1 is the title, row 2 the
            // headings, row 3 the colour key, row 4 blank.
            'first_data_row' => 5,
            'rows' => $rows,
            'totals' => [
                'orders' => $rows->count(),
                'order_qty' => (float) $orders->sum('order_qty'),
                'total_minutes' => (float) $orders->sum('total_minutes'),
            ],
            // The blocks the sheet prints under its rows, kept as their own
            // records rather than as coloured rows pretending to be orders.
            'slots' => DB::table('schedule_month_slots')
                ->where('schedule_month', $first)
                ->orderBy('slot_no')->orderBy('gauge_label')
                ->get(),
            'gauge_stats' => DB::table('schedule_month_gauge_stats')
                ->where('schedule_month', $first)
                ->orderBy('measure')->orderBy('gauge_label')
                ->get(),
        ]);
    }

    /**
     * One of the worked sheets, as a grid.
     *
     * COMPARISON, ORDER BOOKING SUMMARY and CAPACITY are not lists of anything.
     * They are sheets somebody works in: merged headings, sub-totals inside the
     * body, a block of arithmetic in the corner. They come back cell by cell
     * and the screen draws the grid, which is the only way they can be the
     * sheet the client already reads rather than a rearrangement of it.
     */
    public function sheet(string $key): JsonResponse
    {
        $known = ['comparison', 'booking-summary', 'capacity'];

        if (! in_array($key, $known, true)) {
            return ApiResponse::error('no_such_sheet', 'There is no tab by that name.', 404);
        }

        $cells = DB::table('schedule_sheet_cells')
            ->where('sheet_key', $key)
            ->orderBy('row_no')->orderBy('col_no')
            ->get();

        if ($cells->isEmpty()) {
            return ApiResponse::error(
                'sheet_not_loaded',
                'That sheet has not been read off the workbook on this installation yet.',
                404
            );
        }

        return ApiResponse::ok([
            'key' => $key,
            'rows' => (int) $cells->max('row_no'),
            'cols' => (int) $cells->max('col_no'),
            'cells' => $cells,
            'merges' => DB::table('schedule_sheet_merges')->where('sheet_key', $key)->get(),
            'columns' => DB::table('schedule_sheet_columns')
                ->where('sheet_key', $key)->orderBy('col_no')->get(),
        ]);
    }

    /**
     * The schedule as a spreadsheet: the workbook, and the orders its rows are tied to.
     *
     * Two things come back together because the screen needs both before it
     * can show anything true. The workbook is everything a person made of the
     * sheet — formulas, colours, widths, notes, sheets of their own. The orders
     * are what the tied rows have to say, and they are read fresh every time:
     * a quantity changed on the order screen this morning is the quantity, and
     * the screen writes it into the row before anybody sees the old one.
     *
     * With rows_only the workbook is left out, which is what the screen asks
     * for when it only wants to know what has changed on the orders since.
     */
    public function workbook(Request $request, ScheduleWorkbookStore $store): Response
    {
        $kept = $request->boolean('rows_only')
            ? ['version' => $store->version(), 'document' => null]
            : $store->read();

        $orders = PurchaseOrder::query()
            ->withoutCompanyScope()
            ->with(ScheduleRow::relations())
            ->selectRaw('purchase_orders.*, '.self::MONTH_OF.' AS sheet_month')
            ->whereRaw(self::MONTH_OF.' IS NOT NULL')
            ->orderByRaw(self::MONTH_OF)
            ->orderByRaw('schedule_line IS NULL')
            ->orderBy('schedule_line')
            ->orderBy('po_id')
            ->get();

        $months = [];

        foreach ($orders->groupBy('sheet_month') as $first => $onSheet) {
            $date = \Carbon\Carbon::parse($first);

            $months[] = [
                'key' => $date->format('Y-m'),
                'label' => strtoupper($date->format('F Y')),
                'rows' => $onSheet->values()->map(fn ($po, $i) => ScheduleRow::of($po, $i + 1))->all(),
            ];
        }

        $rest = json_encode([
            'version' => $kept['version'],
            'months' => $months,
            'columns' => $this->columns(),
            'key' => DB::table('schedule_highlight_key')->orderBy('sort_order')->get(),
        ]);

        // The workbook goes out exactly as it was saved. It is never decoded on
        // the way through — see ScheduleWorkbookStore for why.
        $body = '{"data":'.substr($rest, 0, -1).',"document":'.($kept['document'] ?? 'null').'}}';

        return response($body, 200, ['Content-Type' => 'application/json']);
    }

    /**
     * One merchandiser's orders, month by month, as the schedule has them.
     *
     * Theirs when BYR NAME names them — ONLY- UZZAL is Uzzal's, SHAFIQ/MIZAN
     * both Shafiq's and Mizan's, NOS FAISAL Faisal's — or when they raised the
     * order themselves. Read across both factories, as the schedule is.
     */
    public function mine(): JsonResponse
    {
        $user = ActingContext::user();

        $orders = $this->myOrders()
            ->with(ScheduleRow::relations())
            ->selectRaw('purchase_orders.*, '.self::MONTH_OF.' AS sheet_month')
            ->orderByRaw(self::MONTH_OF)
            ->orderByRaw('schedule_line IS NULL')
            ->orderBy('schedule_line')
            ->orderBy('po_id')
            ->get();

        $months = [];

        foreach ($orders->groupBy('sheet_month') as $first => $onSheet) {
            $date = \Carbon\Carbon::parse($first);

            $months[] = [
                'key' => $date->format('Y-m'),
                'label' => strtoupper($date->format('F Y')),
                'rows' => $onSheet->values()->map(fn ($po, $i) => ScheduleRow::of($po, $i + 1))->all(),
            ];
        }

        return ApiResponse::ok([
            'merchandiser' => $user?->full_name,
            // What they have typed on My PO and not sent yet.
            'drafts' => DB::table('my_po_drafts')
                ->where('user_id', $user?->user_id ?? 0)
                ->whereIn('po_id', $orders->pluck('po_id')->all())
                ->get(['po_id', 'column_key as column', 'value']),
            // New rows they have typed and not sent: not orders yet.
            'new_rows' => DB::table('my_po_drafts')
                ->where('user_id', $user?->user_id ?? 0)
                ->whereNull('po_id')
                ->orderBy('new_row')
                ->get(['new_row', 'schedule_month', 'column_key', 'value'])
                ->groupBy('new_row')
                ->map(fn ($cells, $key) => [
                    'key' => $key,
                    'month' => substr((string) $cells->first()->schedule_month, 0, 7),
                    'cells' => $cells->pluck('value', 'column_key'),
                ])
                ->values(),
            'months' => $months,
            'columns' => self::COLUMNS,
            'key' => DB::table('schedule_highlight_key')->orderBy('sort_order')->get(),
            // What of theirs is waiting for the GM, to show on their sheet too.
            'changes' => ScheduleApprovals::waiting($orders->pluck('po_id')->map(fn ($id) => (int) $id)->all())
                ->map(fn ($request) => ScheduleApprovals::present($request) + [
                    'month' => substr((string) $orders->firstWhere('po_id', $request->po_id)?->sheet_month, 0, 7) ?: null,
                    'po_number' => $orders->firstWhere('po_id', $request->po_id)?->po_number,
                    'style_no' => $orders->firstWhere('po_id', $request->po_id)?->style?->style_no,
                    'current_value' => $request->column_key === null
                        ? null
                        : (ScheduleApprovals::sheetOf($orders->firstWhere('po_id', $request->po_id))[$request->column_key] ?? null),
                ])
                ->values(),
        ]);
    }

    /**
     * The orders that are this merchandiser's, on a month sheet.
     *
     * Theirs when BYR NAME names them — the merchandiser after the dash, alone
     * or with a colleague, with or without a word in front — or when they
     * raised the order themselves.
     */
    private function myOrders(): \Illuminate\Database\Eloquent\Builder
    {
        return MyOrders::scope(
            PurchaseOrder::query()->withoutCompanyScope()->whereRaw(self::MONTH_OF.' IS NOT NULL'),
            ActingContext::user()
        );
    }

    /** The columns a merchandiser may type into on My PO: the sheet's own, less the worked-out ones. */
    private function draftable(): array
    {
        return array_values(array_diff(
            array_intersect(array_column(self::COLUMNS, 'key'), array_keys(ScheduleApprovals::FED_BY)),
            ['sl', 'total_minutes']
        ));
    }

    /**
     * Keep what a merchandiser typed on My PO, as their own until they send it.
     *
     * A cell put back to what the schedule says is no longer an edit, and is
     * forgotten.
     */
    public function saveDrafts(Request $request): JsonResponse
    {
        $input = $request->validate([
            'cells' => ['required', 'array', 'max:5000'],
            'cells.*.po_id' => ['required', 'integer'],
            // A column, or __remove: the row deleted on My PO.
            'cells.*.column' => ['required', 'string', 'in:'.implode(',', [...$this->draftable(), self::REMOVE])],
            'cells.*.value' => ['nullable'],
        ]);

        $userId = (int) ActingContext::userId();
        $asked = collect($input['cells']);
        $orders = $this->myOrders()
            ->with(ScheduleRow::relations())
            ->whereIn('purchase_orders.po_id', $asked->pluck('po_id')->unique()->all())
            ->get()
            ->keyBy('po_id');

        $kept = 0;

        foreach ($asked as $cell) {
            $order = $orders[(int) $cell['po_id']] ?? null;

            // Somebody else's order is not theirs to draft on.
            if ($order === null) {
                continue;
            }

            $value = ScheduleApprovals::text($cell['value'] ?? null);
            $where = ['user_id' => $userId, 'po_id' => $order->po_id, 'column_key' => $cell['column']];

            if ((ScheduleApprovals::sheetOf($order)[$cell['column']] ?? null) === $value) {
                DB::table('my_po_drafts')->where($where)->delete();

                continue;
            }

            DB::table('my_po_drafts')->updateOrInsert($where, ['value' => $value, 'updated_at' => now()]);
            $kept++;
        }

        return ApiResponse::ok(['kept' => $kept]);
    }

    /**
     * Send the chosen rows' edits to the GM.
     *
     * Each edited cell becomes a change waiting for approval, the way a change
     * made on the order form does — on the GM's sheet, highlighted, with a
     * notification. A cell the schedule could not take is said so and kept as
     * a draft, so nothing typed is lost.
     */
    /**
     * Keep the new rows a merchandiser has typed on My PO, all of them at once.
     *
     * New rows are told apart by where they are, which moves as rows are added
     * above them, so the whole set is sent each time and replaces the last.
     */
    public function saveNewRows(Request $request): JsonResponse
    {
        $input = $request->validate([
            'rows' => ['present', 'array', 'max:500'],
            'rows.*.key' => ['required', 'string', 'max:40'],
            'rows.*.month' => ['required', 'date_format:Y-m'],
            'rows.*.cells' => ['required', 'array'],
        ]);

        $userId = (int) ActingContext::userId();
        $typeable = array_flip($this->draftable());

        DB::transaction(function () use ($input, $userId, $typeable) {
            DB::table('my_po_drafts')->where('user_id', $userId)->whereNull('po_id')->delete();

            foreach ($input['rows'] as $row) {
                foreach ($row['cells'] as $column => $value) {
                    $value = ScheduleApprovals::text($value);

                    if (! isset($typeable[$column]) || $value === null) {
                        continue;
                    }

                    DB::table('my_po_drafts')->insert([
                        'user_id' => $userId,
                        'po_id' => null,
                        'new_row' => $row['key'],
                        'schedule_month' => $row['month'].'-01',
                        'column_key' => $column,
                        'value' => $value,
                        'updated_at' => now(),
                    ]);
                }
            }
        });

        return ApiResponse::ok(['rows' => count($input['rows'])]);
    }

    /**
     * Raise an order from a new row typed on My PO.
     *
     * It goes onto its month of the master schedule at the bottom, as a row
     * started on the sheet does, with what was typed written to it the way the
     * sheet writes it — and waits for the GM as any order somebody else raises.
     * Theirs from the start: they raised it, and it carries their name.
     *
     * Returns the refusals; an empty list when it was raised.
     */
    private function raiseNewRow(string $month, \Illuminate\Support\Collection $cells, int $userId): array
    {
        $rules = $this->rowRules();
        $refused = [];
        $typed = [];

        foreach ($cells as $cell) {
            $checked = Validator::make([$cell->column_key => $cell->value], [$cell->column_key => $rules[$cell->column_key] ?? []]);

            if ($checked->fails()) {
                $refused[] = 'New row on '.strtoupper(\Carbon\Carbon::parse($month)->format('F Y')).' · '
                    .ScheduleApprovals::headOf($cell->column_key).': '.$checked->errors()->first();

                continue;
            }

            $typed[$cell->column_key] = $cell->value;
        }

        if ($refused !== []) {
            return $refused;
        }

        $unnamed = DB::table('buyers')->where('buyer_code', 'UNNAMED')->value('buyer_id')
            ?? DB::table('buyers')->orderBy('buyer_id')->value('buyer_id');
        $name = strtoupper(trim((string) DB::table('users')->where('user_id', $userId)->value('full_name')));

        $where = 'New row on '.strtoupper(\Carbon\Carbon::parse($month)->format('F Y'));

        try {
            DB::transaction(function () use ($month, $typed, $userId, $unnamed, $name, $where) {
                $poId = DB::table('purchase_orders')->insertGetId([
                    'company_id' => 1,
                    'po_number' => 'NEW-'.strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)),
                    'buyer_id' => $unnamed,
                    'status_id' => DB::table('po_statuses')->where('status_code', 'DRAFT')->value('status_id')
                        ?? DB::table('po_statuses')->min('status_id'),
                    'order_type' => 'BULK',
                    'order_qty' => 0,
                    'order_date' => $month,
                    'schedule_month' => $month,
                    'merchandiser_name' => $name === '' ? null : mb_substr($name, 0, 80),
                    'created_by' => $userId,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $order = PurchaseOrder::query()->withoutCompanyScope()->find($poId);
                $refusal = $this->applyChanges($order, $typed, $userId);

                if ($refusal !== null) {
                    // Thrown so the transaction leaves nothing half-made behind.
                    throw new \RuntimeException($where.': '.($refusal->getData(true)['error']['message'] ?? 'the schedule could not take it.'));
                }

                // BYR NAME typed without a merchandiser after the dash still names them.
                if ($order->merchandiser_name === null && $name !== '') {
                    DB::table('purchase_orders')->where('po_id', $poId)->update(['merchandiser_name' => mb_substr($name, 0, 80)]);
                }

                ScheduleApprovals::askForRow($order, $userId);
            });
        } catch (\RuntimeException $refused) {
            return [$refused->getMessage()];
        }

        return [];
    }

    /**
     * What this merchandiser has typed on My PO and not sent, order by order.
     *
     * For the PO list, which shows the same orders as a list: each order with
     * edits waiting gets them listed — the column, what the schedule says now,
     * what they typed — and can be sent to the GM from there as from the sheet.
     */
    public function pendingDrafts(): JsonResponse
    {
        $userId = (int) ActingContext::userId();
        $drafts = DB::table('my_po_drafts')->where('user_id', $userId)->whereNotNull('po_id')->get()->groupBy('po_id');

        $orders = $drafts->isEmpty() ? collect() : $this->myOrders()
            ->with(ScheduleRow::relations())
            ->whereIn('purchase_orders.po_id', $drafts->keys()->all())
            ->get()
            ->keyBy('po_id');

        $rows = [];

        foreach ($drafts as $poId => $cells) {
            $order = $orders->get((int) $poId);

            if ($order === null) {
                continue;
            }

            $now = ScheduleApprovals::sheetOf($order);

            $rows[] = [
                'po_id' => (int) $poId,
                'po_number' => $order->po_number,
                'style_no' => $order->style->style_no ?? $order->po_number,
                'remove' => $cells->contains('column_key', self::REMOVE),
                'cells' => $cells->where('column_key', '!=', self::REMOVE)->map(fn ($cell) => [
                    'column' => $cell->column_key,
                    'head' => ScheduleApprovals::headOf($cell->column_key),
                    'was' => isset($now[$cell->column_key]) && $now[$cell->column_key] !== '' ? (string) $now[$cell->column_key] : null,
                    'now' => $cell->value,
                ])->values()->all(),
            ];
        }

        return ApiResponse::ok([
            'orders' => $rows,
            'new_rows' => DB::table('my_po_drafts')->where('user_id', $userId)->whereNull('po_id')->distinct()->count('new_row'),
        ]);
    }

    public function sendDrafts(Request $request): JsonResponse
    {
        $input = $request->validate([
            // Whole rows: every edit on them.
            'po_ids' => ['nullable', 'array', 'max:3000'],
            'po_ids.*' => ['integer'],
            // Or just these cells: the ones they picked, and none of the rest.
            'cells' => ['nullable', 'array', 'max:20000'],
            'cells.*.po_id' => ['required', 'integer'],
            'cells.*.column' => ['required', 'string', 'max:40'],
            'new_rows' => ['nullable', 'array', 'max:500'],
            'new_rows.*' => ['string', 'max:40'],
        ]);

        $userId = (int) ActingContext::userId();
        $picked = collect($input['cells'] ?? [])->map(fn ($cell) => $cell['po_id'].':'.$cell['column'])->flip();
        $poIds = array_unique(array_merge(
            array_map('intval', $input['po_ids'] ?? []),
            array_map(fn ($cell) => (int) $cell['po_id'], $input['cells'] ?? [])
        ));

        $orders = $this->myOrders()
            ->with(ScheduleRow::relations())
            ->whereIn('purchase_orders.po_id', $poIds)
            ->get()
            ->keyBy('po_id');

        $wholeRows = array_flip(array_map('intval', $input['po_ids'] ?? []));
        $drafts = DB::table('my_po_drafts')
            ->where('user_id', $userId)
            ->whereIn('po_id', $orders->keys()->all())
            ->get()
            // A row sent whole takes all its edits; otherwise only the cells picked.
            ->filter(fn ($draft) => isset($wholeRows[$draft->po_id]) || $picked->has($draft->po_id.':'.$draft->column_key))
            ->groupBy('po_id');

        $rows = 0;
        $changes = 0;
        $removals = 0;
        $refused = [];
        $rules = $this->rowRules();

        foreach ($drafts as $poId => $cells) {
            $order = $orders[$poId];
            $now = ScheduleApprovals::sheetOf($order);
            $held = [];

            foreach ($cells as $cell) {
                // Deleted on My PO: ask for the order to come off the schedule.
                if ($cell->column_key === self::REMOVE) {
                    DB::transaction(function () use ($order, $userId) {
                        ScheduleApprovals::askToRemove($order, $userId);
                        DB::table('my_po_drafts')
                            ->where('user_id', $userId)
                            ->where('po_id', $order->po_id)
                            ->where('column_key', self::REMOVE)
                            ->delete();
                    });
                    $removals++;

                    continue;
                }

                $checked = Validator::make([$cell->column_key => $cell->value], [$cell->column_key => $rules[$cell->column_key] ?? []]);

                if ($checked->fails()) {
                    $refused[] = ($order->style->style_no ?? $order->po_number).' · '.ScheduleApprovals::headOf($cell->column_key).': '.$checked->errors()->first();

                    continue;
                }

                $held[$cell->column_key] = [
                    'old' => $now[$cell->column_key] ?? null,
                    'new' => $cell->value,
                    // Applied on approval as the sheet would write it.
                    'payload' => ['sheet_value' => $cell->value],
                ];
            }

            if ($held === []) {
                continue;
            }

            DB::transaction(function () use ($order, $held, $userId) {
                ScheduleApprovals::ask($order, $held, $userId);
                DB::table('my_po_drafts')
                    ->where('user_id', $userId)
                    ->where('po_id', $order->po_id)
                    ->whereIn('column_key', array_keys($held))
                    ->delete();
            });

            $rows++;
            $changes += count($held);
        }

        // New rows: each becomes an order, waiting for the GM.
        $raised = 0;
        $newRows = DB::table('my_po_drafts')
            ->where('user_id', $userId)
            ->whereNull('po_id')
            ->whereIn('new_row', $input['new_rows'] ?? [])
            ->get()
            ->groupBy('new_row');

        foreach ($newRows as $key => $cells) {
            $why = $this->raiseNewRow((string) $cells->first()->schedule_month, $cells, $userId);

            if ($why !== []) {
                array_push($refused, ...$why);

                continue;
            }

            DB::table('my_po_drafts')->where('user_id', $userId)->whereNull('po_id')->where('new_row', $key)->delete();
            $raised++;
        }

        return ApiResponse::ok(['rows' => $rows, 'changes' => $changes, 'raised' => $raised, 'removals' => $removals, 'refused' => $refused]);
    }

    /**
     * Keep the workbook as the screen has it now.
     *
     * The body is the document itself, gzipped: a year of sheets is megabytes
     * as text and a few hundred kilobytes packed. The version the screen started
     * from rides in a header, and a save from a stale copy is refused.
     */
    public function saveWorkbook(Request $request, ScheduleWorkbookStore $store): JsonResponse
    {
        $packed = $request->getContent();

        [$json, $why] = $store->unpack($packed);

        if ($json === null) {
            return ApiResponse::error('workbook_unreadable', $why, 422);
        }

        $version = $store->save($packed, (int) $request->header('X-Workbook-Version', '0'), ActingContext::userId());

        if ($version === null) {
            return ApiResponse::error(
                'workbook_moved_on',
                'Somebody else saved the schedule while you had it open. Reload to see their changes. '
                .'What you typed into order rows is already on the orders; only formatting and free cells '
                .'you changed since they saved need doing again.',
                409
            );
        }

        return ApiResponse::ok(['version' => $version]);
    }

    /**
     * A picture that is on the schedule.
     *
     * Named by the fingerprint of its contents, so what is at an address never
     * changes and a browser that has fetched it once need never ask again.
     */
    public function picture(string $hash, ScheduleWorkbookStore $store): Response
    {
        $kept = preg_match('/^[0-9a-f]{64}$/', $hash) ? $store->picture($hash) : null;

        if ($kept === null) {
            return response('', 404);
        }

        return response($kept['bytes'], 200, [
            'Content-Type' => $kept['mime'],
            'Cache-Control' => 'private, max-age=31536000, immutable',
        ]);
    }

    /**
     * Keep a picture somebody has put on the schedule.
     *
     * The screen sends it under the fingerprint it worked out, and it is only
     * kept if the contents really have that fingerprint — otherwise one picture
     * could be filed under another's name and shown in its place.
     */
    public function keepPicture(Request $request, string $hash, ScheduleWorkbookStore $store): JsonResponse
    {
        $bytes = $request->getContent();
        $mime = strtolower(trim(explode(';', (string) $request->header('Content-Type'))[0]));

        if (! in_array($mime, ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'], true)) {
            return ApiResponse::error('not_a_picture', 'Only pictures can be placed on the schedule: PNG, JPEG, GIF, WebP or BMP.', 422);
        }

        if ($bytes === '' || strlen($bytes) > ScheduleWorkbookStore::LARGEST_PICTURE) {
            return ApiResponse::error('picture_too_large', 'That picture is larger than 20 MB. Make it smaller and paste it again.', 422);
        }

        if (! hash_equals(hash('sha256', $bytes), strtolower($hash))) {
            return ApiResponse::error('picture_damaged', 'The picture did not arrive whole. Paste it again.', 422);
        }

        return ApiResponse::ok(['hash' => $store->keepPicture($bytes, $mime, ActingContext::userId())]);
    }

    /**
     * Write changes to many rows at once.
     *
     * A paste of two hundred rows is one action to the person who made it and
     * should not be two hundred requests. Each row is still judged on its own:
     * one that cannot be written says why, and the rest go through.
     */
    public function updateRows(Request $request): JsonResponse
    {
        $request->validate([
            'rows' => ['required', 'array', 'max:3000'],
            'rows.*.po_id' => ['required', 'integer'],
            'rows.*.changes' => ['required', 'array'],
        ]);

        $results = [];

        foreach ($request->input('rows') as $asked) {
            $poId = (int) $asked['po_id'];
            $checked = Validator::make($asked['changes'], $this->rowRules());

            if ($checked->fails()) {
                $results[] = ['po_id' => $poId, 'error' => [
                    'code' => 'invalid',
                    'message' => $checked->errors()->first(),
                    'fields' => array_keys($checked->errors()->toArray()),
                ]];

                continue;
            }

            $order = PurchaseOrder::query()->withoutCompanyScope()->find($poId);

            if ($order === null) {
                $results[] = ['po_id' => $poId, 'error' => ['code' => 'not_found', 'message' => 'That row is not on the schedule.']];

                continue;
            }

            $refusal = $this->applyChanges($order, $checked->validated(), ActingContext::userId());

            $results[] = $refusal === null
                ? ['po_id' => $poId, 'row' => ScheduleRow::of($order, 0)]
                : ['po_id' => $poId, 'error' => $refusal->getData(true)['error']];
        }

        return ApiResponse::ok(['results' => $results]);
    }

    /**
     * Put a month's rows in the order the sheet has them in.
     *
     * On a spreadsheet the order of the rows is simply where they are: sort the
     * sheet, drag a row, insert one in the middle, and the order has changed
     * without anybody typing a number. The screen sends the rows as they stand
     * and each is given the line it is on.
     */
    public function reorder(Request $request, string $month): JsonResponse
    {
        if (! preg_match('/^\d{4}-\d{2}$/', $month)) {
            return ApiResponse::error('not_a_month', 'A tab is named by its year and month, as 2026-09.', 422);
        }

        $input = $request->validate([
            'po_ids' => ['present', 'array'],
            'po_ids.*' => ['integer'],
        ]);

        $lines = DB::table('purchase_orders')
            ->whereNull('deleted_at')
            ->whereRaw(self::MONTH_OF.' = ?', [$month.'-01'])
            ->orderByRaw('schedule_line IS NULL')
            ->orderBy('schedule_line')
            ->orderBy('po_id')
            ->pluck('schedule_line', 'po_id')
            ->all();

        // Only rows that are on this month, each once, in the order asked for;
        // anything the screen did not mention keeps its place after them.
        $asked = array_values(array_unique(array_filter(
            array_map('intval', $input['po_ids']),
            fn ($id) => array_key_exists($id, $lines)
        )));
        $placed = array_merge($asked, array_values(array_diff(array_keys($lines), $asked)));
        $moved = 0;

        foreach ($placed as $index => $poId) {
            if ((int) ($lines[$poId] ?? 0) !== $index + 1) {
                DB::table('purchase_orders')->where('po_id', $poId)->update(['schedule_line' => $index + 1]);
                $moved++;
            }
        }

        return ApiResponse::ok(['rows' => count($placed), 'moved' => $moved]);
    }

    /**
     * The columns, each with the longest text its field will hold.
     *
     * A cell on a spreadsheet takes whatever is typed into it. The field behind
     * it does not, and the screen needs to know the limit so that a long remark
     * is kept in full on the sheet and shortened only on its way to the order.
     */
    private function columns(): array
    {
        $rules = $this->rowRules();

        return array_map(function (array $column) use ($rules) {
            $for = $rules[$column['key']] ?? [];
            $column['headed'] = self::HEADED[$column['key']] ?? [$column['head']];

            foreach ($for as $rule) {
                if (in_array('string', $for, true) && str_starts_with((string) $rule, 'max:')) {
                    $column['max'] = (int) substr($rule, 4);
                }
            }

            return $column;
        }, self::COLUMNS);
    }

    /**
     * Put a new row on a month sheet.
     *
     * In the workbook this is one keystroke: insert a row, and start typing.
     * Here the row has to be an order, because that is what a row on this sheet
     * is — so it is created as a draft with the sheet's month on it and nothing
     * else decided. The buyer is the one the schedule already uses for a line
     * nobody has named yet, and typing into BYR NAME replaces it.
     *
     * It arrives where the person asked for it, and the rows below shuffle
     * down, which is what inserting a row does in a spreadsheet.
     */
    public function insertRow(Request $request, string $month): JsonResponse
    {
        if (! preg_match('/^\d{4}-\d{2}$/', $month)) {
            return ApiResponse::error('not_a_month', 'A tab is named by its year and month, as 2026-09.', 422);
        }

        $input = $request->validate([
            'after_po_id' => ['nullable', 'integer'],
            'position' => ['nullable', 'integer', 'min:1'],
        ]);

        $first = $month.'-01';

        $unnamed = DB::table('buyers')->where('buyer_code', 'UNNAMED')->value('buyer_id')
            ?? DB::table('buyers')->orderBy('buyer_id')->value('buyer_id');

        if ($unnamed === null) {
            return ApiResponse::error(
                'no_buyer_to_start_from',
                'There are no buyers yet, and a row has to belong to one. Add a buyer first.',
                422
            );
        }

        $poId = DB::table('purchase_orders')->insertGetId([
            'company_id' => 1,
            // Recognisable as a row somebody started on the sheet and has not
            // finished, rather than a number that looks like a buyer's.
            'po_number' => 'NEW-'.strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)),
            'buyer_id' => $unnamed,
            'status_id' => DB::table('po_statuses')->where('status_code', 'DRAFT')->value('status_id')
                ?? DB::table('po_statuses')->min('status_id'),
            'order_type' => 'BULK',
            'order_qty' => 0,
            'order_date' => $first,
            'schedule_month' => $first,
            'created_by' => ActingContext::userId(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $order = PurchaseOrder::query()->withoutCompanyScope()->find($poId);

        // Where it goes: under the row it was inserted from, or at the position
        // asked for, or at the bottom.
        $position = $input['position'] ?? null;

        if ($position === null && ($input['after_po_id'] ?? null) !== null) {
            $above = DB::table('purchase_orders')
                ->where('po_id', $input['after_po_id'])
                ->value('schedule_line');

            $position = $above === null ? null : (int) $above + 1;
        }

        if ($position !== null) {
            $this->moveRow($order, $position);
        }

        $order->refresh()->load(ScheduleRow::relations());

        return ApiResponse::ok(['row' => ScheduleRow::of($order, $position ?? 0)]);
    }

    /**
     * Take a row off the sheet.
     *
     * Archived rather than erased. A row that reached production has stock
     * movements, requirements and quality records pointing at it, and removing
     * the row would strand every one of them — so the order is withdrawn the
     * same way it is withdrawn anywhere else in the system, and the sheet stops
     * showing it.
     */
    public function deleteRow(Request $request, int $poId): JsonResponse
    {
        $order = PurchaseOrder::query()->withoutCompanyScope()->find($poId);

        if ($order === null) {
            return ApiResponse::error('not_found', 'That row is not on the schedule.', 404);
        }

        $shipped = (float) ($order->shipped_qty ?? 0);

        if ($shipped > 0) {
            return ApiResponse::error(
                'already_shipped',
                'This order has '.number_format($shipped).' pieces shipped against it, so it cannot be '
                .'taken off the schedule. Mark it cancelled instead — the row turns red and the history stays.',
                422
            );
        }

        $order->updated_by = ActingContext::userId();
        $order->save();
        $order->delete();

        return ApiResponse::ok(['removed' => $poId]);
    }

    /**
     * Change one cell, or the colour of one row.
     *
     * A colour set here is a person's choice and is recorded as such, which is
     * what stops the automatic rules from overruling it the next time the order
     * is touched. Clearing it hands the row back to those rules.
     */
    public function updateRow(Request $request, int $poId): JsonResponse
    {
        // Read across both companies, for the same reason the month is.
        $order = PurchaseOrder::query()->withoutCompanyScope()->find($poId);

        if ($order === null) {
            return ApiResponse::error('not_found', 'That row is not on the schedule.', 404);
        }

        $input = $request->validate($this->rowRules());

        return $this->applyChanges($order, $input, ActingContext::userId())
            ?? ApiResponse::ok(['row' => ScheduleRow::of($order, 0)]);
    }

    /**
     * Every change waiting for the GM, with where it is on the sheet and what
     * the cell says now.
     */
    public function changes(): JsonResponse
    {
        $waiting = ScheduleApprovals::waiting();

        $orders = PurchaseOrder::query()
            ->withoutCompanyScope()
            ->with(ScheduleRow::relations())
            ->whereIn('po_id', $waiting->pluck('po_id')->unique()->all())
            ->get()
            ->keyBy('po_id');

        return ApiResponse::ok([
            'changes' => $waiting
                ->filter(fn ($request) => isset($orders[$request->po_id]))
                ->map(function ($request) use ($orders) {
                    $po = $orders[$request->po_id];
                    $now = ScheduleApprovals::sheetOf($po);
                    $month = ScheduleRow::monthOf($po);

                    return ScheduleApprovals::present($request) + [
                        'month' => $month === null ? null : substr($month, 0, 7),
                        'po_number' => $po->po_number,
                        'style_no' => $po->style->style_no ?? null,
                        'current_value' => $request->column_key === null ? null : ($now[$request->column_key] ?? null),
                    ];
                })
                ->values(),
        ]);
    }

    /**
     * Put a waiting change on the sheet.
     *
     * As asked, it is the form save that was held back, applied now exactly as
     * it was sent — every rule the form follows, followed. Corrected by the GM,
     * it is what they typed, written to the cell the way the sheet writes it.
     */
    public function approveChange(Request $request, int $id): JsonResponse
    {
        $change = DB::table('schedule_change_requests')->where('request_id', $id)->first();

        if ($change === null || $change->status !== 'pending') {
            return ApiResponse::error('not_waiting', 'That change has already been decided.', 409);
        }

        $order = PurchaseOrder::query()->withoutCompanyScope()->find($change->po_id);

        if ($order === null) {
            return ApiResponse::error('not_found', 'The order this change was for is no longer on the schedule.', 404);
        }

        $userId = ActingContext::userId();
        $applied = null;

        // A change sent from My PO is a cell of the sheet, and goes on the way
        // the sheet writes it; one from the order form goes on as the form
        // sent it. Either way the GM may correct it first.
        $payload = json_decode((string) $change->payload, true) ?: [];
        $fromSheet = is_array($payload) && array_key_exists('sheet_value', $payload);

        // Asked to come off the schedule: archived, as deleting its row on the
        // sheet archives it — and refused the same way once it has shipped.
        if ($change->kind === 'remove_row' && (float) ($order->shipped_qty ?? 0) > 0) {
            return ApiResponse::error(
                'already_shipped',
                'This order has '.number_format((float) $order->shipped_qty).' pieces shipped against it, so it cannot be '
                .'taken off the schedule. Turn the request down, and mark the order cancelled instead.',
                422
            );
        }

        $refusal = DB::transaction(function () use ($request, $change, $order, $userId, $payload, $fromSheet, &$applied) {
            if ($change->kind === 'remove_row') {
                DB::table('schedule_change_requests')->where('request_id', $change->request_id)->update([
                    'status' => 'approved',
                    'decided_by' => $userId,
                    'decided_at' => now(),
                ]);
                // Anything else still waiting on it has nothing left to change.
                DB::table('schedule_change_requests')
                    ->where('po_id', $order->po_id)
                    ->where('status', 'pending')
                    ->update(['status' => 'superseded', 'decided_by' => $userId, 'decided_at' => now()]);

                ScheduleApprovals::tellTheAsker($change, true, null, $userId);

                $order->updated_by = $userId;
                $order->save();
                $order->delete();

                return null;
            }

            if ($change->kind === 'cell' && ($request->boolean('edited') || $fromSheet)) {
                $column = $change->column_key;
                $value = $request->boolean('edited') ? $request->input('value') : $payload['sheet_value'];

                // Written the way a person reads them on the approval, sent
                // the way the sheet sends them.
                if ($column === 'schedule_awareness') {
                    $value = in_array(strtolower(trim((string) $value)), ['1', 'yes', 'true'], true);
                } elseif ($column === 'schedule_month' && is_string($value) && preg_match('/^\d{4}-\d{2}$/', trim($value))) {
                    $value = trim($value).'-01';
                }

                $checked = Validator::make([$column => $value], array_intersect_key($this->rowRules(), [$column => true]));

                if ($checked->fails()) {
                    return ApiResponse::error('invalid', $checked->errors()->first(), 422);
                }

                $refused = $this->applyChanges($order, $checked->validated(), $userId);

                if ($refused !== null) {
                    return $refused;
                }

                $applied = $request->boolean('edited') ? ScheduleApprovals::text($value) : null;
            } elseif ($change->kind === 'cell') {
                app(PurchaseOrderService::class)->update($order, $payload);
            }

            DB::table('schedule_change_requests')->where('request_id', $change->request_id)->update([
                'status' => 'approved',
                'decided_by' => $userId,
                'decided_at' => now(),
                'applied_value' => $applied,
            ]);

            ScheduleApprovals::tellTheAsker($change, true, $applied, $userId);

            return null;
        });

        if ($refusal !== null) {
            return $refusal;
        }

        if ($change->kind === 'remove_row') {
            return ApiResponse::ok(['removed' => (int) $order->po_id]);
        }

        $order->refresh()->load(ScheduleRow::relations());

        return ApiResponse::ok(['row' => ScheduleRow::of($order)]);
    }

    /**
     * Leave a waiting change off the sheet.
     *
     * The order keeps what it said. A new order turned down comes off its month
     * sheet and stays an order, with anything else waiting on it turned down too.
     */
    public function rejectChange(Request $request, int $id): JsonResponse
    {
        $change = DB::table('schedule_change_requests')->where('request_id', $id)->first();

        if ($change === null || $change->status !== 'pending') {
            return ApiResponse::error('not_waiting', 'That change has already been decided.', 409);
        }

        $decided = ['status' => 'rejected', 'decided_by' => ActingContext::userId(), 'decided_at' => now()];

        DB::transaction(function () use ($change, $decided) {
            if ($change->kind === 'new_row') {
                DB::table('purchase_orders')->where('po_id', $change->po_id)->update(['schedule_hidden' => 1]);
                DB::table('schedule_change_requests')
                    ->where('po_id', $change->po_id)
                    ->where('status', 'pending')
                    ->update($decided);
            }

            DB::table('schedule_change_requests')->where('request_id', $change->request_id)->update($decided);

            ScheduleApprovals::tellTheAsker($change, false, null, $decided['decided_by']);
        });

        return ApiResponse::ok(['rejected' => $id]);
    }

    /**
     * Paint a row: its colour, and its red lettering.
     *
     * For those who read the sheet without keeping it — management, with every
     * colour, and a merchandiser, with yellow and blue on the orders they sent.
     * The GM and the administrator paint on the sheet itself.
     */
    public function colourRow(Request $request, int $poId): JsonResponse
    {
        $input = $request->validate([
            'schedule_highlight' => ['nullable', 'in:'.implode(',', ScheduleColours::ALL)],
            'schedule_awareness' => ['nullable', 'boolean'],
        ]);
        $user = ActingContext::user();
        $allowed = ScheduleColours::allowedFor($user);

        if ($allowed === []) {
            return ApiResponse::error('colour_not_yours', 'Only management, the GM, the administrator and merchandising colour rows on the master schedule.', 403);
        }

        $order = PurchaseOrder::query()->withoutCompanyScope()->find($poId);

        if ($order === null || ScheduleRow::monthOf($order) === null) {
            return ApiResponse::error('not_found', 'That row is not on the schedule.', 404);
        }

        if (array_key_exists('schedule_highlight', $input) && ! in_array($input['schedule_highlight'], [...$allowed, ...(ScheduleColours::usesEvery($user) ? [null] : [])], true)) {
            return ApiResponse::error('colour_not_yours', 'A merchandiser marks a row YELLOW (new insert) or BLUE (amendment + comments). The other colours are for management, the GM and the administrator.', 403);
        }

        if (array_key_exists('schedule_awareness', $input) && ! ScheduleColours::usesEvery($user)) {
            return ApiResponse::error('colour_not_yours', 'The red lettering (awareness) is for management, the GM and the administrator.', 403);
        }

        return $this->applyChanges($order, $input, ActingContext::userId())
            ?? ApiResponse::ok(['row' => ScheduleRow::of($order, 0)]);
    }

    /** What may be sent for a row, and what each of them has to be. */
    private function rowRules(): array
    {
        return array_merge(self::EDITABLE, self::DERIVED, [
            'schedule_highlight' => ['nullable', 'in:follow-up,pre-booking,new-insert,amendment,cancelled'],
            'schedule_awareness' => ['nullable', 'boolean'],
            'schedule_note' => ['nullable', 'string', 'max:400'],
            // A row cut from one month sheet and put on another has moved month.
            'schedule_month' => ['nullable', 'date_format:Y-m-d'],
        ]);
    }

    /**
     * Write a set of changes to one order.
     *
     * Returns null when they were written — the order is then saved, placed and
     * reloaded — or the refusal to send back when one of them could not be.
     */
    private function applyChanges(PurchaseOrder $order, array $input, ?int $userId): ?JsonResponse
    {
        // Where they asked to put the row, kept before the loop below clears
        // it: SL is a position and is acted on after the save, not before.
        $position = $input['sl'] ?? null;

        // The order as it stood, so the rest of it can be kept in step with
        // whatever this change says — see ScheduleOrderRules.
        $before = $order->getAttributes();
        $wasColour = $order->is_cancelled ? 'cancelled' : $order->schedule_highlight;
        $wasAware = (bool) $order->schedule_awareness;

        // The order's own fields go on first. One of the eight below divides by
        // the quantity, and a person who changed the quantity and the total in
        // the same edit means the new quantity.
        foreach (array_keys(self::EDITABLE) as $field) {
            if (array_key_exists($field, $input)) {
                $order->{$field} = $input[$field] === '' ? null : $input[$field];
                unset($input[$field]);
            }
        }

        // Then the eight columns that are not fields of the order. Each is
        // written to whatever actually holds it — the style, the gauge, the
        // company — so that changing it here changes it everywhere, which is
        // the whole reason this screen is the order book rather than a copy of
        // it. Anything that cannot be written is refused with the reason.
        foreach (array_keys(self::DERIVED) as $column) {
            if (! array_key_exists($column, $input)) {
                continue;
            }

            $refusal = $this->writeDerived($order, $column, $input[$column]);
            unset($input[$column]);

            if ($refusal !== null) {
                return $refusal;
            }
        }

        if (array_key_exists('schedule_highlight', $input)) {
            $order->schedule_highlight = $input['schedule_highlight'];
            // Null means "let the rules decide again"; anything else is a choice.
            $order->schedule_highlight_is_manual = $input['schedule_highlight'] !== null;

            // Red is not a mark on this sheet, it is the fact: every month
            // prints RED- CANCELLED above its rows, and the import reads a red
            // row as a cancelled order. So painting a row red cancels the
            // order, and taking the red off one brings it back.
            if ($input['schedule_highlight'] === 'cancelled') {
                $order->is_cancelled = 1;
            } elseif ($order->is_cancelled) {
                $order->is_cancelled = 0;
                $order->cancel_reason = null;
            }

            unset($input['schedule_highlight']);
        }

        foreach ($input as $field => $value) {
            $order->{$field} = $value === '' ? null : $value;
        }

        // A row started on the sheet is numbered after its style, the way the
        // import numbers every other row, as soon as it has one.
        if ($order->style_id !== null && str_starts_with((string) $order->po_number, 'NEW-')) {
            $style = DB::table('styles')->where('style_id', $order->style_id)->value('style_no');

            if ($style !== null) {
                $order->po_number = ScheduleOrderRules::orderNumber(
                    (int) $order->company_id,
                    $style,
                    (string) ($order->schedule_month ?? $order->order_date?->format('Y-m-d') ?? date('Y-m-01')),
                    (int) $order->po_id
                );
            }
        }

        ScheduleOrderRules::apply($order, $before);

        $order->updated_by = $userId;
        $order->save();

        ScheduleOrderRules::followProductionStatus($order);

        // A colour changed, or the red lettering: the people it concerns are told.
        ScheduleColours::tell(
            $order,
            $wasColour,
            $order->is_cancelled ? 'cancelled' : $order->schedule_highlight,
            $wasAware,
            (bool) $order->schedule_awareness,
            $userId
        );

        // Now that the row is saved, put it where they asked for it.
        if ($position !== null) {
            $this->moveRow($order, (int) $position);
        }

        $order->refresh()->load(ScheduleRow::relations());

        return null;
    }

    /**
     * Write one of the eight columns that live somewhere other than the order.
     *
     * Returns null when it was written, or the refusal to send back when it
     * could not be. Nothing here guesses: where a value has to match something
     * that already exists — a gauge, a factory — and does not, the answer says
     * so and names what would work, rather than keeping the old value quietly
     * and letting somebody believe they changed it.
     */
    private function writeDerived(PurchaseOrder $order, string $column, mixed $value): ?JsonResponse
    {
        $text = is_string($value) ? trim($value) : $value;
        $text = ($text === '' ? null : $text);

        switch ($column) {
            // Where the row sits on its sheet. Typing into SL moves the row.
            case 'sl':
                // Handled after the save, in moveRow(), because putting a row
                // seventh means renumbering the six above it too.
                return null;

            // The sheet's own first column. It carries three facts in one
            // string — ONLY- UZZAL is the brand, then the merchandiser — so as
            // well as keeping the wording, each part is matched back to the
            // record that holds it. A new row starts on the unnamed buyer and
            // becomes a real one the moment somebody types into this cell.
            case 'buyer_name':
                ScheduleOrderRules::readBuyerLabel($order, $text === null ? null : (string) $text);

                return null;

            case 'style_no':
                return $this->writeStyle($order, 'style_no', $text, 60);

            case 'style_details':
                $order->schedule_style_details = $text;

                return $this->writeStyle($order, 'style_name', $text, 150);

            case 'yarn_composition':
                $order->schedule_yarn_composition = $text;

                return $this->writeStyle($order, 'quality', $text, 120);

            // A gauge is one of a short list, and an order points at one of
            // them rather than carrying the text itself.
            case 'gauge':
                if ($text === null) {
                    $order->gauge_id = null;

                    return null;
                }

                $wanted = strtoupper(str_replace(' ', '', (string) $text));

                $gauge = DB::table('gauges')
                    ->whereIn(DB::raw('UPPER(REPLACE(gauge_code, " ", ""))'), [$wanted, $wanted.'GG'])
                    ->first();

                if ($gauge === null) {
                    $known = DB::table('gauges')->orderBy('gauge_id')->pluck('gauge_code')->implode(', ');

                    return ApiResponse::error(
                        'no_such_gauge',
                        'There is no gauge called that. The gauges are: '.$known.'.',
                        422
                    );
                }

                $order->gauge_id = $gauge->gauge_id;

                return null;

            // Worked out by the database as quantity times minutes a garment,
            // so the way to change the total is to change the rate behind it.
            case 'total_minutes':
                if ($text === null) {
                    $order->costing_minutes = null;

                    return null;
                }

                $quantity = (float) ($order->order_qty ?? 0);

                if ($quantity <= 0) {
                    return ApiResponse::error(
                        'no_quantity_to_divide',
                        'The total is the order quantity times the minutes a garment takes, and this '
                        .'row has no quantity. Put the quantity in first.',
                        422
                    );
                }

                $order->costing_minutes = round(((float) $text) / $quantity, 2);

                return null;

            // Which of the two factories the order belongs to. The sheet writes
            // DSIL where the company is recorded as DISL.
            case 'dsil_order':
                if (! ScheduleOrderRules::moveToFactory($order, $text === null ? null : (string) $text)) {
                    return ApiResponse::error(
                        'no_such_factory',
                        'Leave this empty for BWSL, or put DISL in it for the other factory.',
                        422
                    );
                }

                return null;
        }

        return null;
    }

    /**
     * Change one field of the style this order is for.
     *
     * Two things constrain this. A style is shared — 382 of them carry more
     * than one order — so renaming one from a single row of the schedule would
     * rewrite every other order pointing at it, which is the kind of edit
     * nobody can see happening. And a style number is unique across the whole
     * catalogue, so two styles cannot both claim one.
     *
     * Between them those decide what a typed style number means:
     *
     *   - a style already carries that number  → point this order at it
     *   - nothing carries it, and this style is this order's alone → rename it
     *   - nothing carries it, and the style is shared → give this order a new
     *     one, and leave the others reading what they always read
     *
     * The two descriptive fields are simpler: they are renamed on a style this
     * order owns, and otherwise left alone, because the schedule keeps its own
     * copy of both and nothing else would survive the rename intact.
     */
    private function writeStyle(PurchaseOrder $order, string $field, ?string $value, int $limit): ?JsonResponse
    {
        $value = $value === null ? null : mb_substr($value, 0, $limit);

        // A row started on the sheet has no style until somebody types one.
        // The number either names a style that exists, or it is a new one for
        // the buyer the row is under.
        if ($order->style_id === null) {
            if ($field !== 'style_no' || $value === null) {
                return null;
            }

            $order->style_id = DB::table('styles')->where('style_no', $value)->value('style_id')
                ?? DB::table('styles')->insertGetId([
                    'company_id' => $order->company_id,
                    'buyer_id' => $order->buyer_id,
                    'style_no' => $value,
                    // A style has to be called something; until somebody
                    // fills in STYLE DETAILS it is called by its number.
                    'style_name' => mb_substr($order->schedule_style_details ?? $value, 0, 150),
                    'quality' => $order->schedule_yarn_composition === null
                        ? null
                        : mb_substr($order->schedule_yarn_composition, 0, 120),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

            return null;
        }

        $shared = DB::table('purchase_orders')
            ->where('style_id', $order->style_id)
            ->whereNull('deleted_at')
            ->where('po_id', '!=', $order->po_id)
            ->exists();

        if ($field !== 'style_no') {
            if (! $shared) {
                DB::table('styles')->where('style_id', $order->style_id)->update([
                    $field => $value,
                    'updated_at' => now(),
                ]);
            }

            return null;
        }

        if ($value === null) {
            return null;
        }

        // Style numbers are unique, so there is at most one to find, whoever
        // the buyer is. Styles are not soft-deleted; there is no deleted_at.
        $existing = DB::table('styles')->where('style_no', $value)->first();

        if ($existing !== null) {
            $order->style_id = $existing->style_id;

            return null;
        }

        $current = DB::table('styles')->where('style_id', $order->style_id)->first();

        if ($current === null) {
            return null;
        }

        if (! $shared) {
            DB::table('styles')->where('style_id', $order->style_id)->update([
                'style_no' => $value,
                'updated_at' => now(),
            ]);

            return null;
        }

        $order->style_id = DB::table('styles')->insertGetId([
            'company_id' => $current->company_id,
            'buyer_id' => $current->buyer_id,
            'style_no' => $value,
            'style_name' => $current->style_name,
            'quality' => $current->quality,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return null;
    }

    /**
     * Move a row to a position on its sheet, and renumber the rest around it.
     *
     * SL is what the sheet shows in its first column, and what it shows is the
     * row's position: 1, 2, 3, down the page. So typing 7 into it means "put
     * this row seventh", not "give this row the number seven" — and the only
     * way that stays true is to renumber the whole month afterwards, which is
     * also what dragging a row in Excel does.
     *
     * Cheap enough to do on every move: the largest month in this workbook is
     * four hundred rows.
     */
    private function moveRow(PurchaseOrder $order, int $position): void
    {
        $month = $order->schedule_month
            ?? ($order->order_date ? $order->order_date->format('Y-m-01') : null);

        if ($month === null) {
            return;
        }

        $ids = DB::table('purchase_orders')
            ->selectRaw('po_id')
            ->whereNull('deleted_at')
            ->whereRaw(self::MONTH_OF.' = ?', [$month])
            ->orderByRaw('schedule_line IS NULL')
            ->orderBy('schedule_line')
            ->orderBy('po_id')
            ->pluck('po_id')
            ->all();

        $ids = array_values(array_filter($ids, fn ($id) => $id !== $order->po_id));

        // Clamped rather than refused: asking for row nine hundred of a four
        // hundred row sheet plainly means "put it last".
        $at = max(0, min($position - 1, count($ids)));
        array_splice($ids, $at, 0, [$order->po_id]);

        foreach ($ids as $index => $id) {
            DB::table('purchase_orders')->where('po_id', $id)->update([
                'schedule_line' => $index + 1,
            ]);
        }
    }
}
