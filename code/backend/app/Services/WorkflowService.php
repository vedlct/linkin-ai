<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\DesignConsumptionRequest;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use App\Support\Notify;
use Illuminate\Support\Facades\DB;

/**
 * Moving an order through its workflow.
 *
 * The rules are not implemented here. Which status may follow which, which role
 * may make the move, and whether a reason is required all live in
 * po_status_transitions and are enforced by sp_advance_po_status. This class
 * calls that procedure and lets its refusals travel back as they are.
 *
 * Writing the checks again in PHP would be worse than redundant: two
 * implementations of one rule drift, and the one in the database is the one
 * every other route into the system also meets.
 *
 * What this adds is the work that goes with a move. An order handed to a
 * department is worth nothing to it unless the department hears, and has what
 * it needs to do its part: Design gets the order's consumption sheet with it,
 * and the department taking the order on, or the merchandiser it comes back
 * to, is told.
 */
class WorkflowService
{
    /**
     * Who takes an order on at each hand-over, and where they find it.
     *
     * [role, title, what is asked of them, link]
     */
    private const HANDED_TO = [
        'SENT_TO_DESIGN' => ['design_user', 'Consumption sheet needed', 'needs its consumption sheet: what one garment takes, and the yarn count.', '/design/request-consumption'],
        'SENT_TO_YARN' => ['yarn_user', 'Order sent to Yarn', 'is with Yarn: its consumption sheet is approved, so the yarn can be checked and bought.', '/yarn/po-list'],
        'SENT_TO_STORE' => ['store_user', 'Order sent to Store', 'is with Store for its accessories.', '/store/po-list'],
        'SENT_TO_KNITTING' => ['knitting_user', 'Order sent to Knitting', 'has its yarn and accessories, and is ready to knit.', '/production/knitting'],
        'SENT_TO_LINKING' => ['linking_user', 'Order sent to Linking', 'is knitted and with Linking.', '/production/linking'],
        'SENT_TO_FINISHING' => ['finishing_user', 'Order sent to Finishing', 'is linked and with Finishing.', '/production/finishing'],
    ];

    /** Where work comes back to the merchandiser who raised the order. [title, message, link, type] */
    private const BACK_TO_MERCHANDISER = [
        'CREATED' => ['Sent back by Design', 'was sent back to you by Design.', '/merchandise', 'warning'],
        'DESIGN_COMPLETED' => ['Consumption sheet ready to approve', 'has its consumption sheet from Design. Approve it and the order goes to Yarn.', '/merchandise/consumption', 'success'],
        'YARN_READY' => ['Yarn ready', 'has its yarn ready.', '/merchandise', 'success'],
        'STORE_READY' => ['Accessories ready', 'has its accessories ready, and can go to Knitting.', '/merchandise', 'success'],
        'READY_TO_SHIP' => ['Ready to ship', 'is finished and ready to ship.', '/merchandise', 'success'],
    ];

    /**
     * Advance an order to a named status.
     *
     * @throws DomainRuleException when the database refuses the move
     */
    public function advance(PurchaseOrder $po, string $toStatusCode, ?string $remarks): PurchaseOrder
    {
        $this->assertTheWorkIsDone($po, $toStatusCode);

        DB::statement('CALL sp_advance_po_status(?, ?, ?, ?)', [
            $po->getKey(),
            $toStatusCode,
            ActingContext::userId(),
            $remarks,
        ]);

        $po->refresh()->load('status.stage');
        $this->handOver($po, $toStatusCode);

        return $po;
    }

    /** The departments an order can be sent to straight from the PO list, in the floor's order. */
    public const SEND_TO = [
        'SENT_TO_DESIGN', 'SENT_TO_YARN', 'SENT_TO_STORE', 'SENT_TO_KNITTING',
        'SENT_TO_LINKING', 'SENT_TO_FINISHING', 'READY_TO_SHIP',
    ];

    /**
     * Send an order straight to a department, from wherever it is.
     *
     * The step-by-step moves (advance) are each department's own; this is the
     * merchandiser's shortcut, asked for so that no button waits on another:
     * an order brought in late, or re-planned, goes where the work is now. It
     * is still a status change — the history trigger records who moved it and
     * from where — and the department it reaches is told, as with any move.
     */
    public function sendTo(PurchaseOrder $po, string $toStatusCode, ?string $remarks): PurchaseOrder
    {
        if (! in_array($toStatusCode, self::SEND_TO, true)) {
            throw new DomainRuleException('An order can be sent to Design, Yarn, Store, Knitting, Linking, Finishing or Shipment.', 'unknown_department');
        }

        $target = DB::table('po_statuses')->where('status_code', $toStatusCode)->value('status_id');
        $current = DB::table('po_statuses')->where('status_id', $po->status_id)->first(['status_code', 'is_terminal']);

        if ($current?->is_terminal) {
            throw new DomainRuleException('This order is completed. It cannot be sent anywhere.', 'order_closed');
        }

        if ($current?->status_code === $toStatusCode) {
            throw new DomainRuleException('The order is there already.', 'already_there');
        }

        DB::transaction(function () use ($po, $target, $remarks) {
            // The same hand-off the procedure gives the history trigger.
            DB::statement('SET @app_user_id = ?, @app_status_remark = ?', [ActingContext::userId(), $remarks ?? 'Sent from the PO list']);
            DB::table('purchase_orders')->where('po_id', $po->getKey())->update([
                'status_id' => $target,
                'updated_by' => ActingContext::userId(),
            ]);
            DB::statement('SET @app_status_remark = NULL');
        });

        $po->refresh()->load('status.stage');
        $this->handOver($po, $toStatusCode);

        return $po;
    }

