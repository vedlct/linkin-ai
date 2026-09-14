<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Export documents, and the money they bring back.
 *
 * Between the goods leaving and the proceeds landing sits a set of documents,
 * and every rule under test here is one a commercial department loses money to:
 * a set presented incomplete raises a discrepancy, and a discrepancy is the
 * buyer's opening to renegotiate a price on goods that have already gone; a
 * shipment negotiated twice is a shipment paid for twice; and an export nobody
 * can show was realised is one the central bank comes asking about.
 */
class ExportDocumentTest extends TestCase
{
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        ['token' => $this->token] = $this->signIn('commercial@linkin.ai', companyId: 1);
    }

    public function test_a_file_carries_the_shipment_documents_it_already_has(): void
    {
        $shipmentId = $this->aShipment(['invoice_no' => 'INV-4410', 'bl_awb_no' => 'BL-99871']);

        $export = $this->postJson('/api/v1/exports', [
            'shipment_id' => $shipmentId,
        ], $this->as($this->token))->assertCreated()->json('data');

        $this->assertSame('INV-4410', $export['export_invoice_no'], 'Typed twice, they come to disagree.');
        $this->assertSame('BL-99871', $export['bl_awb_no']);
        $this->assertSame('Draft', $export['status']);
    }

    public function test_one_shipment_holds_one_export_file(): void
    {
        $shipmentId = $this->aShipment();

        $this->postJson('/api/v1/exports', ['shipment_id' => $shipmentId], $this->as($this->token))
            ->assertCreated();

        $response = $this->postJson('/api/v1/exports', [
            'shipment_id' => $shipmentId,
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'export_exists',
            'A shipment negotiated twice is a shipment paid for twice.'
        );
    }

    public function test_an_incomplete_set_is_not_called_prepared(): void
    {
        $export = $this->anExport(['invoice_no' => null]);

        $response = $this->postJson("/api/v1/exports/{$export['id']}/advance", [
            'status' => 'Documents Prepared',
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'documents_incomplete',
            'A bank that receives an incomplete set raises a discrepancy.'
        );
    }

    public function test_documents_cannot_go_to_the_bank_without_naming_it(): void
    {
        $export = $this->anExport();

        $this->advance($export['id'], [
            'status' => 'Documents Prepared',
            'packing_list_no' => 'PL-1',
        ]);

        $response = $this->postJson("/api/v1/exports/{$export['id']}/advance", [
            'status' => 'Submitted To Bank',
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'bank_required',
            'The bank is who the proceeds are chased from.'
        );
    }

    public function test_the_file_moves_forwards_through_its_steps(): void
    {
        $export = $this->anExport();
        $bankId = $this->aBank();

        $this->advance($export['id'], ['status' => 'Documents Prepared', 'packing_list_no' => 'PL-2']);

        $submitted = $this->advance($export['id'], [
            'status' => 'Submitted To Bank',
            'bank_id' => $bankId,
        ]);

        $this->assertNotNull($submitted['doc_submission_date'], 'The clock starts here.');
        $this->assertNotNull($submitted['days_awaiting_proceeds']);

        $negotiated = $this->advance($export['id'], ['status' => 'Negotiated']);
        $this->assertNotNull($negotiated['negotiation_date']);

        $realised = $this->advance($export['id'], [
            'status' => 'Realised',
            'realised_amount' => 48250.50,
        ]);

        $this->assertSame('Realised', $realised['status']);
        $this->assertEquals(48250.5, $realised['realised_amount']);
        $this->assertNotNull($realised['realisation_date']);
        $this->assertNull(
            $realised['days_awaiting_proceeds'],
            'Once the money is in there is nothing left to wait for.'
        );
    }

    public function test_proceeds_are_not_recorded_without_the_figure(): void
    {
        $export = $this->anExport();
        $bankId = $this->aBank();

        $this->advance($export['id'], ['status' => 'Documents Prepared', 'packing_list_no' => 'PL-3']);
        $this->advance($export['id'], ['status' => 'Submitted To Bank', 'bank_id' => $bankId]);
        $this->advance($export['id'], ['status' => 'Negotiated']);

        $response = $this->postJson("/api/v1/exports/{$export['id']}/advance", [
            'status' => 'Realised',
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'realised_amount_required',
            'The credited figure is rarely the invoice to the cent, and the difference is the reconciliation.'
        );
    }

    public function test_the_file_does_not_step_backwards(): void
    {
        $export = $this->anExport();
        $bankId = $this->aBank();

        $this->advance($export['id'], ['status' => 'Documents Prepared', 'packing_list_no' => 'PL-4']);
        $this->advance($export['id'], ['status' => 'Submitted To Bank', 'bank_id' => $bankId]);

        $response = $this->postJson("/api/v1/exports/{$export['id']}/advance", [
            'status' => 'Documents Prepared',
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'not_forwards',
            'Where the bank sends a set back, that is a discrepancy and not a step backwards.'
        );
    }

    public function test_a_discrepancy_must_say_what_the_bank_found(): void
    {
        $export = $this->anExport();
        $bankId = $this->aBank();

        $this->advance($export['id'], ['status' => 'Documents Prepared', 'packing_list_no' => 'PL-5']);
        $this->advance($export['id'], ['status' => 'Submitted To Bank', 'bank_id' => $bankId]);

        $response = $this->postJson("/api/v1/exports/{$export['id']}/advance", [
            'status' => 'Discrepant',
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'discrepancy_reason_required',
            'A discrepancy nobody wrote down is one nobody can correct.'
        );
    }

    public function test_a_corrected_set_goes_back_to_the_bank(): void
    {
        $export = $this->anExport();
        $bankId = $this->aBank();

        $this->advance($export['id'], ['status' => 'Documents Prepared', 'packing_list_no' => 'PL-6']);
        $this->advance($export['id'], ['status' => 'Submitted To Bank', 'bank_id' => $bankId]);

        $this->advance($export['id'], [
            'status' => 'Discrepant',
            'remarks' => 'Certificate of origin names the wrong consignee.',
        ]);

        // Discrepant sits outside the line, so a corrected set may re-enter it
        // wherever it belongs — here, back at the bank.
        $back = $this->advance($export['id'], [
            'status' => 'Submitted To Bank',
            'bank_id' => $bankId,
        ]);

        $this->assertSame('Submitted To Bank', $back['status']);
    }

    public function test_a_realised_file_is_closed_to_changes(): void
    {
        $export = $this->anExport();
        $bankId = $this->aBank();

        $this->advance($export['id'], ['status' => 'Documents Prepared', 'packing_list_no' => 'PL-7']);
        $this->advance($export['id'], ['status' => 'Submitted To Bank', 'bank_id' => $bankId]);
        $this->advance($export['id'], ['status' => 'Negotiated']);
        $this->advance($export['id'], ['status' => 'Realised', 'realised_amount' => 1000]);

        $response = $this->patchJson("/api/v1/exports/{$export['id']}", [
            'coo_no' => 'COO-LATE',
        ], $this->as($this->token));

        $this->assertRefused(
            $response,
            'export_realised',
            'The file is the record of what was presented to the bank.'
        );
    }

    public function test_the_shortfall_against_the_invoice_is_shown(): void
    {
        $export = $this->anExport(['invoice_value' => 50000]);
        $bankId = $this->aBank();

        $this->advance($export['id'], ['status' => 'Documents Prepared', 'packing_list_no' => 'PL-8']);
        $this->advance($export['id'], ['status' => 'Submitted To Bank', 'bank_id' => $bankId]);
        $this->advance($export['id'], ['status' => 'Negotiated']);
        $realised = $this->advance($export['id'], ['status' => 'Realised', 'realised_amount' => 49750]);

        $this->assertEquals(250, $realised['shortfall'], 'What the bank kept, or what went missing.');
    }

    public function test_a_shipment_with_no_file_is_offered(): void
    {
        $shipmentId = $this->aShipment();

        $waiting = $this->getJson('/api/v1/exports/undocumented', $this->as($this->token))
            ->assertOk()
            ->json('data');

        $this->assertNotNull(
            collect($waiting)->firstWhere('shipment_id', $shipmentId),
            'An export nobody opened a file for is the one that goes unnoticed longest.'
        );

        $this->postJson('/api/v1/exports', ['shipment_id' => $shipmentId], $this->as($this->token))
            ->assertCreated();

        $after = $this->getJson('/api/v1/exports/undocumented', $this->as($this->token))
            ->assertOk()
            ->json('data');

        $this->assertNull(collect($after)->firstWhere('shipment_id', $shipmentId));
    }

    // ---------------------------------------------------------- fixtures

    private function aShipment(array $overrides = []): int
    {
        $code = $this->unique();

        return DB::table('shipments')->insertGetId(array_merge([
            'company_id' => 1,
            'shipment_no' => 'TSH-'.$code,
            'buyer_id' => $this->makeBuyer(),
            'shipment_mode' => 'Sea',
            'invoice_no' => 'INV-'.$code,
            'bl_awb_no' => 'BL-'.$code,
            'planned_ship_date' => now()->subDays(20)->toDateString(),
            'actual_ship_date' => now()->subDays(18)->toDateString(),
            'currency_code' => 'USD',
            'invoice_value' => 50000,
            'status' => 'Shipped',
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));
    }

    /** @return array<string, mixed> */
    private function anExport(array $shipmentOverrides = []): array
    {
        $shipmentId = $this->aShipment($shipmentOverrides);

        return $this->postJson('/api/v1/exports', [
            'shipment_id' => $shipmentId,
            // Given explicitly so a test about the packing list is not also a
            // test about the invoice number.
            'export_invoice_no' => $shipmentOverrides['invoice_no'] ?? 'INV-'.$this->unique(),
        ], $this->as($this->token))->assertCreated()->json('data');
    }

    /** @return array<string, mixed> */
    private function advance(int $exportId, array $payload): array
    {
        return $this->postJson("/api/v1/exports/{$exportId}/advance", $payload, $this->as($this->token))
            ->assertOk()
            ->json('data');
    }

    private function aBank(): int
    {
        $existing = DB::table('banks')->value('bank_id');

        if ($existing) {
            return (int) $existing;
        }

        $code = $this->unique();

        return DB::table('banks')->insertGetId([
            'bank_code' => 'TB-'.$code,
            'bank_name' => 'Test Bank '.$code,
            'is_active' => 1,
        ]);
    }
}
