<?php

namespace App\Services\MasterSchedule;

use App\Models\PurchaseOrder;

/**
 * One order as a row of the master schedule.
 *
 * The sheet, the order form and the GM's approvals all need to say what a row
 * reads: the sheet to draw it, the form to tell which of its changes reach the
 * sheet, the approvals to show what a cell says now and what it would say.
 */
class ScheduleRow
{
    /** The twenty-six columns, in the workbook's order and under its own headings. */
    public const COLUMNS = [
        ['key' => 'sl',                 'head' => 'SL',                                      'width' => 46,  'type' => 'row-number'],
        ['key' => 'buyer_name',         'head' => 'BYR NAME',                                'width' => 190, 'type' => 'text'],
        ['key' => 'style_no',           'head' => 'STY/ART/ORD#',                            'width' => 230, 'type' => 'text'],
        ['key' => 'gauge',              'head' => 'GG',                                      'width' => 54,  'type' => 'text'],
        ['key' => 'order_qty',          'head' => 'ORDER QTY',                               'width' => 92,  'type' => 'number'],
        ['key' => 'inspection_date',    'head' => 'PRPSED INSP DT',                          'width' => 108, 'type' => 'date'],
        ['key' => 'yarn_local_status',  'head' => 'TEN.YRN IN-HOUSE DT LOC',                 'width' => 150, 'type' => 'text'],
        ['key' => 'yarn_import_status', 'head' => 'TEN YRN IN-HOUSE DT IMP',                 'width' => 150, 'type' => 'text'],
        ['key' => 'linking_yarn_status', 'head' => 'LINKING YRN STATUS',                     'width' => 130, 'type' => 'text'],
        ['key' => 'trims_eta',          'head' => 'TEN. TRMS(SWING+PCKING) ETA DT',          'width' => 165, 'type' => 'text'],
        ['key' => 'attachment_note',    'head' => 'ATTACHMENT (ZIPPER/BUTTON/BADGE/FABRIC)', 'width' => 180, 'type' => 'text'],
        ['key' => 'elastic_note',       'head' => 'NYL-SPAN/LUREX/NYL/ELASTIC',              'width' => 160, 'type' => 'text'],
        ['key' => 'pp_status',          'head' => 'PROD APPROVAL STATUS',                    'width' => 120, 'type' => 'text'],
        ['key' => 'production_status_note', 'head' => 'PROD STATUS',                         'width' => 120, 'type' => 'text'],
        ['key' => 'projected_local_start', 'head' => 'PROJECTED LOC YRN PROD. STRT APPX',    'width' => 150, 'type' => 'date'],
        ['key' => 'projected_import_start', 'head' => 'PROJECTED IMP YRN PROD. STRT APPX',   'width' => 150, 'type' => 'date'],
        ['key' => 'lead_time_local_days',  'head' => 'LT FOR LOC YRN',                       'width' => 92,  'type' => 'number'],
        ['key' => 'lead_time_import_days', 'head' => 'LT FOR IMP YRN',                       'width' => 92,  'type' => 'number'],
        ['key' => 'yarn_composition',   'head' => 'YARN COMPOSITION',                        'width' => 230, 'type' => 'text'],
        ['key' => 'style_details',      'head' => 'STYLE DETAILS',                           'width' => 230, 'type' => 'text'],
        ['key' => 'remarks',            'head' => 'REMARKS',                                 'width' => 230, 'type' => 'text'],
        ['key' => 'certificate',        'head' => 'CRTFCTE',                                 'width' => 92,  'type' => 'text'],
        ['key' => 'costing_minutes',    'head' => 'SMPL/COSTING MIN',                        'width' => 108, 'type' => 'number'],
        ['key' => 'yarn_local_month',   'head' => 'LOC',                                     'width' => 72,  'type' => 'text'],
        ['key' => 'yarn_import_month',  'head' => 'IMP',                                     'width' => 72,  'type' => 'text'],
        ['key' => 'total_minutes',      'head' => 'TTL MIN- ORD/STYLE',                      'width' => 120, 'type' => 'number'],
        ['key' => 'dsil_order',         'head' => "DSIL ORD'S",                              'width' => 92,  'type' => 'text'],
    ];

