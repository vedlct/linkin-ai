<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * Calling the database's stored procedures, including their OUT parameters.
 *
 * The consequential operations — the budget gate, opening a sample round,
 * calculating a requirement, posting stock — are procedures rather than SQL
 * assembled here, because they must be atomic and because their rules must
 * apply to every route into the database, not only to this application.
 *
 * PDO cannot bind a MySQL OUT parameter directly. The usual workaround is to
 * pass a session variable and select it back, which is what this does, in one
 * connection so the variable is still there when it is read.
 */
final class StoredProcedure
{
    /**
     * Procedures that open and commit their own transaction.
     *
     * Sixteen of the twenty do. MySQL does not nest transactions, so
     * calling one of these from inside DB::transaction() commits the outer
     * transaction early and the framework then fails with "There is no active
     * transaction" — a confusing error a long way from its cause.
     *
     * They do not need wrapping: being atomic is the reason they are procedures.
     */
    private const COMMITS_ITS_OWN_TRANSACTION = [
        'sp_advance_po_status',
        'sp_allocate_capacity',
        'sp_approve_supplier_pi',
        'sp_calculate_requirement',
        'sp_confirm_bulk_order',
        'sp_confirm_staged_po',
        'sp_hand_over_sample',
        'sp_inspect_store_line',
        'sp_issue_stock_to_floor',
        'sp_open_sample_round',
        'sp_post_stock_movement',
        'sp_receive_yarn_batch',
        'sp_record_qc_inspection',
        'sp_release_shipment',
        'sp_revise_budget',
        'sp_supersede_consumption',
    ];

    /**
     * Refuse to run a self-committing procedure inside a transaction, and say
     * why, rather than letting it fail obscurely later.
     */
    private static function guardAgainstNestedTransaction(string $name): void
    {
        if (! in_array($name, self::COMMITS_ITS_OWN_TRANSACTION, true)) {
            return;
        }

        if (DB::transactionLevel() > 0) {
            throw new \LogicException(
                "{$name} opens and commits its own transaction, so it must not be called "
                .'inside DB::transaction(). MySQL does not nest transactions: the procedure '
                ."would commit the outer one early. Call {$name} on its own — it is already atomic."
            );
        }
    }

    /**
     * Call a procedure that has no OUT parameters.
     *
     * @param  array<int, mixed>  $in
     */
    public static function call(string $name, array $in = []): void
    {
        self::guardAgainstNestedTransaction($name);

        $placeholders = implode(', ', array_fill(0, count($in), '?'));

        DB::statement("CALL {$name}({$placeholders})", $in);
    }

    /**
     * Call a procedure and read back its OUT parameters.
     *
     * @param  array<int, mixed>  $in  values for the IN parameters, in order
     * @param  array<int, string>  $out  names for the OUT parameters, in order
     * @return array<string, mixed> the OUT values, keyed by the given names
     */
    public static function callReturning(string $name, array $in, array $out): array
    {
        self::guardAgainstNestedTransaction($name);

        $vars = [];
        foreach ($out as $index => $label) {
            $vars[] = '@sp_out_'.$index;
        }

        $placeholders = array_merge(
            array_fill(0, count($in), '?'),
            $vars
        );

        // One connection throughout: session variables do not survive being
        // handed to a different one.
        DB::statement('CALL '.$name.'('.implode(', ', $placeholders).')', array_values($in));

        $select = [];
        foreach ($vars as $index => $var) {
            $select[] = "{$var} AS out_{$index}";
        }

        $row = DB::selectOne('SELECT '.implode(', ', $select));

        $result = [];
        foreach ($out as $index => $label) {
            $result[$label] = $row->{'out_'.$index} ?? null;
        }

        // Leave nothing behind for the next statement on this connection to
        // read by accident.
        DB::statement('SET '.implode(', ', array_map(fn ($v) => "{$v} = NULL", $vars)));

        return $result;
    }
}
