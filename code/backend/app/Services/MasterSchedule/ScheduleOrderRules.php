<?php

namespace App\Services\MasterSchedule;

use App\Models\PurchaseOrder;
use Illuminate\Support\Facades\DB;

/**
 * What one column of the master schedule means for the rest of the order.
 *
 * A planner who types IN-HOUSE into the yarn column has said the yarn has
 * arrived; CLOSE in PROD STATUS says the order is finished; a proposed
 * inspection date is, for want of anything better on the sheet, when the order
 * ships. The import has always read the workbook that way. These rules are the
 * same reading applied to a single change — whoever makes it, on the sheet or
 * on the order form — so the order says the same thing whichever screen it was
 * changed on.
 *
 * Every rule here is "keep in step", never "overrule": a delivery date somebody
 * set by hand is not replaced by the inspection date, and a status the
 * workflow has moved on is never moved back.
 */
final class ScheduleOrderRules
{
    /**
     * Bring the rest of the order into step with what changed on it.
     *
     * @param  array<string, mixed>  $before  the order's attributes before the change
     */
    public static function apply(PurchaseOrder $order, array $before): void
    {
        $changed = fn (string $field) => array_key_exists($field, $order->getAttributes())
            && (string) ($before[$field] ?? '') !== (string) ($order->getAttributes()[$field] ?? '');

        // The quantity on the schedule is the confirmed quantity.
        if ($changed('order_qty')) {
            $old = $before['confirmed_qty'] ?? null;

            if ($old === null || (float) $old === (float) ($before['order_qty'] ?? 0)) {
                $order->confirmed_qty = $order->order_qty;
            }
        }

        // The proposed inspection is the nearest thing the sheet has to a ship
        // date — unless somebody has already set the delivery date themselves.
        if ($changed('inspection_date')) {
            $delivery = self::day($before['delivery_date'] ?? null);
            $inspection = self::day($order->inspection_date);
            $month = self::day($order->schedule_month ?? $order->order_date);

            if (($delivery === null || $delivery === self::day($before['inspection_date'] ?? null))
                && ($inspection === null || $month === null || $inspection >= $month)) {
                $order->delivery_date = $inspection;
            }
        }

        // Where the yarn stands, read off the two yarn columns.
        if ($changed('yarn_local_status') || $changed('yarn_import_status')) {
            $yarn = self::yarn($order->yarn_local_status, $order->yarn_import_status, self::day($order->schedule_month ?? $order->order_date) ?? date('Y-m-01'));
            $order->yarn_in_house = $yarn['in_house'];

            if ($yarn['eta'] !== null) {
                $order->yarn_eta = $yarn['eta'];
            }
        }

        // The words on STYLE DETAILS and the item name on the order are one field.
        if ($changed('schedule_style_details')) {
            $order->item_name_code = $order->schedule_style_details === null ? null : mb_substr($order->schedule_style_details, 0, 100);
        } elseif ($changed('item_name_code')) {
            $order->schedule_style_details = $order->item_name_code;
        }

        // The factory follows the company.
        if ($changed('company_id')) {
            $unit = DB::table('production_units as u')
                ->join('companies as c', 'c.company_id', '=', 'u.company_id')
                ->where('u.company_id', $order->company_id)
                ->whereColumn('u.unit_code', 'c.company_code')
                ->value('u.unit_id');

            if ($unit !== null) {
                $order->production_unit_id = $unit;
            }
        }

        // A buyer chosen on the order form is the buyer: the sheet's own
        // wording for the old one no longer describes it.
        if ($changed('buyer_id') && ! $changed('schedule_buyer_label')) {
            $order->schedule_buyer_label = null;
        }

        if ($changed('is_cancelled') && $order->is_cancelled) {
            $order->cancel_reason ??= 'Marked red (cancelled) on the master schedule';
        }
    }