    /**
     * A step is finished when its work is: Design is done when it has handed
     * over the consumption sheet, and Yarn can start when merchandising has
     * approved it — because that sheet is what yarn is bought against.
     */
    private function assertTheWorkIsDone(PurchaseOrder $po, string $toStatusCode): void
    {
        if (! in_array($toStatusCode, ['DESIGN_COMPLETED', 'SENT_TO_YARN'], true)) {
            return;
        }

        // The order's own sheet, or else its style's.
        $sheet = app(DesignRequestService::class)->sheetFor($po);

        if ($toStatusCode === 'DESIGN_COMPLETED' && ! in_array($sheet?->status, ['Submitted', 'Approved'], true)) {
            throw new DomainRuleException(
                'Fill in the consumption sheet and submit it — submitting it is what completes Design.',
                'sheet_not_submitted'
            );
        }

        // An order brought in from the schedule already past Design has no
        // sheet to approve, and is not held for one.
        if ($toStatusCode === 'SENT_TO_YARN' && $sheet !== null && $sheet->status !== 'Approved') {
            throw new DomainRuleException(
                'Approve the consumption sheet first — Yarn buys against it. Approving it sends the order to Yarn.',
                'sheet_not_approved'
            );
        }
    }

    /** The work that goes with a move: what the next department needs, and telling them. */
    private function handOver(PurchaseOrder $po, string $toStatusCode): void
    {
        // Design gets the order's consumption sheet with it.
        // A style whose sheet was already asked for needs no second one.
        if ($toStatusCode === 'SENT_TO_DESIGN'
            && app(DesignRequestService::class)->sheetFor($po) === null) {
            // Told below, with everyone else this move reaches.
            app(DesignRequestService::class)->raise((int) $po->getKey(), 'Asked for when the order was sent to Design', tell: false);
        }

        $name = $this->orderName($po);

        if (isset(self::HANDED_TO[$toStatusCode])) {
            [$role, $title, $asked, $link] = self::HANDED_TO[$toStatusCode];
            Notify::role($role, $title, $name.' '.$asked, $link, (int) $po->getKey(), 'warning');

            // Knitting is planned before it is knitted.
            if ($toStatusCode === 'SENT_TO_KNITTING') {
                Notify::role('planning_user', $title, $name.' '.$asked, '/capacity/planning', (int) $po->getKey(), 'warning');
            }
        }

        if (isset(self::BACK_TO_MERCHANDISER[$toStatusCode]) && $po->created_by !== null && (int) $po->created_by !== ActingContext::userId()) {
            [$title, $what, $link, $type] = self::BACK_TO_MERCHANDISER[$toStatusCode];
            Notify::user((int) $po->created_by, $title, $name.' '.$what, $link, (int) $po->getKey(), $type);
        }
    }

    /** An order as people name it: its style, else its number. */
    private function orderName(PurchaseOrder $po): string
    {
        $style = $po->style_id === null ? null : DB::table('styles')->where('style_id', $po->style_id)->value('style_no');

        return $style ?: (string) $po->po_number;
    }

    /**
     * Confirm a bulk order.
     *
     * Refused unless an approved sample round stands behind it — the gate reads
     * a setting at the moment of confirmation rather than a rule compiled into
     * a screen, so tightening or relaxing it is configuration.
     */
    public function confirmBulkOrder(PurchaseOrder $po, ?string $remarks): PurchaseOrder
    {
        DB::statement('CALL sp_confirm_bulk_order(?, ?, ?)', [
            $po->getKey(),
            ActingContext::userId(),
            $remarks,
        ]);

        return $po->refresh()->load('status.stage');
    }

    /**
     * The moves this order may legally make next, and who may make them.
     *
     * Read from the same table the procedure enforces, so the buttons a user is
     * offered and the moves the database will accept cannot disagree.
     */
    public function allowedTransitions(PurchaseOrder $po): array
    {
        return DB::table('po_status_transitions as t')
            ->join('po_statuses as s', 's.status_id', '=', 't.to_status_id')
            ->leftJoin('roles as r', 'r.role_id', '=', 't.required_role_id')
            ->where('t.from_status_id', $po->status_id)
            ->orderBy('s.sequence_order')
            ->get([
                's.status_code',
                's.status_label',
                't.requires_remark',
                'r.role_code as required_role',
            ])
            ->map(fn ($row) => [
                'status_code' => $row->status_code,
                'status_label' => $row->status_label,
                'requires_remark' => (bool) $row->requires_remark,
                'required_role' => $row->required_role,
            ])
            ->values()
            ->all();
    }
}
