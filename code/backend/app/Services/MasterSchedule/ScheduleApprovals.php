<?php

namespace App\Services\MasterSchedule;

use App\Models\PurchaseOrder;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * What reaches the master schedule, the GM decides.
 *
 * The order form and the sheet are one record. A change somebody else makes on
 * the form to anything the sheet shows does not go onto the order: it waits
 * here, and the sheet shows the cell highlighted with who asked for it. The
 * GM approves it, corrects it first, or turns it down. Until then the order
 * reads as it did — on the sheet and everywhere else — so nobody plans on a
 * figure the GM has not seen.
 *
 * The GM and the administrator keep the schedule; what they change goes
 * straight through, from the sheet or from the form.
 */
class ScheduleApprovals
{
    /**
     * The sheet's columns a change can wait on, and the fields of the order
     * form behind each.
     *
     * A change is noticed by what it does to the row, not by which field was
     * typed in — a buyer picked from the list changes BYR NAME as surely as
     * typing into it does. What waits is every form field behind that column.
     */
    public const FED_BY = [
        'buyer_name' => ['schedule_buyer_label', 'buyer_id', 'brand', 'merchandiser_name'],
        'style_no' => ['style_id', 'style_no'],
        'gauge' => ['gauge', 'gauge_id'],
        'order_qty' => ['order_qty'],
        'inspection_date' => ['inspection_date'],
        'yarn_local_status' => ['yarn_local_status'],
        'yarn_import_status' => ['yarn_import_status'],
        'linking_yarn_status' => ['linking_yarn_status'],
        'trims_eta' => ['trims_eta'],
        'attachment_note' => ['attachment_note'],
        'elastic_note' => ['elastic_note'],
        'pp_status' => ['pp_status'],
        'production_status_note' => ['production_status_note'],
        'projected_local_start' => ['projected_local_start'],
        'projected_import_start' => ['projected_import_start'],
        'lead_time_local_days' => ['lead_time_local_days'],
        'lead_time_import_days' => ['lead_time_import_days'],
        'yarn_composition' => ['schedule_yarn_composition'],
        'style_details' => ['item_name_code', 'schedule_style_details'],
        'remarks' => ['remarks'],
        'certificate' => ['certificate'],
        'costing_minutes' => ['costing_minutes'],
        'yarn_local_month' => ['yarn_local_month'],
        'yarn_import_month' => ['yarn_import_month'],
        'dsil_order' => ['factory'],
        'schedule_highlight' => ['schedule_highlight'],
        'schedule_awareness' => ['schedule_awareness'],
        'schedule_month' => ['schedule_month', 'order_date'],
    ];

    /** What the three that are not columns are called where a person reads them. */
    private const NAMED = [
        'schedule_highlight' => 'Row colour',
        'schedule_awareness' => 'Red lettering',
        'schedule_month' => 'Month sheet',
    ];

    /** Whether this person's changes reach the sheet without waiting. */
    public static function keepsTheSchedule(?User $user): bool
    {
        // Nobody signed in is the system itself — an import, a scheduled job.
        return $user === null || $user->canWriteModule('schedule');
    }

    /** A column as the sheet heads it. */
    public static function headOf(string $column): string
    {
        foreach (ScheduleRow::COLUMNS as $known) {
            if ($known['key'] === $column) {
                return $known['head'];
            }
        }

        return self::NAMED[$column] ?? $column;
    }

    /**
     * The row as these approvals compare it: every column a change can wait
     * on, written as text the way a person would read it.
     *
     * @return array<string, ?string>
     */
    public static function sheetOf(PurchaseOrder $po): array
    {
        $row = ScheduleRow::of($po);
        $row['schedule_highlight'] = $row['highlight'];
        $row['schedule_awareness'] = $row['awareness'] ? 'Yes' : null;
        $row['schedule_month'] = ScheduleRow::monthOf($po);

        $out = [];

        foreach (array_keys(self::FED_BY) as $column) {
            $out[$column] = self::text($row[$column] ?? null);
        }

        return $out;
    }

    /** A value as text: numbers without a trailing .0, blanks as nothing. */
    public static function text(mixed $value): ?string
    {
        if ($value === null || $value === false) {
            return null;
        }

        if ($value === true) {
            return 'Yes';
        }

        if (is_float($value) || is_int($value)) {
            return rtrim(rtrim(number_format((float) $value, 4, '.', ''), '0'), '.');
        }

        $value = trim((string) $value);

        return $value === '' ? null : $value;
    }