    /**
     * Read BYR NAME the way the sheet writes it: ONLY- UZZAL is the brand,
     * then the merchandiser.
     *
     * The wording is kept as written. The brand, when it is one we know,
     * settles the buyer too; failing that the text may name a buyer outright.
     * Anything else is left as the words alone — a row can say what the
     * planner wrote without the system pretending to know who they meant.
     */
    public static function readBuyerLabel(PurchaseOrder $order, ?string $text): void
    {
        $text = $text === null ? null : (trim($text) ?: null);
        $order->schedule_buyer_label = $text;

        if ($text === null) {
            return;
        }

        $house = $text;
        $who = null;

        if (str_contains($text, '- ')) {
            $cut = strrpos($text, '- ');
            $house = trim(substr($text, 0, $cut));
            $who = trim(substr($text, $cut + 2)) ?: null;
        }

        $order->merchandiser_name = $who === null ? null : mb_substr($who, 0, 80);

        $brand = DB::table('buyer_brands')->whereRaw('UPPER(brand_name) = ?', [strtoupper($house)])->first();

        if ($brand !== null) {
            $order->brand_id = $brand->brand_id;
            $order->buyer_id = $brand->buyer_id;

            return;
        }

        $buyer = DB::table('buyers')->whereRaw('UPPER(buyer_name) = ?', [strtoupper($house)])->first();

        if ($buyer !== null) {
            $order->buyer_id = $buyer->buyer_id;
            $order->brand_id = null;
        }
    }

    /**
     * A brand named on the order form: one of the buyer's own, or none.
     *
     * Returns false when the name is not a brand the buyer has, so the caller
     * can say so rather than keep a brand that does not exist.
     */
    public static function nameBrand(PurchaseOrder $order, ?string $name): bool
    {
        $name = $name === null ? null : (trim($name) ?: null);

        if ($name === null) {
            $order->brand_id = null;

            return true;
        }

        $brand = DB::table('buyer_brands')
            ->where('buyer_id', $order->buyer_id)
            ->whereRaw('UPPER(brand_name) = ?', [strtoupper($name)])
            ->value('brand_id');

        if ($brand === null) {
            return false;
        }

        $order->brand_id = $brand;

        return true;
    }

    /**
     * Which of the two factories the order is for: empty or BWSL for Best Wool,
     * DSIL for Dynamic — the sheet writes DSIL where the company is DISL.
     *
     * Returns false when the text names neither.
     */
    public static function moveToFactory(PurchaseOrder $order, ?string $text): bool
    {
        $wanted = strtoupper(trim((string) $text));
        $wanted = match ($wanted) {
            '' => 'BWSL',
            'DSIL' => 'DISL',
            default => $wanted,
        };

        $company = DB::table('companies')->whereRaw('UPPER(company_code) = ?', [$wanted])->value('company_id');

        if ($company === null) {
            return false;
        }

        $order->company_id = $company;
        self::shareStyleIfBothFactoriesOrderIt($order);

        return true;
    }

    /**
     * A style ordered by both factories belongs to neither.
     *
     * Company scoping is a boundary: a style assigned to Best Wool is invisible
     * to Dynamic, and an order of Dynamic's pointing at one would show a blank
     * where its style should be. Where both factories order the same style the
     * answer is not to duplicate it but to stop it belonging to either, which
     * is what a null company means on these records.
     */
    public static function shareStyleIfBothFactoriesOrderIt(PurchaseOrder $order): void
    {
        if ($order->style_id === null) {
            return;
        }

        $companies = DB::table('purchase_orders')
            ->where('style_id', $order->style_id)
            ->whereNull('deleted_at')
            ->when($order->po_id !== null, fn ($q) => $q->where('po_id', '!=', $order->po_id))
            ->distinct()
            ->pluck('company_id')
            ->push($order->company_id)
            ->filter()
            ->unique();

        DB::table('styles')->where('style_id', $order->style_id)->update([
            'company_id' => $companies->count() > 1 ? null : $companies->first(),
            'updated_at' => now(),
        ]);
    }

    /**
     * Move the order forward to what PROD STATUS says, never back.
     *
     * Run after the order is saved: the status has its own history, written by
     * the database when it changes.
     */
    public static function followProductionStatus(PurchaseOrder $order): void
    {
        if ($order->is_cancelled || $order->production_status_note === null) {
            return;
        }

        $wanted = self::statusCode($order->production_status_note);
        $statuses = DB::table('po_statuses')->get(['status_id', 'status_code', 'sequence_order'])->keyBy('status_code');
        $target = $statuses[$wanted] ?? null;
        $current = $statuses->firstWhere('status_id', $order->status_id);

        if ($target === null || ($current !== null && $target->sequence_order <= $current->sequence_order)) {
            return;
        }

        DB::table('purchase_orders')->where('po_id', $order->po_id)->update(['status_id' => $target->status_id]);
    }

