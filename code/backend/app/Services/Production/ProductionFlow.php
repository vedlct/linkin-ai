<?php

namespace App\Services\Production;

/**
 * The factory's master production flowchart, box for box.
 *
 * Sweater Manufacturing Process Flowchart, IE-PF-SWT-001 Rev 01 — from buyer
 * P.O. to the truck for Chattogram. Every box on the chart is a step here, in
 * the chart's order and with the chart's words, so the floor reads the screen
 * the way it reads the wall.
 *
 * KINDS OF BOX
 *
 *   external  done in another module (merchandising, yarn, store). Shown with
 *             what that module knows; nothing is recorded here.
 *   setup     once per order: the knitting program, the PP meeting, the
 *             accessories requisition. Ticked off, with a date.
 *   receive   a distribution counts goods in from the section before.
 *   op        a production activity; pieces done.
 *   check     an inspection and its decision diamond. YES lets pieces through;
 *             NO sends them for repair and back for re-inspection; "not
 *             repairable" takes them out of the flow for good.
 *   handover  pieces sent on to the next section.
 *   report    the section's daily report; read, not written.
 *   route     the "Attachment required?" diamond: decided per order.
 *   gate      a milestone (bulk knitting starts, final shipment dispatch).
 *
 * A box can only take what the box before it let through. That one rule is
 * what makes "rejected goods never move to the next section" true rather than
 * hoped for.
 */
final class ProductionFlow
{
    public const QTY_KINDS = ['receive', 'op', 'handover', 'end'];

    /**
     * The route switches: boxes the chart marks "if applicable", "if
     * required", "when required" or "style-dependent".
     */
    public const ROUTE_FLAGS = [
        'attachment_required' => 'Attachment required (Phase 05B)',
        'yarn_winding' => 'Yarn winding / preparation',
        'inline_sewing_qc' => 'In-process sewing QC',
        'poly_sticker' => 'Poly / barcode sticker',
        'blister_packing' => 'Blister packing',
        'fg_warehouse' => 'Transfer to FG Warehouse',
    ];

    /**
     * What the Daily Production Report reads from each section: the box whose
     * count is that section's output for the day.
     */
    public const REPORT_MEASURES = [
        'knit_rcvd' => ['label' => 'Knitting Received', 'step' => 'link.receive', 'outcome' => 'done'],
        'linking' => ['label' => 'Linking', 'step' => 'link.accepted', 'outcome' => 'done'],
        'trimming' => ['label' => 'Trimming', 'step' => 'trim.qi', 'outcome' => 'pass'],
        'mending' => ['label' => 'Mending', 'step' => 'trim.mend_qi', 'outcome' => 'pass'],
        'wash' => ['label' => 'Wash Delivery', 'step' => 'wash.accepted', 'outcome' => 'done'],
        'attachment' => ['label' => 'Attachment', 'step' => 'att.accepted', 'outcome' => 'done'],
        'sewing' => ['label' => 'Sewing', 'step' => 'sew.accepted', 'outcome' => 'done'],
        'ironing' => ['label' => 'Ironing', 'step' => 'pqc.accepted', 'outcome' => 'done'],
        'packing' => ['label' => 'Packing', 'step' => 'fin.carton_marking', 'outcome' => 'done'],
        'shipped' => ['label' => 'Shipped', 'step' => 'ship.dispatch', 'outcome' => 'done'],
    ];

    /**
     * The boxes at the top of the daily production report that the floor
     * counts for the day as a whole and types onto the report.
     */
    public const REPORT_EXTRAS = [
        'link_fatlock', 'link_zipper', 'link_hidding', 'link_ov', 'link_gpq',
        'trim_fatlock', 'trim_zipper', 'trim_hidding', 'trim_ov', 'trim_gpq',
        'mend_fatlock', 'mend_zipper', 'mend_hidding', 'mend_ov', 'mend_gpq',
        'side_joint', 'out_rec_trim', 'out_rec_mend',
    ];

    /**
     * The sheet's two gauge groups: 8GG and the coarser gauges first, then
     * 12GG and finer (the sheet totals 14GG under 12GG).
     */
    public static function reportGroup(?string $gaugeCode): string
    {
        if ($gaugeCode !== null && preg_match('/(\d+(?:\.\d+)?)/', $gaugeCode, $m) && (float) $m[1] < 12) {
            return '8GG';
        }

        return '12GG';
    }