    /**
     * Which columns a form save would change, before and after.
     *
     * @param  array<string, ?string>  $before  sheetOf() the order as it stands
     * @param  array<string, ?string>  $after  sheetOf() the order as the form would leave it
     * @return array<string, array{old: ?string, new: ?string, payload: array}>
     */
    public static function differences(array $before, array $after, array $input): array
    {
        $changed = [];

        foreach ($after as $column => $value) {
            if (($before[$column] ?? null) === $value) {
                continue;
            }

            $changed[$column] = [
                'old' => $before[$column] ?? null,
                'new' => $value,
                'payload' => array_intersect_key($input, array_flip(self::FED_BY[$column])),
            ];
        }

        return $changed;
    }

    /** The form fields that wait with these columns. */
    public static function heldFields(array $columns): array
    {
        return array_values(array_unique(array_merge(...array_map(
            fn (string $column) => self::FED_BY[$column] ?? [],
            array_keys($columns)
        ) ?: [[]])));
    }

    /**
     * Put the held changes up for the GM, each replacing any still waiting on
     * the same cell — the latest thing asked for is the one to decide on.
     */
    public static function ask(PurchaseOrder $order, array $held, ?int $userId): void
    {
        $first = null;

        foreach ($held as $column => $change) {
            DB::table('schedule_change_requests')
                ->where('po_id', $order->po_id)
                ->where('column_key', $column)
                ->where('status', 'pending')
                ->update(['status' => 'superseded', 'decided_at' => now()]);

            $id = DB::table('schedule_change_requests')->insertGetId([
                'po_id' => $order->po_id,
                'kind' => 'cell',
                'column_key' => $column,
                'old_value' => $change['old'],
                'new_value' => $change['new'],
                'payload' => json_encode($change['payload']),
                'status' => 'pending',
                'requested_by' => $userId,
                'requested_at' => now(),
            ]);

            $first ??= $id;
        }

        if ($first !== null) {
            $heads = array_map(fn ($column) => self::headOf($column), array_keys($held));

            self::tellTheApprovers(
                $order,
                $first,
                'Change waiting for approval',
                self::nameOf($userId).' asked to change '.implode(', ', $heads).' on '.self::orderName($order).'.'
            );
        }
    }

    /** An order somebody else raised, on its sheet and waiting for the GM. */
    public static function askForRow(PurchaseOrder $order, ?int $userId): void
    {
        $id = DB::table('schedule_change_requests')->insertGetId([
            'po_id' => $order->po_id,
            'kind' => 'new_row',
            'status' => 'pending',
            'requested_by' => $userId,
            'requested_at' => now(),
        ]);

        self::tellTheApprovers(
            $order,
            $id,
            'New order waiting for approval',
            self::nameOf($userId).' raised '.self::orderName($order).'. It is on the master schedule, waiting for you.'
        );
    }

    /** An order sent before and still waiting: say so to the approvers again. */
    public static function remind(PurchaseOrder $order, int $requestId, ?int $userId): void
    {
        self::tellTheApprovers(
            $order,
            $requestId,
            'New order still waiting for approval',
            self::nameOf($userId).' sent '.self::orderName($order).' again. It is on the master schedule, waiting for you.'
        );
    }

    /** An order a merchandiser deleted on My PO, asked to come off the schedule. */
    public static function askToRemove(PurchaseOrder $order, ?int $userId): void
    {
        // Asked again, the latest stands.
        DB::table('schedule_change_requests')
            ->where('po_id', $order->po_id)
            ->where('kind', 'remove_row')
            ->where('status', 'pending')
            ->update(['status' => 'superseded', 'decided_at' => now()]);

        $id = DB::table('schedule_change_requests')->insertGetId([
            'po_id' => $order->po_id,
            'kind' => 'remove_row',
            'status' => 'pending',
            'requested_by' => $userId,
            'requested_at' => now(),
        ]);

        self::tellTheApprovers(
            $order,
            $id,
            'Order to take off the schedule',
            self::nameOf($userId).' asked to take '.self::orderName($order).' off the master schedule.'
        );
    }