    /** What PROD STATUS on the sheet means for where the order is. */
    public static function statusCode(string $status): string
    {
        $status = strtoupper(trim($status));

        return match (true) {
            // The sheet's own words (CLOSE, RUNNING BW) and the field sheet's
            // (PRODUCTION CLOSE, PRODUCTION ONGOING, PRODUCTION START).
            (bool) preg_match('/^(PRODUCTION\s+)?CLOSE/', $status) => 'COMPLETED',
            (bool) preg_match('/^(RUNNING|PRODUCTION\s+(ONGOING|START))/', $status) => 'KNITTING_IN_PROGRESS',
            (bool) preg_match('/NOT\s*(RCV|RECEIVED|RCVD)/', $status) => 'DRAFT',
            default => 'CREATED',
        };
    }

    /**
     * Where the yarn stands, from the local and imported yarn columns.
     *
     * In the building when every column that says anything says IN-HOUSE. An
     * order with an ETA — "ORDERED ETA 15TH SEP", or a date — waits for the
     * later of them.
     *
     * @return array{in_house: int, eta: ?string}
     */
    public static function yarn(?string $local, ?string $import, string $month): array
    {
        $cells = [$local, $import];
        $inHouse = fn (?string $c) => $c !== null
            && preg_match('/IN[\s-]*HOUSE/i', $c)
            && ! preg_match('/\b(NOT|PARTIAL|BALANCE|PENDING)\b/i', $c);
        $blank = fn (?string $c) => $c === null || trim($c) === '' || preg_match('/^(N\/?A|NO|NONE|NIL|-+)$/i', trim($c));

        $arrived = ($inHouse($local) || $inHouse($import))
            && ($inHouse($local) || $blank($local))
            && ($inHouse($import) || $blank($import));

        $eta = null;

        foreach ($cells as $cell) {
            if ($inHouse($cell) || $blank($cell)) {
                continue;
            }

            $date = preg_match('/^\d{4}-\d{2}-\d{2}/', (string) $cell) ? substr((string) $cell, 0, 10) : self::looseDate((string) $cell, $month);

            if ($date !== null && ($eta === null || $date > $eta)) {
                $eta = $date;
            }
        }

        return ['in_house' => $arrived ? 1 : 0, 'eta' => $eta];
    }

    /** "ORDERED ETA 15TH SEP" on the August sheet => 2026-09-15. */
    public static function looseDate(string $text, string $month): ?string
    {
        if (! preg_match('/(\d{1,2})\s*(?:ST|ND|RD|TH)?[\s.\-]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*(?:[\s\'’\-]*(\d{2,4}))?/i', $text, $m)) {
            return null;
        }

        $day = (int) $m[1];
        $monthNo = array_search(strtoupper($m[2]), ['', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], true);
        $sheetYear = (int) substr($month, 0, 4);
        $sheetMonth = (int) substr($month, 5, 2);

        if (! empty($m[3])) {
            $year = (int) $m[3] < 100 ? 2000 + (int) $m[3] : (int) $m[3];
        } else {
            // No year written: the one that puts the date nearest the sheet's month.
            $year = $sheetYear + ($monthNo - $sheetMonth > 6 ? -1 : ($sheetMonth - $monthNo > 6 ? 1 : 0));
        }

        return checkdate((int) $monthNo, $day, $year) ? sprintf('%04d-%02d-%02d', $year, $monthNo, $day) : null;
    }

    /**
     * An order number for an order started on the sheet: its style, as the
     * import numbers them, made unique within the company.
     */
    public static function orderNumber(int $companyId, string $style, string $month, ?int $exceptPoId = null): string
    {
        $monthCode = strtoupper(date('My', strtotime($month)));
        $base = mb_substr(trim(preg_replace('/\s+/', ' ', $style) ?? ''), 0, 40);
        $taken = fn (string $number) => DB::table('purchase_orders')
            ->where('company_id', $companyId)
            ->where('po_number', $number)
            ->when($exceptPoId !== null, fn ($q) => $q->where('po_id', '!=', $exceptPoId))
            ->exists();

        $candidate = $base;

        for ($i = 1; $taken($candidate); $i++) {
            $suffix = $i === 1 ? " {$monthCode}" : " {$monthCode}-{$i}";
            $candidate = rtrim(mb_substr($base, 0, 40 - mb_strlen($suffix))).$suffix;
        }

        return $candidate;
    }

    private static function day(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }

        if ($value instanceof \DateTimeInterface) {
            return $value->format('Y-m-d');
        }

        return preg_match('/^\d{4}-\d{2}-\d{2}/', (string) $value) ? substr((string) $value, 0, 10) : null;
    }
}
