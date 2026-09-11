<?php

namespace Tests\Feature;

use App\Exceptions\DomainRuleException;
use App\Support\StoredProcedure;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The whole application calls the database's procedures through this helper,
 * so it is worth proving it works before anything is built on it.
 */
class StoredProcedureTest extends TestCase
{
    public function test_it_reads_back_a_single_out_parameter(): void
    {
        $result = StoredProcedure::callReturning(
            'sp_next_document_no_company',
            [1, 'PO'],
            ['number']
        );

        $this->assertNotNull($result['number'], 'The procedure should have produced a document number.');
        $this->assertIsString($result['number']);
    }

    public function test_it_reads_back_several_out_parameters(): void
    {
        $buyerId = DB::table('buyers')->value('buyer_id');
        $styleId = DB::table('styles')->value('style_id');
        $userId = DB::table('users')->where('email', 'merch@linkin.ai')->value('user_id');

        $result = StoredProcedure::callReturning(
            'sp_open_sample_round',
            // Null phase: sampling starts in the first one, which is development.
            [1, $buyerId, $styleId, null, 'Proto', 1, null, $userId],
            ['round_id', 'warning']
        );

        $this->assertArrayHasKey('round_id', $result);
        $this->assertArrayHasKey('warning', $result);
        $this->assertNotNull($result['round_id'], 'A sample round should have been opened.');

        $this->assertDatabaseHas('sample_rounds', ['sample_round_id' => $result['round_id']]);
    }

    public function test_document_numbers_are_unique_within_a_company(): void
    {
        $first = StoredProcedure::callReturning('sp_next_document_no_company', [1, 'PO'], ['number'])['number'];
        $second = StoredProcedure::callReturning('sp_next_document_no_company', [1, 'PO'], ['number'])['number'];

        $this->assertNotSame($first, $second, 'Two calls must never yield the same number.');
    }

    public function test_each_company_runs_its_own_series(): void
    {
        $bwsl = StoredProcedure::callReturning('sp_next_document_no_company', [1, 'PO'], ['number'])['number'];
        $disl = StoredProcedure::callReturning('sp_next_document_no_company', [2, 'PO'], ['number'])['number'];

        $this->assertNotSame(
            $bwsl,
            $disl,
            'Each company numbers its own documents; the two series must not collide.'
        );
    }

    public function test_a_refusal_from_a_procedure_arrives_as_a_domain_rule(): void
    {
        try {
            // No such status, so sp_advance_po_status must refuse.
            StoredProcedure::call('sp_advance_po_status', [
                DB::table('purchase_orders')->value('po_id'),
                'NO_SUCH_STATUS',
                DB::table('users')->value('user_id'),
                null,
            ]);

            $this->fail('The procedure should have refused an unknown status.');
        } catch (QueryException $e) {
            $this->assertTrue(
                DomainRuleException::isDomainRule($e),
                'A deliberate refusal must be recognisable as one, not look like a crash.'
            );

            $rule = DomainRuleException::fromDatabase($e);

            $this->assertNotSame(
                'The operation was refused by a database rule.',
                $rule->getMessage(),
                'The message the procedure wrote must survive, not be replaced by a generic one.'
            );
        }
    }

    public function test_session_variables_are_not_left_behind(): void
    {
        StoredProcedure::callReturning('sp_next_document_no_company', [1, 'PO'], ['number']);

        $leftover = DB::selectOne('SELECT @sp_out_0 AS v')->v;

        $this->assertNull(
            $leftover,
            'A leftover session variable could be read by the next statement on this connection.'
        );
    }
}