    /**
     * Which month sheet a row belongs on.
     *
     * The import wrote it down; everything raised since is placed by the month
     * it was ordered in, which is the same rule the workbook follows. An order
     * the GM turned down for the sheet is on no month at all.
     */
    public const MONTH_OF = "IF(purchase_orders.schedule_hidden = 1, NULL, COALESCE(purchase_orders.schedule_month, DATE_FORMAT(purchase_orders.order_date, '%Y-%m-01')))";

    /**
     * The records a row points at, read across both factories.
     *
     * One workbook covers BWSL and DISL, so an order of one factory's has to be
     * able to show a style of the other's rather than a blank. Buyers and
     * styles are shared records and lift their scope with acrossCompanies();
     * brands and gauges are not scoped at all.
     */
    public static function relations(): array
    {
        return [
            'buyer' => fn ($q) => $q->acrossCompanies()->select('buyer_id', 'buyer_name'),
            'brand' => fn ($q) => $q->select('brand_id', 'brand_name'),
            'style' => fn ($q) => $q->acrossCompanies()->select('style_id', 'style_no', 'style_name', 'quality'),
            'gauge' => fn ($q) => $q->select('gauge_id', 'gauge_code'),
        ];
    }

    /**
     * One order as the sheet writes it.
     *
     * The colour is worked out here rather than stored twice: a cancelled order
     * is red and a pre-booking grey whichever way they were recorded, and a row
     * somebody coloured by hand keeps what they chose.
     */
    public static function of(PurchaseOrder $po, int $serial = 0): array
    {
        return [
            'po_id' => $po->po_id,
            'sl' => $serial,
            'po_number' => $po->po_number,
            'buyer_name' => self::buyerLabel($po),
            'style_no' => $po->style->style_no ?? null,
            'gauge' => self::gaugeOf($po),
            'order_qty' => $po->order_qty === null ? null : (float) $po->order_qty,
            'inspection_date' => self::dateOf($po->inspection_date),
            'yarn_local_status' => $po->yarn_local_status,
            'yarn_import_status' => $po->yarn_import_status,
            'linking_yarn_status' => $po->linking_yarn_status,
            'trims_eta' => $po->trims_eta,
            'attachment_note' => $po->attachment_note,
            'elastic_note' => $po->elastic_note,
            'pp_status' => $po->pp_status,
            'production_status_note' => $po->production_status_note,
            'projected_local_start' => self::dateOf($po->projected_local_start),
            'projected_import_start' => self::dateOf($po->projected_import_start),
            'lead_time_local_days' => $po->lead_time_local_days,
            'lead_time_import_days' => $po->lead_time_import_days,
            // The sheet's own wording where the import kept it, and the
            // structured record where it did not.
            'yarn_composition' => self::sheetText($po, 'schedule_yarn_composition', $po->style->quality ?? null),
            'style_details' => self::sheetText($po, 'schedule_style_details', $po->style->style_name ?? null),
            'remarks' => $po->remarks,
            'certificate' => $po->certificate,
            'costing_minutes' => $po->costing_minutes === null ? null : (float) $po->costing_minutes,
            'yarn_local_month' => $po->yarn_local_month,
            'yarn_import_month' => $po->yarn_import_month,
            // Worked out by the database from the quantity and the minutes a
            // garment takes. The client's sheet writes 0 on most nil-quantity
            // rows and leaves a few blank; the figure is nought either way, so
            // it is shown rather than guessed at.
            'total_minutes' => $po->total_minutes === null ? null : (float) $po->total_minutes,
            'dsil_order' => $po->company_id === 2 ? 'DSIL' : null,
            'highlight' => self::highlightOf($po),
            'highlight_is_manual' => (bool) $po->schedule_highlight_is_manual,
            'awareness' => (bool) $po->schedule_awareness,
            'schedule_note' => $po->schedule_note,
            'source_ref' => $po->source_ref,
        ];
    }

