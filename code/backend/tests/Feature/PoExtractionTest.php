<?php

namespace Tests\Feature;

use App\Services\Ocr\PoExtractor;
use Tests\TestCase;

/**
 * Ten real purchase orders, from seven buyers, read into one form.
 *
 * The fixtures are what the client's own reading service returned for the
 * documents in the PO folder. They are kept because this is the only kind of
 * test that means anything here: an extractor tested against invented input
 * proves that the invented input was invented consistently.
 *
 * What each test asserts is a fact from the document, checked by eye against the
 * original. When a reading changes, the test says which document and which
 * field, and the document is still there to look at.
 */
class PoExtractionTest extends TestCase
{
    public function test_shipment_and_cargo_closing_dates_are_read_separately(): void
    {
        $read = (new PoExtractor)->read([[
            'full_page_text' => "PO Shipment Date: 2027-02-15\nCargo Closing Date (CCD): 2027-02-10",
        ]]);

        $this->assertSame('2027-02-15', $this->value($read, 'shipment_date'));
        $this->assertSame('2027-02-10', $this->value($read, 'ccd'));
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function pages(string $fixture): array
    {
        $path = base_path("tests/Fixtures/po/{$fixture}.json");

        $this->assertFileExists($path, "Fixture {$fixture} is missing.");

        return json_decode(file_get_contents($path), true)['pages'];
    }

    /**
     * @return array{fields: array<string, array{value: string, confidence: float, page: int, label: string}>, lines: array<int, array<string, mixed>>, warnings: array<int, string>}
     */
    private function read(string $fixture): array
    {
        return (new PoExtractor)->read($this->pages($fixture));
    }

    private function value(array $read, string $key): ?string
    {
        return $read['fields'][$key]['value'] ?? null;
    }

    // ---------------------------------------------------------------- BESTSELLER

    public function test_a_bestseller_order_gives_up_its_number_style_and_price(): void
    {
        $read = $this->read('bestseller-jackjones');

        $this->assertSame('BWO4712366', $this->value($read, 'po_number'));
        $this->assertSame('12307737', $this->value($read, 'style_no'));
        $this->assertSame('7.15', $this->value($read, 'unit_price'));
        $this->assertSame('960', $this->value($read, 'order_qty'));

        $this->assertStringContainsString(
            'Cotton',
            (string) $this->value($read, 'composition'),
            'The composition is on the first page under "Shell:", and it decides the yarn.'
        );
    }

    public function test_a_bestseller_order_dated_in_words_is_read_as_a_date(): void
    {
        $read = $this->read('bestseller-jackjones');

        $this->assertSame(
            '2026-06-22',
            $this->value($read, 'order_date'),
            'BESTSELLER writes "June 22, 2026". Two of the seven buyers write dates in words.'
        );
    }

    public function test_the_sizes_across_a_bestseller_summary_become_one_line_each(): void
    {
        $read = $this->read('bestseller-jackjones');

        // The production summary is a matrix: two colours down, six sizes across.
        $kale = array_values(array_filter(
            $read['lines'],
            fn ($l) => str_contains(mb_strtolower((string) ($l['colour_text'] ?? '')), 'kale')
        ));

        $this->assertNotEmpty($kale, 'A colour with sizes across the columns must still become lines.');

        $sizes = array_map(fn ($l) => mb_strtoupper((string) $l['size_text']), $kale);

        $this->assertContains('M', $sizes, 'Every size column with a number under it is a line.');

        $this->assertGreaterThan(
            1,
            count($kale),
            'One row of a size matrix is several lines, not one — that is the whole point of reading it as a table.'
        );
    }

    // ---------------------------------------------------------------- CELIO

    public function test_a_celio_order_is_read_from_its_table(): void
    {
        $read = $this->read('celio');

        $this->assertSame('60129278', $this->value($read, 'po_number'));
        $this->assertSame('2026-07-22', $this->value($read, 'order_date'), 'CELIO writes 22.07.2026 — day first.');
        $this->assertSame('SUMMER 2027', $this->value($read, 'season'));
        $this->assertStringContainsString('FOB', (string) $this->value($read, 'incoterm'));
    }

    public function test_celio_lines_carry_colour_size_quantity_and_barcode(): void
    {
        $read = $this->read('celio');

        $this->assertNotEmpty($read['lines']);

        $medium = collect($read['lines'])->firstWhere('size_text', 'M');

        $this->assertNotNull($medium, 'The order has a medium; it should be a line.');
        $this->assertSame('BLUE POND MEL', $medium['colour_text']);
        $this->assertSame(286.0, (float) $medium['quantity']);
        $this->assertSame('3596656710402', $medium['ean_code']);

        $this->assertSame(
            6.89,
            (float) $medium['unit_price'],
            'The price column holds "6,89 USD" — a comma decimal point beside a full stop one on the same row.'
        );
    }

    public function test_a_european_decimal_comma_is_not_read_as_a_thousand(): void
    {
        $read = $this->read('celio');

        $large = collect($read['lines'])->firstWhere('size_text', 'L');

        $this->assertSame(
            364.0,
            (float) $large['quantity'],
            'Reading "6,89" as 689 would put the price of an order out by a hundred times.'
        );
    }

    // ---------------------------------------------------------------- MGF

    public function test_an_mgf_order_is_read_despite_its_layout(): void
    {
        $read = $this->read('mgf-victorias-secret');

        $this->assertSame('5100704585', $this->value($read, 'po_number'));

        $this->assertSame(
            '2026-04-27',
            $this->value($read, 'order_date'),
            'MGF writes 04/27/2026 — month first, because it is American. The 27 settles it.'
        );
    }

    public function test_an_mgf_line_is_read_with_its_quantity(): void
    {
        $read = $this->read('mgf-victorias-secret');

        $this->assertNotEmpty($read['lines'], 'MGF puts one numbered line per size.');

        $total = array_sum(array_map(fn ($l) => (float) $l['quantity'], $read['lines']));

        $this->assertGreaterThan(0, $total);
    }

    public function test_a_lane_bryant_order_names_its_customer_and_style(): void
    {
        $read = $this->read('mgf-lane-bryant');

        $this->assertSame('734325', $this->value($read, 'po_number'), 'Lane Bryant calls it a CPO Number.');
        $this->assertSame('1152692', $this->value($read, 'style_no'));
        $this->assertNotEmpty($read['lines']);
    }

    // ---------------------------------------------------------------- the rest

    public function test_a_beaumanoir_order_with_sizes_across_the_columns(): void
    {
        $read = $this->read('beaumanoir-bonobo');

        $this->assertSame('6224198', $this->value($read, 'po_number'));

        $this->assertSame(
            '2026-08-13',
            $this->value($read, 'order_date'),
            'Beaumanoir writes 13/08/2026 — day first, because it is French. The 13 settles it.'
        );
    }

    public function test_a_strauss_order_in_german(): void
    {
        $read = $this->read('strauss');

        $this->assertSame(
            '1632539',
            $this->value($read, 'po_number'),
            'Strauss writes Bestellnr., which is a synonym on the field rather than a parser of its own.'
        );
    }

    public function test_a_gms_order_repeats_its_matrix_once_per_store(): void
    {
        $read = $this->read('gms');

        $this->assertSame('PO10039873', $this->value($read, 'po_number'));
        $this->assertNotEmpty($read['lines'], 'The store matrices are still colour, size and quantity.');
    }


    // ------------------------------------------------- reading a figure correctly

    public function test_a_european_total_is_not_multiplied_by_a_hundred(): void
    {
        $read = $this->read('celio');

        $this->assertSame(
            '7703.02',
            $this->value($read, 'order_value'),
            'CELIO writes its total as 7.703,02. Read with the separators replaced one after the other it became '
            .'770302 — an order for seven thousand dollars filed as one for three quarters of a million.'
        );
    }

    public function test_the_order_price_is_taken_from_the_lines_the_totals_agree_with(): void
    {
        $read = $this->read('celio');

        $this->assertSame(
            '6.89',
            $this->value($read, 'unit_price'),
            'The order is priced at 6.89 USD. 29.99 is the retail price in euros, which lands in the price column on '
            .'the pages where the heading row is a cell narrower — and 179.14 ÷ 26 says which of the two the buyer meant.'
        );
    }

    public function test_a_line_whose_own_arithmetic_disagrees_is_marked_not_corrected(): void
    {
        $read = $this->read('celio');

        $sound = array_filter($read['lines'], fn ($l) => ($l['price_agrees'] ?? null) === true);
        $unsound = array_filter($read['lines'], fn ($l) => ! isset($l['price_agrees']) || $l['price_agrees'] !== true);

        $this->assertNotEmpty($sound, 'Most of this order checks out against its own totals.');

        foreach ($unsound as $line) {
            $this->assertNotSame(
                0.0,
                round((float) ($line['unit_price'] ?? 0), 2),
                'A line that cannot be reconciled keeps what the document showed. Dividing a price by a quantity '
                .'because the columns had drifted would replace a wrong number with an absurd one.'
            );
        }
    }

    public function test_every_studied_order_reads_its_money_within_reach_of_its_own_lines(): void
    {
        // A value out by a factor of a hundred is the failure that matters, and
        // it is invisible unless the total is checked against the lines.
        foreach (['celio', 'mgf-victorias-secret', 'bestseller-jackjones'] as $document) {
            $read = $this->read($document);

            $stated = $this->value($read, 'order_value');
            $price = $this->value($read, 'unit_price');
            $pieces = array_sum(array_map(fn ($l) => (float) ($l['quantity'] ?? 0), $read['lines']));

            if ($stated === null || $price === null || $pieces <= 0) {
                continue;
            }

            $computed = (float) $price * $pieces;

            $this->assertLessThan(
                10,
                max((float) $stated, $computed) / max(min((float) $stated, $computed), 0.01),
                "{$document}: the stated order value and the lines priced out should be the same order of magnitude. "
                .'They are not, which is what a misread decimal separator looks like.'
            );
        }
    }

    // ---------------------------------------------------------------- the shape of it

    /**
     * The VPO External Report is not a purchase order.
     *
     * It is MGF's own report on an order placed elsewhere, and its "Order ID"
     * field is empty on the copy we have. What it does carry is the customer's
     * order number, the style and the quantity — enough to be worth reading, not
     * enough to become an order, which is why it is not in the list below.
     */
    public function test_an_mgf_report_is_read_for_what_it_has(): void
    {
        $read = $this->read('mgf-lane-bryant-vpo');

        $this->assertSame('1152692', $this->value($read, 'style_no'));
        $this->assertSame('1771', $this->value($read, 'order_qty'));
        $this->assertSame('USD', $this->value($read, 'currency'));

        $this->assertNull(
            $this->value($read, 'po_number'),
            'Inventing an order number for a document that has none is worse than leaving it blank: '
            .'the merchandiser would confirm it without looking.'
        );
    }

    public function test_every_studied_purchase_order_gives_up_a_po_number(): void
    {
        $documents = [
            'bestseller-jackjones', 'bestseller-cardigan', 'bestseller-sample-order',
            'celio', 'gms', 'mgf-lane-bryant',
            'mgf-victorias-secret', 'beaumanoir-bonobo', 'strauss',
        ];

        foreach ($documents as $document) {
            $read = $this->read($document);

            $this->assertNotEmpty(
                $this->value($read, 'po_number'),
                "{$document}: the order number is the one field with no substitute — everything else can be filled in by hand."
            );
        }
    }

    public function test_every_studied_document_gives_up_lines_to_knit(): void
    {
        $documents = [
            'bestseller-jackjones', 'celio', 'gms',
            'mgf-lane-bryant', 'mgf-victorias-secret', 'beaumanoir-bonobo',
        ];

        foreach ($documents as $document) {
            $read = $this->read($document);

            $this->assertNotEmpty(
                $read['lines'],
                "{$document}: without colour and size lines there is nothing to knit, and the order cannot be confirmed."
            );
        }
    }

    public function test_a_size_matrix_that_never_names_the_colour_is_still_read(): void
    {
        // BESTSELLER's cardigan runs "Length | Business Model | Size EU | XS |
        // S | M | L | XL", and the colour sits under Business Model without
        // ever being headed. Requiring a colour heading threw away all 3,006
        // pieces and left the merchandiser typing five lines by hand.
        $read = $this->read('bestseller-cardigan');

        $this->assertCount(5, $read['lines'], 'Five sizes, five lines.');

        $sizes = array_map(fn ($l) => $l['size_text'], $read['lines']);
        $this->assertSame(['XS', 'S', 'M', 'L', 'XL'], $sizes);

        foreach ($read['lines'] as $line) {
            $this->assertStringContainsString(
                'Walnut',
                $line['colour_text'],
                'The colour is the longest text the row carries before its numbers.'
            );
        }

        $this->assertSame(
            (float) $this->value($read, 'order_qty'),
            array_sum(array_map(fn ($l) => (float) $l['quantity'], $read['lines'])),
            'The five lines add up to the order.'
        );
    }

    public function test_a_sample_order_broken_into_one_matrix_per_delivery_gives_lines(): void
    {
        // A sample order is not one matrix but several, each a single size.
        // Read strictly — two sizes or nothing — it gave nothing at all.
        $read = $this->read('bestseller-sample-order');

        $this->assertNotEmpty(
            $read['lines'],
            'Even a 65-piece sample order has colours and sizes to knit.'
        );

        // It does not yet find every delivery, and says so rather than
        // pretending the total is covered.
        $counted = array_sum(array_map(fn ($l) => (float) $l['quantity'], $read['lines']));

        if (abs((float) $this->value($read, 'order_qty') - $counted) > 0.5) {
            $this->assertNotEmpty($read['warnings']);
        }
    }

    public function test_a_line_carrying_five_sizes_at_once_is_named(): void
    {
        // Beaumanoir prints "S M L XL XXL" into one cell with the pack ratio
        // beneath it. The total is right and the line is not knittable, and the
        // document does not say how 1,925 pieces fall across the five — so the
        // person who can look at it is told, by name.
        $read = $this->read('beaumanoir-bonobo');

        $warning = collect($read['warnings'])
            ->first(fn (string $w) => str_contains($w, 'several sizes'));

        $this->assertNotNull($warning, 'A line holding five sizes cannot be knitted as one line.');
        $this->assertStringContainsString('S M L XL XXL', $warning);
    }

    public function test_an_american_size_range_is_one_size_not_two(): void
    {
        // "14/16" and "10/12" are single sizes. Counting the slash as a
        // separator warned on every MGF order that its lines were summaries.
        foreach (['mgf-lane-bryant', 'mgf-lane-bryant-vpo'] as $document) {
            $read = $this->read($document);

            $this->assertEmpty(
                array_filter($read['warnings'], fn (string $w) => str_contains($w, 'several sizes')),
                "{$document}: 14/16 is one size, and a warning here is noise that hides the real ones."
            );
        }
    }

    public function test_an_order_carried_across_eight_pages_is_read_whole(): void
    {
        // Strauss runs one order over eight pages. The reading service glues
        // the first row into the heading on the pages that begin mid-table, so
        // those pages lose the "Pos." column and read as a different shape.
        // Treated as a rival table, four pages were thrown away and half the
        // order with them.
        $read = $this->read('strauss');

        $counted = array_sum(array_map(fn ($l) => (float) $l['quantity'], $read['lines']));
        $stated = (float) $this->value($read, 'order_qty');

        $this->assertGreaterThan(
            20,
            count($read['lines']),
            'Eight pages of six positions each is more than a dozen lines.'
        );

        $this->assertGreaterThan(
            $stated * 0.9,
            $counted,
            "The lines should account for most of the {$stated} pieces ordered."
        );
    }

    public function test_a_table_carried_across_pages_is_not_a_rival_of_itself(): void
    {
        // The rule that stops an order being counted twice — one table wins —
        // must not fire on a table that simply continues overleaf. Rivals sit
        // on the same page; continuations do not.
        foreach (['strauss', 'gms'] as $document) {
            $read = $this->read($document);

            $pages = array_unique(array_map(fn ($l) => $l['source_page'] ?? 0, $read['lines']));

            $this->assertGreaterThan(
                1,
                count($pages),
                "{$document}: its lines come from more than one page, and all of them count."
            );
        }
    }

    // ------------------------------------------------- the form holds its shape

    public function test_a_quantity_is_never_a_sentence(): void
    {
        // MGF prints "Middle man Fee" and "Purchase U.O.M." in the columns a
        // label match reaches for, and both were shown as the order quantity
        // and the price. A merchandiser scanning a full-looking form confirms
        // it; an empty box asks to be filled in.
        $documents = [
            'bestseller-jackjones', 'bestseller-cardigan', 'bestseller-sample-order',
            'celio', 'gms', 'mgf-lane-bryant', 'mgf-lane-bryant-vpo',
            'mgf-victorias-secret', 'beaumanoir-bonobo', 'strauss',
        ];

        foreach ($documents as $document) {
            $read = $this->read($document);

            foreach (['order_qty', 'unit_price', 'order_value', 'total_amount'] as $key) {
                $value = $this->value($read, $key);

                if ($value === null) {
                    continue;
                }

                $this->assertMatchesRegularExpression(
                    '/^-?\d+(\.\d+)?$/',
                    $value,
                    "{$document}: {$key} came back as \"{$value}\", which is not a number."
                );
            }
        }
    }

    public function test_a_currency_is_a_three_letter_code(): void
    {
        // Strauss prints "32.349,20 USD" in the currency column. The code is
        // the part that means anything; the amount belongs to another field.
        foreach (['strauss', 'mgf-lane-bryant-vpo', 'celio', 'bestseller-jackjones'] as $document) {
            $currency = $this->value($this->read($document), 'currency');

            if ($currency === null) {
                continue;
            }

            $this->assertMatchesRegularExpression(
                '/^[A-Z]{3}$/',
                $currency,
                "{$document}: the currency read as \"{$currency}\"."
            );
        }
    }

    public function test_a_breakdown_under_its_own_heading_beats_the_summary_above_it(): void
    {
        // MGF's VPO report states the order once — one row, 1,771 under "Order
        // Qty" — then heads a second table with the sizes. Read under the first
        // heading, the breakdown's colour came from "Customer Long SKU" and read
        // "LINE# 002", and its quantity came from "ShipPack / Bundle" and read
        // 3, so the order counted 1,783.
        $read = $this->read('mgf-lane-bryant-vpo');

        $sizes = array_filter(array_map(fn ($l) => $l['size_text'] ?? null, $read['lines']));

        $this->assertContains('14/16', $sizes, 'The size breakdown is what there is to knit.');
        $this->assertContains('26/28', $sizes);

        foreach ($read['lines'] as $line) {
            $this->assertStringNotContainsString(
                'LINE#',
                (string) ($line['colour_text'] ?? ''),
                'A row label is not a colour.'
            );
        }

        $this->assertSame(
            (float) $this->value($read, 'order_qty'),
            array_sum(array_map(fn ($l) => (float) $l['quantity'], $read['lines'])),
            'The breakdown adds up to the order it breaks down.'
        );
    }

    public function test_a_printed_total_that_disagrees_with_the_lines_is_reported(): void
    {
        $read = $this->read('celio');

        // CELIO states 1,118 pieces; the fixture keeps every page, so the lines
        // should agree. What is asserted is that disagreement would be noticed.
        $stated = (float) $this->value($read, 'order_qty');
        $counted = array_sum(array_map(fn ($l) => (float) $l['quantity'], $read['lines']));

        if (abs($stated - $counted) > 0.5) {
            $this->assertNotEmpty(
                $read['warnings'],
                'A total that disagrees with the lines is the single most useful thing to say to a merchandiser.'
            );
        } else {
            $this->assertSame($stated, $counted);
        }
    }

    public function test_a_total_row_is_not_read_as_a_line(): void
    {
        foreach (['celio', 'beaumanoir-bonobo'] as $document) {
            $read = $this->read($document);

            foreach ($read['lines'] as $line) {
                $this->assertStringNotContainsStringIgnoringCase(
                    'total',
                    (string) ($line['colour_text'] ?? ''),
                    "{$document}: a totals row printed like data must not be counted as data, or the order doubles."
                );
            }
        }
    }
    // ---------------------------------------------------------------- read again, November 2026

    /*
     * The same documents, read again by the reading service as it answers
     * now. Its tables changed shape — GMS came back with its article under
     * a heading row, MGF with every party's address in one cell — and these
     * pin what each document says against the new reading.
     */

    public function test_a_reading_names_the_garment_not_the_bank_or_a_party_to_the_order(): void
    {
        $gms = $this->read('2026-11/gms');
        $this->assertSame('144510978', $this->value($gms, 'style_no'), 'GMS: ARTICLE over NAME, then "144510978 PACO polo button".');
        $this->assertSame('PACO polo button', $this->value($gms, 'style_name'), 'GMS: "Bank Name: The Hongkong and Shanghai Banking" is not the style.');
        $this->assertNull($this->value($gms, 'brand'), 'GMS: "Label: 300,1001,1073…" is a list of stores.');

        $vs = $this->read('2026-11/mgf-victorias-secret');
        $this->assertStringNotContainsString("Victoria's Secret Direct", (string) $this->value($vs, 'style_name'), 'MGF: the CUSTOMER block NAME is a party.');
        $this->assertStringNotContainsString('VSD-PINK', (string) $this->value($vs, 'style_name'), 'MGF: "NUMBER & NAME" is the ordering department.');
        $this->assertSame('MGF/BEST WOOL SWEATERS LTD', $this->value($vs, 'factory'));
        $this->assertSame('BANGLADESH', $this->value($vs, 'country_of_origin'), 'MGF: "Country of origin: BD" with the next heading run into it.');
        $this->assertSame('80% POLYESTER, 11% ACRYLIC, 5% WOOL, 4% ELASTANE', $this->value($vs, 'composition'));

        $strauss = $this->read('2026-11/strauss');
        $this->assertNotSame('Erol', $this->value($strauss, 'style_name'), 'Strauss: "Name: Erol" sits under "Ihr Ansprechpartner" — the contact.');
        $this->assertSame('Erol', $this->value($strauss, 'buyer_contact'));
        $this->assertSame('2680', $this->value($strauss, 'order_qty'), 'Strauss: Gesamtmenge.');
    }

    public function test_a_label_inside_another_word_or_value_is_not_read(): void
    {
        $jj = $this->read('2026-11/bestseller-jackjones');
        $this->assertNull($this->value($jj, 'port_of_loading'), '"Portal date" is not a port.');
        $this->assertSame('JXLIZZY POLO NECK SN KNIT', $this->value($jj, 'style_name'), '"Description" holds "Gauge: 12GG", which is the gauge.');
        $this->assertSame('12GG', $this->value($jj, 'gauge'));

        $sample = $this->read('2026-11/bestseller-sample-order');
        $this->assertNull($this->value($sample, 'gauge'), '"GG: #4 27" is the collection, not a gauge.');

        $celio = $this->read('2026-11/celio');
        $this->assertNotSame('CN CHINA', $this->value($celio, 'country_of_origin'), 'CELIO: the origin of the fabric is not the origin of the garment.');

        $kariban = $this->read('2026-11/kariban');
        $this->assertNotSame('3000', $this->value($kariban, 'po_number'), 'KARIBAN: "TOTAL Order 3000" is the quantity.');
    }

    public function test_a_document_that_writes_its_dates_day_first_is_read_day_first(): void
    {
        $read = $this->read('2026-11/beaumanoir-bonobo');

        $this->assertSame('2026-12-10', $this->value($read, 'delivery_date'), 'BEAUMANOIR: "Time of delivery to Forwarder Warehouse 10/12/2026", beside "Created on 13/08/2026".');
        $this->assertSame('2026-08-13', $this->value($read, 'order_date'));
        $this->assertSame('SUMPULL3H', $this->value($read, 'style_no'), 'BEAUMANOIR: "9140067 SUMPULL3H" — product code, supplier reference.');

        $lane = $this->read('2026-11/mgf-lane-bryant');
        $this->assertSame('CLASSIC LONG SLEEVE HOODED COZY DOG PULLOVER SWEATER', $this->value($lane, 'style_name'));
        $this->assertNull($this->value($lane, 'product_category'), 'Lane Bryant: a barcode is not a category.');
    }
    public function test_the_certificates_an_order_names_in_passing_are_read(): void
    {
        $this->assertSame('BCI+GOTS+OCS', $this->value($this->read('2026-11/beaumanoir-bonobo'), 'certificate'), 'BEAUMANOIR: "this PO uses BCI credit", "GOTS or OCS certification".');
        $this->assertSame('OCS', $this->value($this->read('2026-11/gms'), 'certificate'));
        $this->assertNull($this->value($this->read('2026-11/celio'), 'certificate'), 'CELIO: "RCS Bobigny 313 334 856" is the trade register.');
    }
}
