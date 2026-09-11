<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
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
 */
class WorkflowService
{
    /**
     * Advance an order to a named status.
     *
     * @throws DomainRuleException when the database refuses the move
     */
    public function advance(PurchaseOrder $po, string $toStatusCode, ?string $remarks): PurchaseOrder
    {
        DB::statement('CALL sp_advance_po_status(?, ?, ?, ?)', [
            $po->getKey(),
            $toStatusCode,
            ActingContext::userId(),
            $remarks,
        ]);

        return $po->refresh()->load('status.stage');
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
