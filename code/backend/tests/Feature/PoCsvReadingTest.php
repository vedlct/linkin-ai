<?php

namespace Tests\Feature;

use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * A buyer PO sent as a CSV is read like one sent as an .xlsx: it is a table
 * already, so it needs opening, not OCR.
 */
class PoCsvReadingTest extends TestCase
{
    public function test_a_csv_purchase_order_is_read(): void
    {
        ['token' => $merch] = $this->signIn('merch@linkin.ai', companyId: 1);
        $style = 'CSVREAD-'.$this->unique();

        $csv = "PURCHASE ORDER,\nPO Number,45{$this->unique()}\nStyle No,{$style}\nOrder Quantity,2500\n"
            ."Delivery Date,2026-12-15\nProposed Inspection Date,2026-12-10\nYarn Composition,60% Cotton / 40% Polyester\n";
        $file = UploadedFile::fake()->createWithContent('buyer-po-'.$this->unique().'.csv', $csv);

        $read = $this->post('/api/v1/po-documents', ['file' => $file], $this->as($merch) + ['Accept' => 'application/json'])
            ->assertCreated()
            ->json('data.staging');

        $this->assertNotNull($read, 'The CSV was read into a reading.');
        $fields = collect($read['fields'])->pluck('value', 'field_key');
        $this->assertSame($style, $read['style_no'] ?? $fields['style_no'] ?? null);
        $this->assertEquals(2500, (float) ($read['order_qty'] ?? $fields['order_qty']));
        $this->assertSame('2026-12-10', $fields['inspection_date']);
        $this->assertSame('60% Cotton / 40% Polyester', $fields['composition']);
    }
}