    /**
     * The first column, written the way the sheet writes it.
     *
     * The sheet says ONLY- UZZAL: the brand the order was placed under, then
     * the merchandiser who answers for it, in capitals. It does not say
     * Bestseller, even though Bestseller is the buyer — the planners work brand
     * by brand, and a column that suddenly named the parent house would read as
     * a different order book.
     */
    public static function buyerLabel(PurchaseOrder $po): ?string
    {
        // What the sheet itself said, where the import kept it. Reading it back
        // out of the parsed buyer, brand and merchandiser gives the same order
        // in different words, and on this screen the words are the point.
        if ($po->schedule_buyer_label !== null && $po->schedule_buyer_label !== '') {
            return $po->schedule_buyer_label;
        }

        $house = $po->brand->brand_name ?? $po->buyer->buyer_name ?? null;

        if ($house === null) {
            return null;
        }

        return strtoupper(
            $po->merchandiser_name ? $house.'- '.$po->merchandiser_name : $house
        );
    }

    /**
     * A column the sheet writes in its own words.
     *
     * For a row that came from the workbook, what the sheet said is the answer
     * — including when the sheet said nothing, because a blank cell there is a
     * blank cell here. The structured record is the fallback only for a row
     * the workbook never had, which is every order raised since.
     */
    public static function sheetText(PurchaseOrder $po, string $column, ?string $fallback): ?string
    {
        if ($po->source_ref !== null) {
            return $po->{$column};
        }

        return $po->{$column} ?? $fallback;
    }

    /**
     * The gauge, as the GG column writes it.
     *
     * The system stores 5GG because a gauge is a gauge; the sheet's column is
     * headed GG and holds 5. Same fact, and the column already says which.
     */
    public static function gaugeOf(PurchaseOrder $po): ?string
    {
        $code = $po->gauge->gauge_code ?? null;

        if ($code === null) {
            return null;
        }

        return preg_replace('/\s*GG$/i', '', $code) ?: $code;
    }

    /**
     * A schedule date as the sheet shows it.
     *
     * These columns are not cast on the model — several of them hold words as
     * often as dates on the client's own sheet — so whatever comes back is
     * turned into a plain date here rather than assumed to be one.
     */
    public static function dateOf(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }

        if ($value instanceof \DateTimeInterface) {
            return $value->format('Y-m-d');
        }

        try {
            return \Carbon\Carbon::parse((string) $value)->toDateString();
        } catch (\Throwable) {
            return (string) $value;
        }
    }

    /**
     * What colour this row should be.
     *
     * Red first, because red is not a mark, it is the fact: the sheet prints
     * RED- CANCELLED above its rows and the import reads a red row as a
     * cancelled order. So a cancelled order is red whoever cancelled it and
     * whatever colour the row was before, and an order that is not cancelled is
     * never red. Every other colour is a planner's mark, and is whatever they
     * chose — the record cannot work those out and does not try.
     */
    public static function highlightOf(PurchaseOrder $po): ?string
    {
        if ($po->is_cancelled) {
            return 'cancelled';
        }

        return $po->schedule_highlight === 'cancelled' ? null : $po->schedule_highlight;
    }

    /** The month sheet the order is on, as 2026-09-01; null when it is on none. */
    public static function monthOf(PurchaseOrder $po): ?string
    {
        if ($po->schedule_hidden) {
            return null;
        }

        if ($po->schedule_month !== null && $po->schedule_month !== '') {
            return \Carbon\Carbon::parse((string) $po->schedule_month)->format('Y-m-01');
        }

        return $po->order_date ? \Carbon\Carbon::parse((string) $po->order_date)->format('Y-m-01') : null;
    }
}