    /**
     * The old floor records — production_progress — kept in step for the
     * reports that read them (the BWSL / DISL summary, the production
     * dashboard). Each floor's figure is the quality decision that ends it.
     */
    public const PROGRESS_SYNC = [
        'Knitting' => 'knit.qc',
        'Linking' => 'link.qc',
        'Finishing' => 'pqc.pqc',
        'Packing' => 'fin.carton_marking',
    ];

    /** @return array<int, array<string, mixed>> */
    public static function sections(): array
    {
        return [
            [
                'code' => 'planning',
                'phase' => '01',
                'name' => 'Order, materials & planning',
                'short' => 'Planning & Size Set',
                'steps' => [
                    ['code' => 'plan.po', 'kind' => 'external', 'label' => 'Buyer P.O. Sheet Received', 'source' => 'po'],
                    ['code' => 'plan.review', 'kind' => 'external', 'label' => 'Review specs, tech pack, qty, colours, sizes & delivery', 'source' => 'review'],
                    ['code' => 'plan.tna', 'kind' => 'external', 'label' => 'Pre-planning: TNA, capacity & yarn booking ✱', 'source' => 'tna'],
                    ['code' => 'plan.yarn_dyeing', 'kind' => 'external', 'label' => 'Issue Yarn Dyeing Order (if applicable)', 'source' => 'yarn_dyeing'],
                    ['code' => 'plan.yarn_inhouse', 'kind' => 'external', 'label' => 'Yarn In-House Received', 'source' => 'yarn_inhouse'],
                    ['code' => 'plan.yarn_qc', 'kind' => 'external', 'label' => 'Yarn QC Inspection: count, shade, lot, strength', 'decision' => 'Yarn QC passed?', 'source' => 'yarn_qc'],
                    ['code' => 'plan.yarn_store', 'kind' => 'external', 'label' => 'Yarn released to Yarn Store', 'source' => 'yarn_store'],
                    ['code' => 'plan.acc_inhouse', 'kind' => 'external', 'label' => 'Accessories In-House Received', 'source' => 'acc_inhouse', 'branch' => 'accessories'],
                    ['code' => 'plan.acc_qc', 'kind' => 'external', 'label' => 'Accessories QC Inspection', 'decision' => 'Accessories QC passed?', 'source' => 'acc_qc', 'branch' => 'accessories'],
                    ['code' => 'plan.acc_store', 'kind' => 'external', 'label' => 'Released to Accessories Store', 'source' => 'acc_store', 'branch' => 'accessories'],
                    ['code' => 'plan.acc_issue', 'kind' => 'external', 'label' => 'Issued to Sewing on requisition (Ph. 06)', 'source' => 'acc_issue', 'branch' => 'accessories'],
                    ['code' => 'plan.prep', 'kind' => 'setup', 'label' => 'Production Planning Preparation'],
                    ['code' => 'plan.yarn_issue', 'kind' => 'external', 'label' => 'Yarn issued per plan → Yarn Distribution receives', 'source' => 'yarn_issue'],
                    ['code' => 'plan.winding', 'kind' => 'setup', 'label' => 'Yarn winding / preparation (if applicable)', 'flag' => 'yarn_winding'],
                    ['code' => 'plan.size_set', 'kind' => 'op', 'label' => 'Size Set / Sample Production'],
                    ['code' => 'plan.size_set_qc', 'kind' => 'check', 'label' => 'Size Set Quality & Measurement Inspection', 'decision' => 'Size set approved?', 'repair' => 'Correct / remake → resubmit'],
                    ['code' => 'plan.pp_meeting', 'kind' => 'setup', 'label' => 'Bulk Production Approval (PP meeting ✱)', 'needs' => 'plan.size_set_qc'],
                    ['code' => 'plan.bulk_start', 'kind' => 'gate', 'label' => 'Bulk Knitting Starts'],
                ],
            ],
            [
                'code' => 'knitting',
                'phase' => '02',
                'name' => 'Knitting',
                'short' => 'Knitting',
                'steps' => [
                    ['code' => 'knit.program', 'kind' => 'setup', 'label' => 'Programmer creates knitting program (Shima / Fengfang software)'],
                    ['code' => 'knit.program_load', 'kind' => 'setup', 'label' => 'Program loaded to machine via pendrive'],
                    ['code' => 'knit.yarn_operators', 'kind' => 'setup', 'label' => 'Yarn issued to knitting operators'],
                    ['code' => 'knit.production', 'kind' => 'op', 'label' => 'Knitting production on machine', 'note' => 'Panels: back, front, 2 sleeves, neck, piping, pocket, placket, others'],
                    ['code' => 'knit.to_qi', 'kind' => 'op', 'label' => 'Delivered to Knitting Inspection'],
                    ['code' => 'knit.qc', 'kind' => 'check', 'label' => 'Knitting Quality Inspection', 'decision' => 'Goods accepted?', 'repair' => 'Repair & rectify → re-inspect', 'reject' => 'Not repairable: reject, re-knit'],
                    ['code' => 'knit.accepted', 'kind' => 'op', 'label' => 'Knitting Distribution receives accepted goods', 'accept' => true],
                    ['code' => 'knit.report', 'kind' => 'report', 'label' => 'Daily Knitting Report'],
                    ['code' => 'knit.handover', 'kind' => 'handover', 'label' => 'Handover to Linking'],
                ],
            ],
            [
                'code' => 'linking',
                'phase' => '03',
                'name' => 'Linking',
                'short' => 'Linking',
                'steps' => [
                    ['code' => 'link.receive', 'kind' => 'receive', 'label' => 'Linking Distribution receives panels'],
                    ['code' => 'link.issue', 'kind' => 'op', 'label' => 'Issued to linking operators'],
                    ['code' => 'link.operation', 'kind' => 'op', 'label' => 'Linking operation'],
                    ['code' => 'link.to_qi', 'kind' => 'op', 'label' => 'Delivered to Linking QI'],
                    ['code' => 'link.qc', 'kind' => 'check', 'label' => 'Linking Quality Inspection', 'decision' => 'Goods accepted?', 'repair' => 'Repair / re-linking → re-inspect', 'reject' => 'Not repairable: hold, replace panel'],
                    ['code' => 'link.accepted', 'kind' => 'op', 'label' => 'Linking Distribution receives accepted goods', 'accept' => true],
                    ['code' => 'link.report', 'kind' => 'report', 'label' => 'Daily Linking Report'],
                    ['code' => 'link.handover', 'kind' => 'handover', 'label' => 'Transfer to Trimming'],
                ],
            ],
            [
                'code' => 'trimming',
                'phase' => '04',
                'name' => 'Trimming, bartack & mending',
                'short' => 'Trimming & Mending',
                'steps' => [
                    ['code' => 'trim.receive', 'kind' => 'receive', 'label' => 'Trimming Distribution receives goods'],
                    ['code' => 'trim.issue', 'kind' => 'op', 'label' => 'Issued for trimming'],
                    ['code' => 'trim.operation', 'kind' => 'op', 'label' => 'Trimming operation'],
                    ['code' => 'trim.qi', 'kind' => 'check', 'label' => 'Trimming QI check', 'decision' => 'Goods accepted?', 'repair' => 'Re-trim → re-inspect'],
                    ['code' => 'trim.bartack', 'kind' => 'op', 'label' => 'Transfer → Bartack operation'],
                    ['code' => 'trim.light1', 'kind' => 'op', 'label' => 'Initial Light Check', 'inspect' => true],
                    ['code' => 'trim.mending', 'kind' => 'op', 'label' => 'Transfer → Mending operation'],
                    ['code' => 'trim.mend_qi', 'kind' => 'check', 'label' => 'Mending QI check', 'decision' => 'Goods accepted?', 'repair' => 'Re-mend → re-inspect', 'reject' => 'Not repairable: hold, escalate'],
                    ['code' => 'trim.light2', 'kind' => 'check', 'label' => 'Second (repeated) Light Check', 'decision' => 'Light check passed?', 'repair' => 'Back to Mending → re-check'],
                    ['code' => 'trim.accepted', 'kind' => 'op', 'label' => 'T&M Distribution receives accepted goods', 'accept' => true],
                    ['code' => 'trim.report', 'kind' => 'report', 'label' => 'Daily Trim / Mend Report'],
                    ['code' => 'trim.handover', 'kind' => 'handover', 'label' => 'Transfer to Washing'],
                ],
            ],
            [
                'code' => 'washing',
                'phase' => '05',
                'name' => 'Washing',
                'short' => 'Washing',
                'steps' => [
                    ['code' => 'wash.receive', 'kind' => 'receive', 'label' => 'Washing Distribution receives goods'],
                    ['code' => 'wash.issue', 'kind' => 'op', 'label' => 'Issued for washing (approved recipe)'],
                    ['code' => 'wash.process', 'kind' => 'op', 'label' => 'Washing / softening process'],
                    ['code' => 'wash.hydro', 'kind' => 'op', 'label' => 'Hydro extraction'],
                    ['code' => 'wash.dryer', 'kind' => 'op', 'label' => 'Dryer process'],
                    ['code' => 'wash.qc', 'kind' => 'check', 'label' => 'Wash / Dry QC: look, size, shrinkage, colour', 'decision' => 'Goods accepted?', 'repair' => 'Approved action → reprocess', 'reject' => 'Not permitted: hold, escalate'],
                    ['code' => 'wash.accepted', 'kind' => 'op', 'label' => 'Washing Distribution: accepted goods', 'accept' => true],
                    ['code' => 'wash.report', 'kind' => 'report', 'label' => 'Daily Washing Report ✱'],
                    ['code' => 'wash.route', 'kind' => 'route', 'label' => 'Attachment required?', 'flag' => 'attachment_required', 'yes' => 'Attachment (Ph. 05B)', 'no' => 'Direct to Sewing (Ph. 06)'],
                ],
            ],
            [
                'code' => 'attachment',
                'phase' => '05B',
                'name' => 'Attachment (style-dependent)',
                'short' => 'Attachment',
                'flag' => 'attachment_required',
                'steps' => [
                    ['code' => 'att.receive', 'kind' => 'receive', 'label' => 'Attachment section receives goods'],
                    ['code' => 'att.operation', 'kind' => 'op', 'label' => 'Attachment: half moon, zipper, embroidery, etc.'],
                    ['code' => 'att.qc', 'kind' => 'check', 'label' => 'Attachment QC check', 'decision' => 'Goods accepted?', 'repair' => 'Attachment repair → re-inspect', 'reject' => 'Not repairable: hold, escalate'],
                    ['code' => 'att.accepted', 'kind' => 'op', 'label' => 'Attachment Distribution: accepted goods', 'accept' => true],
                    ['code' => 'att.report', 'kind' => 'report', 'label' => 'Daily Attachment Report ✱'],
                    ['code' => 'att.handover', 'kind' => 'handover', 'label' => 'Transfer to Sewing'],
                ],
            ],
            [
                'code' => 'sewing',
                'phase' => '06',
                'name' => 'Sewing',
                'short' => 'Sewing',
                'steps' => [
                    ['code' => 'sew.receive', 'kind' => 'receive', 'label' => 'Sewing Distribution receives goods (Washing / Attachment)'],
                    ['code' => 'sew.acc_requisition', 'kind' => 'setup', 'label' => 'Accessories requisition'],
                    ['code' => 'sew.acc_issue', 'kind' => 'setup', 'label' => 'Store verifies & issues'],
                    ['code' => 'sew.operation', 'kind' => 'op', 'label' => 'Sewing operations per style / buyer'],
                    ['code' => 'sew.inline_qc', 'kind' => 'op', 'label' => 'In-process sewing QC (if applicable)', 'flag' => 'inline_sewing_qc', 'inspect' => true],
                    ['code' => 'sew.completed', 'kind' => 'op', 'label' => 'Sewing operations completed'],
                    ['code' => 'sew.qc', 'kind' => 'check', 'label' => 'Sewing Quality Check', 'decision' => 'Goods accepted?', 'repair' => 'Sewing repair → re-inspect', 'reject' => 'Not repairable: hold, escalate'],
                    ['code' => 'sew.accepted', 'kind' => 'op', 'label' => 'Sewing Distribution receives accepted goods', 'accept' => true],
                    ['code' => 'sew.report', 'kind' => 'report', 'label' => 'Daily Sewing Report'],
                    ['code' => 'sew.handover', 'kind' => 'handover', 'label' => 'To Light Check / PQC'],
                ],
            ],
            [
                'code' => 'pqc',
                'phase' => '07',
                'name' => 'PQC, pressing & measurement',
                'short' => 'PQC & Pressing',
                'steps' => [
                    ['code' => 'pqc.receive', 'kind' => 'receive', 'label' => 'Goods received from Sewing'],
                    ['code' => 'pqc.light', 'kind' => 'op', 'label' => 'Light Check', 'inspect' => true],
                    ['code' => 'pqc.pqc', 'kind' => 'check', 'label' => 'Primary Quality Check (PQC)', 'decision' => 'PQC passed?', 'repair' => 'To responsible repair section', 'reject' => 'Not repairable: reject / hold'],
                    ['code' => 'pqc.pressing', 'kind' => 'op', 'label' => 'Pressing / Ironing'],
                    ['code' => 'pqc.measure', 'kind' => 'check', 'label' => 'Measurement QI vs spec & tolerance', 'decision' => 'Measurements OK?', 'repair' => 'Re-press / re-steam to spec', 'reject' => 'Out of tolerance: QA decision'],
                    ['code' => 'pqc.accepted', 'kind' => 'op', 'label' => 'Accepted for final finishing', 'accept' => true],
                    ['code' => 'pqc.report', 'kind' => 'report', 'label' => 'Daily Ironing Report'],
                    ['code' => 'pqc.handover', 'kind' => 'handover', 'label' => 'To Final Finishing / Refinal'],
                ],
            ],
            [
                'code' => 'finishing',
                'phase' => '08A',
                'name' => 'Finishing & packing',
                'short' => 'Finishing & Packing',
                'steps' => [
                    ['code' => 'fin.receive', 'kind' => 'receive', 'label' => 'Final Finishing / Refinal receives goods'],
                    ['code' => 'fin.getup', 'kind' => 'op', 'label' => 'Get-up / final appearance'],
                    ['code' => 'fin.hangtag', 'kind' => 'op', 'label' => 'Hang tag attachment'],
                    ['code' => 'fin.metal', 'kind' => 'check', 'label' => 'Metal detection — 100%', 'decision' => 'Metal test passed?', 'repair' => 'Segregate, find source, re-test'],
                    ['code' => 'fin.folding', 'kind' => 'op', 'label' => 'Folding per buyer spec'],
                    ['code' => 'fin.polybag', 'kind' => 'op', 'label' => 'Polybag packing'],
                    ['code' => 'fin.sticker', 'kind' => 'op', 'label' => 'Poly / barcode sticker (if required)', 'flag' => 'poly_sticker'],
                    ['code' => 'fin.assortment', 'kind' => 'op', 'label' => 'Assortment: size, colour, style'],
                    ['code' => 'fin.blister', 'kind' => 'op', 'label' => 'Blister packing (if required)', 'flag' => 'blister_packing'],
                    ['code' => 'fin.carton_prep', 'kind' => 'op', 'label' => 'Carton preparation'],
                    ['code' => 'fin.carton_fill', 'kind' => 'op', 'label' => 'Carton filling per packing list'],
                    ['code' => 'fin.verify', 'kind' => 'op', 'label' => 'Qty, size, colour & assortment verification', 'inspect' => true],
                    ['code' => 'fin.carton_close', 'kind' => 'op', 'label' => 'Carton closing & sealing'],
                    ['code' => 'fin.carton_marking', 'kind' => 'op', 'label' => 'Carton marking & ID'],
                ],
            ],
            [
                'code' => 'shipment',
                'phase' => '08B',
                'name' => 'Final inspection & shipment',
                'short' => 'Final Inspection & Shipment',
                'steps' => [
                    ['code' => 'ship.final_insp', 'kind' => 'check', 'label' => 'Pre-final / Final Inspection (AQL per buyer)', 'decision' => 'Final insp. passed?', 'repair' => 'Hold → corrective action, repack', 'reject' => 'Repeat fail: escalate to buyer'],
                    ['code' => 'ship.release', 'kind' => 'op', 'label' => 'Shipment release'],
                    ['code' => 'ship.fg', 'kind' => 'op', 'label' => 'Transfer to FG Warehouse (when required)', 'flag' => 'fg_warehouse'],
                    ['code' => 'ship.documents', 'kind' => 'op', 'label' => 'Shipment & dispatch documents'],
                    ['code' => 'ship.load', 'kind' => 'op', 'label' => 'Load approved cartons on covered truck'],
                    ['code' => 'ship.truck', 'kind' => 'op', 'label' => 'Truck to Chattogram ICD / CFS, port or forwarder'],
                    ['code' => 'ship.dispatch', 'kind' => 'end', 'label' => 'END · Final Shipment Dispatch'],
                ],
            ],
        ];
    }

    /** @return array<string, mixed>|null */
    public static function section(string $code): ?array
    {
        foreach (self::sections() as $section) {
            if ($section['code'] === $code) {
                return $section;
            }
        }

        return null;
    }

    /**
     * A box, with the section it sits in.
     *
     * @return array{0: array<string, mixed>, 1: array<string, mixed>}|null
     */
    public static function step(string $code): ?array
    {
        foreach (self::sections() as $section) {
            foreach ($section['steps'] as $step) {
                if ($step['code'] === $code) {
                    return [$section, $step];
                }
            }
        }

        return null;
    }

    public static function isQty(array $step): bool
    {
        return in_array($step['kind'], self::QTY_KINDS, true);
    }

    /** Whether the box is on this order's route. */
    public static function onRoute(array $sectionOrStep, array $route): bool
    {
        $flag = $sectionOrStep['flag'] ?? null;

        // The route diamond itself is always on the chart; its flag decides
        // where it points, not whether it is there.
        if ($flag === null || ($sectionOrStep['kind'] ?? null) === 'route') {
            return true;
        }

        return (bool) ($route[$flag] ?? false);
    }
}