    /**
     * Say so to whoever approves: every role that keeps the schedule.
     *
     * Addressed to the role rather than to today's GM, so it reaches whoever
     * holds the job when it is read — and to both factories, because one
     * workbook covers both. The link opens the sheet on the change.
     */
    private static function tellTheApprovers(PurchaseOrder $order, int $requestId, string $title, string $message): void
    {
        $roles = DB::table('role_modules as rm')
            ->join('modules as m', 'm.module_id', '=', 'rm.module_id')
            ->where('m.module_key', 'schedule')
            ->where('rm.can_write', 1)
            ->pluck('rm.role_id');

        foreach ($roles as $roleId) {
            DB::table('notifications')->insert([
                'company_id' => null,
                'role_id' => $roleId,
                'title' => mb_substr($title, 0, 150),
                'message' => mb_substr($message, 0, 500),
                'notification_type' => 'warning',
                'category' => 'schedule',
                'entity_type' => 'purchase_orders',
                'entity_id' => $order->po_id,
                'link_url' => '/master-schedule?change='.$requestId,
                'created_at' => now(),
            ]);
        }
    }

    /** Tell the person who asked what the GM decided. */
    public static function tellTheAsker(object $request, bool $approved, ?string $value, ?int $decidedBy): void
    {
        if ($request->requested_by === null) {
            return;
        }

        $order = PurchaseOrder::query()->withoutCompanyScope()->with('style')->find($request->po_id);

        if ($order === null) {
            return;
        }

        $what = match ($request->kind) {
            'new_row' => 'Your new order '.self::orderName($order),
            'remove_row' => 'Your request to take '.self::orderName($order).' off the schedule',
            default => 'Your change to '.self::headOf((string) $request->column_key).' on '.self::orderName($order),
        };

        $message = $approved
            ? $what.' was approved by '.self::nameOf($decidedBy)
                .($value !== null && $value !== $request->new_value ? ', corrected to "'.$value.'"' : '')
                .match ($request->kind) {
                    'new_row' => ' and stays on the master schedule.',
                    'remove_row' => '; the order is off the master schedule.',
                    default => ' and is now on the master schedule.',
                }
            : $what.' was turned down by '.self::nameOf($decidedBy)
                .match ($request->kind) {
                    'new_row' => '. It is off the master schedule and stays an order.',
                    'remove_row' => '. The order stays on the master schedule.',
                    default => '. The order keeps what it said.',
                };

        DB::table('notifications')->insert([
            'company_id' => null,
            'user_id' => $request->requested_by,
            'title' => $approved ? 'Change approved' : 'Change turned down',
            'message' => mb_substr($message, 0, 500),
            'notification_type' => $approved ? 'success' : 'danger',
            'category' => 'schedule',
            'entity_type' => 'purchase_orders',
            'entity_id' => $order->po_id,
            'link_url' => '/merchandise',
            'created_at' => now(),
        ]);
    }

    public static function nameOf(?int $userId): string
    {
        return ($userId === null ? null : DB::table('users')->where('user_id', $userId)->value('full_name')) ?? 'Somebody';
    }

    /** An order as people name it: its style, then the month sheet it is on. */
    public static function orderName(PurchaseOrder $order): string
    {
        $style = $order->style?->style_no ?? DB::table('styles')->where('style_id', $order->style_id)->value('style_no');
        $month = ScheduleRow::monthOf($order);

        return ($style ?? $order->po_number).($month === null ? '' : ' ('.strtoupper(\Carbon\Carbon::parse($month)->format('F Y')).')');
    }

    /**
     * What is waiting, for some orders or for all of them.
     *
     * @param  int[]|null  $poIds
     */
    public static function waiting(?array $poIds = null): Collection
    {
        return DB::table('schedule_change_requests as r')
            ->join('purchase_orders as po', 'po.po_id', '=', 'r.po_id')
            ->leftJoin('users as u', 'u.user_id', '=', 'r.requested_by')
            ->whereNull('po.deleted_at')
            ->where('r.status', 'pending')
            ->when($poIds !== null, fn ($q) => $q->whereIn('r.po_id', $poIds))
            ->orderBy('r.requested_at')
            ->orderBy('r.request_id')
            ->get(['r.request_id', 'r.po_id', 'r.kind', 'r.column_key', 'r.old_value', 'r.new_value',
                'r.requested_at', 'u.full_name as requested_by']);
    }

    /** One waiting change as a person reads it. */
    public static function present(object $request): array
    {
        return [
            'request_id' => (int) $request->request_id,
            'po_id' => (int) $request->po_id,
            'kind' => $request->kind,
            'column' => $request->column_key,
            'head' => match (true) {
                $request->kind === 'remove_row' => 'Delete order',
                $request->column_key === null => 'New order',
                default => self::headOf($request->column_key),
            },
            'old_value' => $request->old_value,
            'new_value' => $request->new_value,
            'requested_by' => $request->requested_by,
            'requested_at' => $request->requested_at === null
                ? null
                : \Carbon\Carbon::parse($request->requested_at)->toIso8601String(),
        ];
    }
}
