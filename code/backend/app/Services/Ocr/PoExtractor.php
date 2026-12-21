<?php

namespace App\Services\Ocr;

use App\Models\PoFieldDefinition;
use App\Support\Otsl;

/**
 * A purchase order, in whatever shape its buyer sends it, read into our form.
 *
 * Ten orders from seven buyers were read side by side to build this. They share
 * no layout at all — BESTSELLER puts the sizes across the columns and the
 * countries down the rows, CELIO writes one row per colour and size, MGF writes
 * one numbered line per size with the colour buried in a description, GMS repeats
 * the whole matrix once per store, Strauss writes it in German with the size in
 * the article's name. What they share is what they are saying, and that is what
 * this reads.
 *
 * TWO THINGS IN A DOCUMENT, READ TWO WAYS
 *
 * The header — order number, dates, terms — is written as label and value, so it
 * is read that way: find a label, take what sits beside it. Labels are matched
 * against the synonyms held on each field, so "Order no.", "Bestellnr." and
 * "CPO Number" all find the PO number without a parser per buyer.
 *
 * The lines are a table, and are read as a table: find the grid whose heading row
 * mentions a quantity and a size or colour, work out which column is which, and
 * read the rows. Where the sizes are the columns rather than a column — which is
 * how three of the seven write it — each row is one colour and the numbers under
 * the size headings are expanded back into one line per size.
 *
 * NOTHING HERE DECIDES ANYTHING
 *
 * Every value comes back with a confidence and the words it was read from. The
 * caller stages it; a merchandiser confirms it. A reading of 100 means the label
 * was found exactly, not that the machine is certain the document is right.
 */
class PoExtractor
{
    private const HEADER_ALIASES = [
        'inspection_date' => ['proposed inspection date', 'proposed insp date', 'proposed insp dt'],
        'composition' => ['yarn composition', 'yarn composition in %'],
    ];

    private const PO_DATE_LABELS = [
        'shipment_date' => ['po shipment date', 'po shipping date', 'shipment date', 'date of shipment', 'ship date', 'shipping date', 'ex-factory date', 'ex factory date'],
        'ccd' => ['ccd', 'ccd date', 'cargo closing date', 'cargo closing date (ccd)', 'cargo cut off date', 'cargo cut-off date', 'cargo cutoff date'],
    ];

    /** A label matched word for word. */
    private const EXACT = 100.0;

    /** A label found inside a longer phrase — "Initial delivery date to forwarder". */
    private const CONTAINED = 78.0;

    /** Read from a line table's own heading rather than from a label. */
    private const FROM_TABLE = 88.0;

    /** Found by a pattern, with no label at all to confirm it. */
    private const FROM_PATTERN = 60.0;

    /** Derived from the lines rather than stated — a total we added up ourselves. */
    private const DERIVED = 70.0;

    /** Sizes seen across the seven buyers, for recognising a size-per-column table. */
    private const SIZE_WORDS = [
        'xxxs', 'xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', 'xxxxl',
        '2xl', '3xl', '4xl', '5xl', 'os', 'onesize',
    ];

    /**
     * The same sizes spelled out, as MGF writes them inside a description:
     * "33904 LARGE / BULK". Kept apart from the list above because a column
     * headed "Medium" is a size and a column headed "M" is the same size, but
     * only the second is what a size column normally looks like.
     */
    private const SIZE_WORDS_SPELLED = [
        'small' => 'S',
        'med' => 'M',
        'medium' => 'M',
        'large' => 'L',
        'xlarge' => 'XL',
        'xsmall' => 'XS',
    ];

    /**
     * The two vocabularies, kept apart.
     *
     * Several words mean one thing at the top of a document and another inside
     * its table. "PIECES ORDERED" is the whole order's quantity where CELIO
     * prints it as a total and one line's quantity where it heads a column;
     * "unit price" is the order's price in the header and the line's in the
     * table. Searched together, whichever field happened to sort first would win
     * — and it did, which is how this came to be two lists.
     *
     * @var array<string, array<int, string>> field_key => synonyms
     */
    private array $headerSynonyms = [];

    /** @var array<string, array<int, string>> field_key => synonyms */
    private array $lineSynonyms = [];

    /** @var array<string, string> field_key => data_type */
    private array $types = [];

    /**
     * Fields that can be found without a label, and how.
     *
     * A last resort, at a confidence that says so. Beaumanoir writes "Order
     * No.6224198" with nothing between the label and the number, and no amount
     * of label matching finds a value that is welded to its label.
     *
     * @var array<string, string> field_key => regular expression
     */
    private array $patterns = [];

    /** @var array<int, string> names of the parties to the order, lower-cased */
    private array $parties = [];

    /** Whether this document writes its dates day first, where it has shown which. */
    private ?bool $dayFirst = null;

    public function __construct(?int $buyerId = null)
    {
        foreach (PoFieldDefinition::formFor($buyerId) as $field) {
            $this->types[$field->field_key] = $field->data_type;

            if ($field->is_line_field) {
                $this->lineSynonyms[$field->field_key] = $field->synonymList();
            } else {
                $this->headerSynonyms[$field->field_key] = array_merge(
                    $field->synonymList(),
                    self::HEADER_ALIASES[$field->field_key] ?? [],
                );
            }

            if (! $field->is_line_field && $field->pattern) {
                $this->patterns[$field->field_key] = $field->pattern;
            }
        }
        foreach (self::PO_DATE_LABELS as $key => $labels) {
            $this->types[$key] = 'date';
            $this->headerSynonyms[$key] = array_unique([...$labels, ...($this->headerSynonyms[$key] ?? [])]);
        }
        // An explicit shipment date or CCD wins over the old generic
        // delivery-date aliases when a document contains both dates.
        $this->headerSynonyms = array_replace(self::PO_DATE_LABELS, $this->headerSynonyms);
    }

    /**
     * Read a document that has been through OCR.
     *
     * @param  array<int, array{page_number?: int, full_page_text?: string, region_text?: array<int, string>}>  $pages
     * @return array{fields: array<string, array{value: string, confidence: float, page: int, label: string}>, lines: array<int, array<string, mixed>>, warnings: array<int, string>}
     */
    public function read(array $pages): array
    {
        $fields = [];
        $lines = [];
        $warnings = [];

        // The names of the parties to the order — every "NAME:" with an
        // "ADDRESS:" under it. A bare NAME label is otherwise read as the
        // style's name, and MGF's order names its customer, its vendor and its
        // bill-to that way: "Victoria's Secret Direct Brand Mgmt" is not a sweater.
        $this->parties = [];
        $this->dayFirst = $this->dayFirstIn($pages);

        foreach ($pages as $page) {
            if (preg_match_all('/NAME\s*:\s*([^

]+?)\s*\R\s*ADDRESS\s*:/iu', (string) ($page['full_page_text'] ?? ''), $m) > 0) {
                foreach ($m[1] as $name) {
                    $this->parties[] = mb_strtolower(trim($name));
                }
            }
        }

        foreach ($pages as $page) {
            $number = (int) ($page['page_number'] ?? 0);
            $text = (string) ($page['full_page_text'] ?? '');
            $grids = Otsl::grids($page['region_text'] ?? []);

            // Labels first from the tables, which pair a label with its value
            // unambiguously, then from the running text, which does not. Later
            // pages never overwrite an earlier reading of the same field: a
            // purchase order states its number on page one and repeats it in
            // every footer, and the footer is the worse source.
            foreach ($grids as $grid) {
                // A line table's heading row is a row of labels with more labels
                // beside them, and reading it as label-and-value gives STYLE the
                // value "BOX BARCODE". Its rows are data, read below.
                if ($this->findHeaderRow($grid) !== null) {
                    continue;
                }

                $this->collect($fields, $this->labelsFromGrid($grid, $number));
            }

            $this->collect($fields, $this->labelsFromText($text, $number));
            $this->collect($fields, $this->byPattern($text, $number));

            foreach ($grids as $grid) {
                $found = $this->linesFromGrid($grid, $number);

                if ($found !== []) {
                    $lines = array_merge($lines, $found);
                }
            }
        }

        $lines = $this->dropDuplicateLines($lines);

        // The certificates the order asks for. No buyer labels them; they are
        // said in passing — "this PO uses BCI credit", "Fabric must have GOTS
        // or OCS certification" — and CRTFCTE is a column of the schedule.
        if (isset($this->types['certificate']) && ! isset($fields['certificate'])) {
            $this->collect($fields, $this->certificatesIn($pages));
        }

        // Every table that was read, before one of them is chosen. The style is
        // taken from all of them: Lane Bryant heads its detail table "Style 5 -
        // 5" and only names the style properly in the summary, which is not the
        // table the lines come from.
        $this->collect($fields, $this->styleFromLines($lines));

        $lines = $this->chooseOneTable($lines, $fields['order_qty']['value'] ?? null);
        $lines = $this->reconcilePrices($lines);

        // A line table gives the colour and the size of every line; where the
        // header never said the style or the price, the lines did.
        $this->collect($fields, $this->fromLines($lines));

        // Beaumanoir prints its sizes into a single cell — "S M L XL XXL" — with
        // the pack ratio on the row beneath. The quantity against that line is
        // right for the order and wrong for the knitting floor, which needs one
        // line per size. Splitting it would mean deciding how 1,925 pieces fall
        // across five sizes, and the document does not say; so it is handed to
        // the person who can look at it, named.
        foreach ($lines as $line) {
            if ($this->countsSizes((string) ($line['size_text'] ?? '')) > 1) {
                $warnings[] = 'One line holds several sizes at once ("'
                    .$line['size_text'].'"). The total is right; split it into a '
                    .'line per size before confirming, or the floor cannot knit it.';

                break;
            }
        }

        if ($lines === []) {
            $warnings[] = 'No colour and size lines were recognised. Add them by hand, or check the document is a purchase order.';
        }

        $stated = $this->number($fields['order_qty']['value'] ?? null);
        $counted = array_sum(array_map(fn ($line) => (float) ($line['quantity'] ?? 0), $lines));

        if ($stated !== null && $counted > 0 && abs($stated - $counted) > 0.5) {
            $warnings[] = sprintf(
                'The order says %s pieces but the lines add up to %s. One of the two is wrong.',
                rtrim(rtrim(number_format($stated, 2, '.', ''), '0'), '.'),
                rtrim(rtrim(number_format($counted, 2, '.', ''), '0'), '.'),
            );
        }

        return ['fields' => $fields, 'lines' => $lines, 'warnings' => $warnings];
    }

    // ---------------------------------------------------------------- header fields

    /**
     * Label and value pairs out of a table.
     *
     * Three shapes appear in the studied documents and all three are handled:
     *
     *   a label in one cell, its value in the next    Order no. | BWO4712366
     *   a label and value in one cell, colon-joined   No: 12307737
     *   several labels stacked in one cell against
     *   the same number of values in the next         Shipping mode:\nIncoterm:
     *                                                 Sea\nFOB BD CHITTAGONG
     *
     * @param  array<int, array<int, string>>  $grid
     * @return array<string, array{value: string, confidence: float, page: int, label: string}>
     */
    private function labelsFromGrid(array $grid, int $page): array
    {
        $found = [];

        $this->collect($found, $this->labelsAboveValues($grid, $page));

        foreach ($grid as $row) {
            $width = count($row);

            for ($i = 0; $i < $width; $i++) {
                $cell = $row[$i];

                if ($cell === '') {
                    continue;
                }

                $next = $row[$i + 1] ?? '';

                // Stacked labels against stacked values, zipped by position.
                if (str_contains($cell, "\n") && str_contains($next, "\n")) {
                    $labels = explode("\n", $cell);
                    $values = explode("\n", $next);

                    if (count($labels) === count($values)) {
                        foreach ($labels as $index => $label) {
                            $this->pair($found, $label, $values[$index], $page);
                        }

                        $i++;

                        continue;
                    }
                }

                // "No: 12307737" — the label and its value in one cell.
                if (preg_match('/^([^:\n]{2,40}):\s*(.+)$/su', $cell, $m)) {
                    $this->pair($found, $m[1], $m[2], $page);

                    continue;
                }

                if ($next !== '' && ! str_contains($next, "\n")) {
                    $this->pair($found, $cell, $next, $page);
                }
            }
        }

        return $found;
    }

    /**
     * Label and value pairs where the labels are a row and the values the row
     * beneath.
     *
     * MGF's orders are laid out this way and nothing else is:
     *
     *     PO NUMBER     ORDER DATE    PAGE #
     *     5100704585    04/27/2026    Page 1 of 4
     *
     * Read across, as the rest of these documents are, "PO NUMBER" pairs with
     * "ORDER DATE" and the order number is never found at all.
     *
     * A row qualifies as headings when two or more of its cells are words the
     * documents use as labels. One is not enough: a two-column grid reading
     * "Print date | July 1, 2026" is a label beside its value, and pairing it
     * downwards would take the next row's date as this row's.
     *
     * @param  array<int, array<int, string>>  $grid
     * @return array<string, array{value: string, confidence: float, page: int, label: string}>
     */
    private function labelsAboveValues(array $grid, int $page): array
    {
        $found = [];

        for ($r = 0; $r + 1 < count($grid); $r++) {
            $headings = $grid[$r];
            $values = $grid[$r + 1];

            $headingLike = 0;

            foreach ($headings as $index => $cell) {
                if ($cell === '' || ($values[$index] ?? '') === '') {
                    continue;
                }

                // A heading is a short phrase with no figure in it; the thing
                // under it has a figure. Both halves are required. Lane Bryant
                // prints detail rows whose labels sit above other labels — Cust
                // Long SKU over Prepack SKU — and reading those downwards pairs
                // one heading with another.
                $isHeading = $this->isKnownLabel($cell)
                    || (mb_strlen($cell) <= 40 && ! preg_match('/\d/', $cell));

                $isValue = preg_match('/\d/', $values[$index]) === 1
                    || mb_strlen($values[$index]) > 40;

                if ($isHeading && $isValue) {
                    $headingLike++;
                }
            }

            if ($headingLike < 2) {
                continue;
            }

            foreach ($headings as $index => $heading) {
                $value = $values[$index] ?? '';

                if ($heading === '' || $value === '') {
                    continue;
                }

                $this->pair($found, $heading, $value, $page);
            }
        }

        return $found;
    }

    /**
     * Label and value pairs out of the running text of a page.
     *
     * Weaker than the table reading and used after it, because a colon in prose
     * is not a label — "Note the two options on care labels:" is a sentence. The
     * value is therefore capped at one line and rejected if it reads like one.
     *
     * @return array<string, array{value: string, confidence: float, page: int, label: string}>
     */
    private function labelsFromText(string $text, int $page): array
    {
        $found = [];

        // Lines left in a contact block. Under "Ihr Ansprechpartner:" (your
        // contact), Strauss writes "Name: Erol" — a person, not the style.
        $contact = 0;

        foreach (preg_split('/\R/u', $text) ?: [] as $line) {
            $line = trim($line);

            if ($line === '' || mb_strlen($line) > 200) {
                continue;
            }

            if (preg_match('/^([^:]{3,40}):?$/u', $line, $heading) === 1
                && ($this->headerSynonyms['buyer_contact'] ?? []) !== []
                && in_array($this->flatten($heading[1]), $this->headerSynonyms['buyer_contact'], true)) {
                $contact = 6;

                continue;
            }

            $contact = max(0, $contact - 1);

            // Several pairs can share a line: "Incoterms: FCA DAC  Mode of Transp: AIR"
            if (preg_match_all('/([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 .\/#°()-]{1,38}):\s*([^:]{1,80}?)(?=\s{2,}[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 .\/#°()-]{1,38}:|$)/u', $line, $matches, PREG_SET_ORDER)) {
                foreach ($matches as $match) {
                    if ($contact > 0 && $this->flatten($match[1]) === 'name') {
                        $this->pair($found, 'contact', $match[2], $page);

                        continue;
                    }

                    $this->pair($found, $match[1], $match[2], $page);
                }
            }
        }

        return $found;
    }

    /**
     * Fields found by their shape rather than by a label beside them.
     *
     * Only for fields that carry a pattern, and only at a confidence that says
     * it was a guess. It runs after the label reading and never displaces it,
     * because a labelled value is evidence and a pattern is a hunch.
     *
     * @return array<string, array{value: string, confidence: float, page: int, label: string}>
     */
    private function byPattern(string $text, int $page): array
    {
        $found = [];

        foreach ($this->patterns as $key => $pattern) {
            if (@preg_match($pattern, $text, $m) !== 1) {
                continue;
            }

            $value = trim($m[1] ?? $m[0]);

            if ($value === '') {
                continue;
            }

            $normalised = $this->normalise($key, $value);

            if ($normalised === null) {
                continue;
            }

            $found[$key] = [
                'value' => $normalised,
                'confidence' => self::FROM_PATTERN,
                'page' => $page,
                'label' => 'Recognised by its shape, not by a label',
            ];
        }

        return $found;
    }

    /**
     * Record one label/value pair against the field it belongs to, if any.
     *
     * @param  array<string, array{value: string, confidence: float, page: int, label: string}>  $found
     */
    private function pair(array &$found, string $label, string $value, int $page): void
    {
        $value = trim($value);
        $label = trim($label);

        if ($value === '' || $label === '' || mb_strlen($value) > 300) {
            return;
        }

        // A value that is itself a label belongs to a heading row, not to data.
        // Some documents print a small summary table whose two rows are headings
        // and figures; read pairwise, its headings pair with each other.
        if (str_ends_with($value, ':') || $this->isKnownLabel($value)) {
            return;
        }

        // A value that is another label with its own value — BESTSELLER's
        // "Description" cell holds "Gauge: 12GG" — is that label's, not this one's.
        if (preg_match('/^([^:\n]{1,30}):\s*\S/u', $value, $m) === 1 && $this->isKnownLabel($m[1])) {
            return;
        }

        [$key, $confidence] = $this->matchLabel($label);

        if ($key === null) {
            return;
        }

        $value = $this->normalise($key, $value);

        // The label matched but the value cannot be what the field holds — a
        // quantity column whose cell reads "Purchase U.O.M.". Leaving it out
        // lets a later page, or a person, answer properly.
        if ($value === null || $value === '') {
            return;
        }

        if (in_array($key, ['style_name', 'style_details'], true) && in_array(mb_strtolower($value), $this->parties, true)) {
            return;
        }

        // Keep the better reading. Where two are equally sure, the first wins —
        // it is the earlier page, and these documents state a thing before they
        // repeat it.
        if (isset($found[$key]) && $found[$key]['confidence'] >= $confidence) {
            return;
        }

        $found[$key] = [
            'value' => $value,
            'confidence' => $confidence,
            'page' => $page,
            'label' => $label,
        ];
    }

    /**
     * Which field, if any, a buyer's label means.
     *
     * @param  'header'|'line'  $vocabulary  which of the two lists to search
     * @return array{0: ?string, 1: float}
     */
    private function matchLabel(string $label, string $vocabulary = 'header'): array
    {
        $needle = $this->flatten($label);

        if ($needle === '') {
            return [null, 0.0];
        }

        $contained = null;
        $synonyms = $vocabulary === 'line' ? $this->lineSynonyms : $this->headerSynonyms;

        // A label about money or cloth is never about the order's own facts, so
        // a one-word synonym inside it does not count: "Bank Name" is not the
        // style's name, and "Origin of Fabric" is not where the garment is made.
        // Nor does one inside a label joining two things: "Number & Name" is a
        // department's, not the style's.
        $elsewhere = preg_match('/\b(bank|banking|account|swift|iban|fabric|vendor|supplier|retail|ticket)\b|\s&\s/u', $needle) === 1;

        foreach ($synonyms as $key => $words) {
            foreach ($words as $word) {
                if ($needle === $word) {
                    return [$key, self::EXACT];
                }

                // "initial delivery date to forwarder" contains "delivery date".
                // Worth taking, worth flagging: the longest containing synonym
                // wins so a two-word match does not beat a five-word one.
                //
                // Only as whole words: "Portal date" does not contain "port".
                if (mb_strlen($word) < 4 || ! $this->holdsWords($needle, $word)) {
                    continue;
                }

                if ($elsewhere && ! str_contains($word, ' ')) {
                    continue;
                }

                if ($contained === null || mb_strlen($word) > $contained[2]) {
                    $contained = [$key, self::CONTAINED, mb_strlen($word)];
                }
            }
        }

        return $contained === null ? [null, 0.0] : [$contained[0], $contained[1]];
    }

    /** Does the phrase hold these words, as words and not inside longer ones? */
    private function holdsWords(string $phrase, string $words): bool
    {
        return preg_match('/(?<![\p{L}\p{N}])'.preg_quote($words, '/').'(?![\p{L}\p{N}])/u', $phrase) === 1;
    }

    /** Is this text one of the words the documents use as a heading? */
    private function isKnownLabel(string $text): bool
    {
        $needle = $this->flatten($text);

        if ($needle === '') {
            return false;
        }

        foreach ([$this->headerSynonyms, $this->lineSynonyms] as $vocabulary) {
            foreach ($vocabulary as $words) {
                if (in_array($needle, $words, true)) {
                    return true;
                }
            }
        }

        return false;
    }

    // ---------------------------------------------------------------- lines

    /**
     * The colour, size and quantity lines out of one table.
     *
     * @param  array<int, array<int, string>>  $grid
     * @return array<int, array<string, mixed>>
     */
    private function linesFromGrid(array $grid, int $page): array
    {
        $headerRow = $this->findHeaderRow($grid);

        if ($headerRow === null) {
            return [];
        }

        $header = $grid[$headerRow];
        $columns = $this->mapColumns($header);
        $sizeColumns = $this->sizeColumns($header);
        $table = $this->signature($columns, $sizeColumns);

        $columns = $this->realign($grid, $headerRow, $columns);

        // Sizes across the columns — BESTSELLER's summary, GMS's store matrix,
        // Beaumanoir's "Quantities by size". One row is one colour, and each
        // number under a size heading is its own line.
        //
        // What decides it is the absence of a quantity column, not the absence
        // of a size one: BESTSELLER heads its size columns with a spanning
        // "Size EU", which is a label over the sizes and not a column of them.
        // The same rule findHeaderRow used to decide this was a matrix: two or
        // more sizes across the columns, or a single one where the colour is
        // named. Kept in step with it — when the two disagreed, the header was
        // found and then the rows under it were thrown away.
        if (! isset($columns['line_quantity'])
            && (count($sizeColumns) >= 2
                || (count($sizeColumns) === 1 && isset($columns['line_colour'])))) {
            return $this->tag($this->linesFromSizeColumns($grid, $headerRow, $columns, $sizeColumns, $page), $table);
        }

        if (! isset($columns['line_quantity'])) {
            return [];
        }

        // Something to hang the quantity on: a colour, a size, or the
        // description MGF writes both of them into.
        if (! isset($columns['line_size'])
            && ! isset($columns['line_colour'])
            && ! isset($columns['_description'])) {
            return [];
        }

        // A table can restate its headings part-way down. MGF's VPO report puts
        // the order on one row — colour, and 1,771 under "Order Qty" — and then
        // heads a second table with the size breakdown that adds up to the same
        // 1,771. Read under the first heading, the breakdown's colour comes from
        // "Customer Long SKU" (reading "LINE# 002") and its quantity from
        // "ShipPack / Bundle" (reading 3).
        //
        // So the grid is read in sections, one per heading row, and the section
        // with the most lines is the one kept: a summary is always fewer rows
        // than the breakdown it summarises, and counting both would double the
        // order.
        $sections = [];
        $current = ['columns' => $columns, 'lines' => []];

        for ($r = $headerRow + 1; $r < count($grid); $r++) {
            $restated = $this->restatedHeader($grid, $r);

            if ($restated !== null) {
                $sections[] = $current;
                $current = ['columns' => $restated, 'lines' => []];

                continue;
            }

            $line = $this->lineFromRow($grid[$r], $current['columns'], $page);

            if ($line !== null) {
                $current['lines'][] = $line;
            }
        }

        $sections[] = $current;

        $lines = [];

        foreach ($sections as $section) {
            if (count($section['lines']) > count($lines)) {
                $lines = $section['lines'];
            }
        }

        return $this->tag($lines, $table);
    }

    /**
     * The column map of a row that is itself a heading, or null.
     *
     * Held to a higher bar than the heading at the top of a grid: a row this
     * far down is data until it proves otherwise, and a stray cell reading
     * "Size" is not proof. It has to name a quantity, name a colour or a size,
     * and carry enough recognised headings that the row cannot be a line.
     *
     * @param  array<int, array<int, string>>  $grid
     * @return array<string, int>|null
     */
    private function restatedHeader(array $grid, int $row): ?array
    {
        $columns = $this->mapColumns($grid[$row]);

        if (! isset($columns['line_quantity'])) {
            return null;
        }

        if (! isset($columns['line_size']) && ! isset($columns['line_colour'])) {
            return null;
        }

        if (count($columns) < 4) {
            return null;
        }

        // A heading names things; it does not count them. A row with numbers in
        // it is the order, not the headings over the order.
        foreach ($grid[$row] as $cell) {
            if ($this->number($cell) !== null) {
                return null;
            }
        }

        return $this->realign($grid, $row, $columns);
    }

    /**
     * Whether a line *below the first* in a heading cell is more heading.
     *
     * A second heading stacked in the same cell is short and names a thing:
     * "Article #", "Menge". A row glued on because the page began mid-table
     * reads like prose and runs long. Telling them apart by length and
     * punctuation is crude, and it is what the difference actually is.
     */
    private function couldBeHeading(string $part): bool
    {
        $part = trim($part);

        if ($part === '') {
            return false;
        }

        // A heading is not a sentence, and it is not a number.
        return mb_strlen($part) <= 28
            && ! str_contains($part, ',')
            && $this->number($part) === null;
    }

    /**
     * How many distinct sizes a cell names.
     *
     * "XL" is one. "S M L XL XXL" is five, and a line carrying five sizes is a
     * summary of five lines rather than a line.
     */
    private function countsSizes(string $text): int
    {
        // Not on a slash: "14/16" and "10/12" are one American size each, and
        // "S/M" is one size too. Only a space or a comma separates two.
        $words = preg_split('/[\s,]+/u', trim($text)) ?: [];
        $sizes = array_filter($words, fn ($w) => $w !== '' && $this->looksLikeSize($w));

        return count($sizes);
    }

    /**
     * What a matrix row is about, where no column was headed "colour".
     *
     * Everything left of the first size column is read, and the longest piece
     * of text that is not a number and not a total is taken: on BESTSELLER's
     * matrix that is "Walnut Detail:Melange", sitting under a heading that says
     * "Business Model". Longest rather than first, because the columns before
     * the sizes also carry short codes and model names, and the colour is the
     * one a person would read out.
     *
     * @param  array<int, string>  $row
     */
    private function subjectOf(array $row, int $firstSize): string
    {
        $best = '';

        for ($c = 0; $c < $firstSize; $c++) {
            $cell = trim((string) ($row[$c] ?? ''));

            if ($cell === '' || $this->number($cell) !== null || $this->looksLikeTotal($cell)) {
                continue;
            }

            if (mb_strlen($cell) > mb_strlen($best)) {
                $best = $cell;
            }
        }

        return $best;
    }

    /**
     * Put the column map back over the data where the two have drifted apart.
     *
     * The reading service sometimes returns a heading row with one cell more or
     * fewer than the rows beneath it — MGF's orders carry a "US CA" stacked
     * under Unit Retail, and every column after it lands one to the left of its
     * heading. Read as mapped, the quantity column holds "EA" and the order is
     * for nothing.
     *
     * The quantity is what settles it: it is the one column that must be a
     * number on every row. Whichever shift makes that true is the right one, and
     * where no shift does the mapping is left as it was.
     *
     * @param  array<int, array<int, string>>  $grid
     * @param  array<string, int>  $columns
     * @return array<string, int>
     */
    private function realign(array $grid, int $headerRow, array $columns): array
    {
        if (! isset($columns['line_quantity'])) {
            return $columns;
        }

        $rows = array_slice($grid, $headerRow + 1);

        if ($rows === []) {
            return $columns;
        }

        $best = 0;
        $bestScore = -1;

        // What is counted is rows that would become a line — a quantity and
        // something to put it against — not rows with a number in them. MGF's
        // table alternates a line with a note, and the notes carry a line cost
        // in the column the shifted quantity should be in: counting numbers
        // alone, the two alignments tie and the wrong one wins.
        $subject = $columns['line_colour'] ?? $columns['line_size'] ?? $columns['_description'] ?? null;

        // Only by one, and only sideways. A larger drift is not drift, it is a
        // table this was never going to read.
        foreach ([0, 1, -1] as $shift) {
            $index = $columns['line_quantity'] + $shift;
            $usable = 0;

            foreach ($rows as $row) {
                if ($this->number($row[$index] ?? null) === null) {
                    continue;
                }

                if ($subject !== null && trim($row[$subject + $shift] ?? '') === '') {
                    continue;
                }

                $usable++;
            }

            // A tie goes to no shift, which is why zero is tried first.
            if ($usable > $bestScore) {
                $best = $shift;
                $bestScore = $usable;
            }
        }

        if ($best === 0) {
            return $columns;
        }

        return array_map(fn (int $index) => $index + $best, $columns);
    }

    /**
     * Which table a line came out of.
     *
     * The columns it has, not the page it is on and not its heading word for
     * word. One buyer's lines run across four pages; another repeats the same
     * table once per store; Lane Bryant breaks its five sizes across five little
     * grids whose heading row the reading service only recognised on the first.
     * All of those are one table in the only sense that matters — they describe
     * the same thing the same way — and the columns are what say so.
     *
     * The sizes are part of it, so that a packing ratio headed XS S M L is not
     * merged with a production total headed XXS XS S M L XL.
     *
     * @param  array<string, int>  $columns
     * @param  array<int, string>  $sizeColumns
     */
    private function signature(array $columns, array $sizeColumns): string
    {
        $keys = array_keys($columns);
        sort($keys);

        $sizes = array_map(fn ($s) => $this->flatten($s), array_values($sizeColumns));
        sort($sizes);

        return implode(',', $keys).'#'.implode(',', $sizes);
    }

    /**
     * @param  array<int, array<string, mixed>>  $lines
     * @return array<int, array<string, mixed>>
     */
    private function tag(array $lines, string $table): array
    {
        return array_map(fn ($line) => $line + ['_table' => $table], $lines);
    }

    /**
     * @param  array<int, array<int, string>>  $grid
     * @param  array<string, int>  $columns
     * @param  array<int, string>  $sizeColumns  column index => size label
     * @return array<int, array<string, mixed>>
     */
    private function linesFromSizeColumns(array $grid, int $headerRow, array $columns, array $sizeColumns, int $page): array
    {
        $lines = [];

        $firstSize = min(array_keys($sizeColumns));

        for ($r = $headerRow + 1; $r < count($grid); $r++) {
            $row = $grid[$r];

            $colour = isset($columns['line_colour'])
                ? $this->cell($row, $columns['line_colour'])
                : $this->subjectOf($row, $firstSize);

            // A row with no colour is a total, a store heading or a blank. The
            // matrix documents are full of all three.
            if ($colour === '' || $this->looksLikeTotal($colour)) {
                continue;
            }

            foreach ($sizeColumns as $index => $size) {
                $quantity = $this->number($row[$index] ?? null);

                if ($quantity === null || $quantity <= 0) {
                    continue;
                }

                $lines[] = array_filter([
                    'colour_text' => $colour,
                    'colour_code' => $this->cell($row, $columns['line_colour_code'] ?? null) ?: null,
                    'size_text' => $size,
                    'quantity' => $quantity,
                    'unit_price' => $this->number($this->cell($row, $columns['line_unit_price'] ?? null)),
                    'destination' => $this->cell($row, $columns['line_destination'] ?? null) ?: null,
                    'source_page' => $page,
                    'confidence' => self::FROM_TABLE,
                ], fn ($v) => $v !== null && $v !== '');
            }
        }

        return $lines;
    }

    /**
     * @param  array<int, string>  $row
     * @param  array<string, int>  $columns
     * @return array<string, mixed>|null
     */
    private function lineFromRow(array $row, array $columns, int $page): ?array
    {
        $quantity = $this->number($this->cell($row, $columns['line_quantity'] ?? null));

        if ($quantity === null || $quantity <= 0) {
            return null;
        }

        $colour = $this->cell($row, $columns['line_colour'] ?? null);
        $size = $this->cell($row, $columns['line_size'] ?? null);
        $colourCode = $this->cell($row, $columns['line_colour_code'] ?? null);

        // Beaumanoir heads one column "Colour code / Colour / Supplier's colour
        // reference" and writes all three into it: "3298 VETIVER VERT KAKI".
        // Read as a code alone the line has no colour and is thrown away, so the
        // code stands in as the colour and the reviewer separates them.
        if ($colour === '' && $colourCode !== '') {
            $colour = $colourCode;
        }

        // Neither named, but both written into a description. Dug out rather
        // than left behind: without them the line cannot be knitted, and a
        // merchandiser retyping five sizes off a PDF is what this exists to
        // stop. What is found here is a reading of prose, so the line says so.
        $description = $this->cell($row, $columns['_description'] ?? null);

        if ($description !== '') {
            $size = $size !== '' ? $size : ($this->sizeWithin($description) ?? '');
            $colour = $colour !== '' ? $colour : ($this->colourWithin($description) ?? '');
        }

        if ($colour === '' && $size === '') {
            return null;
        }

        if ($this->looksLikeTotal($colour) || $this->looksLikeTotal($size)) {
            return null;
        }

        // A row with no colour whose size is not a size.
        //
        // Lane Bryant prints five detail rows under each line — Style
        // Description, Cust Short SKU, Prepack SKU — laid out in the same
        // columns, so the size column holds "Color Code" and the quantity column
        // holds a colour code. Read as lines they add five inventions to an
        // order of five real ones. Where a colour is present the size is given
        // the benefit of the doubt, since a buyer may write one this has never
        // seen.
        if ($colour === '' && $size !== '' && ! $this->looksLikeSize($size)) {
            return null;
        }

        return array_filter([
            'line_ref' => $this->cell($row, $columns['line_ref'] ?? null) ?: null,
            'style_no' => $this->cell($row, $columns['_style'] ?? null) ?: null,
            'colour_text' => $colour ?: null,
            'colour_code' => $colourCode ?: null,
            'size_text' => $size ?: null,
            'quantity' => $quantity,
            'unit_price' => $this->number($this->cell($row, $columns['line_unit_price'] ?? null)),
            'ean_code' => $this->digits($this->cell($row, $columns['line_barcode'] ?? null)),
            'sku_code' => $this->cell($row, $columns['line_sku'] ?? null) ?: null,
            'destination' => $this->cell($row, $columns['line_destination'] ?? null) ?: null,
            'pack_qty' => $this->number($this->cell($row, $columns['line_pack_qty'] ?? null)),
            'box_count' => $this->number($this->cell($row, $columns['line_box_count'] ?? null)),
            'line_amount' => $this->number($this->cell($row, $columns['line_amount'] ?? null)),
            'source_page' => $page,
            'confidence' => self::FROM_TABLE,
        ], fn ($v) => $v !== null && $v !== '');
    }

    /**
     * The size inside a description.
     *
     * MGF writes "33901 XS / BULK" and Lane Bryant "10/12". Both are sizes said
     * plainly enough to find, among words that are not sizes.
     */
    private function sizeWithin(string $description): ?string
    {
        foreach (preg_split('/[\s\/,()]+/u', $description) ?: [] as $token) {
            $token = trim($token);

            if ($token === '') {
                continue;
            }

            $flat = mb_strtolower($token);

            if (in_array($flat, self::SIZE_WORDS, true)) {
                return mb_strtoupper($token);
            }

            if (isset(self::SIZE_WORDS_SPELLED[$flat])) {
                return self::SIZE_WORDS_SPELLED[$flat];
            }
        }

        // A numbered size range, which is how the plus-size buyers write it.
        if (preg_match('#\b(\d{1,2}\s*/\s*\d{1,2})\b#', $description, $m)) {
            return preg_replace('/\s+/', '', $m[1]);
        }

        return null;
    }

    /**
     * The colour inside a description.
     *
     * MGF's reads "Add / Z2ZUO Pure Black 2ZUO". The words are there among the
     * codes, and the codes are what tells them apart: a colour is words, a code
     * has a digit in it. What survives is "Pure Black".
     */
    private function colourWithin(string $description): ?string
    {
        $first = trim(explode("\n", $description)[0]);

        if ($first === '') {
            return null;
        }

        $words = [];

        foreach (preg_split('/[\s\/,]+/u', $first) ?: [] as $token) {
            $token = trim($token);
            $flat = mb_strtolower($token);

            if ($token === '' || mb_strlen($token) < 3) {
                continue;
            }

            // A code, not a word: it has a digit in it.
            if (preg_match('/\d/', $token)) {
                continue;
            }

            // The scaffolding these descriptions are built from.
            if (in_array($flat, ['add', 'bulk', 'the', 'and', 'app', 'set'], true)) {
                continue;
            }

            if (in_array($flat, self::SIZE_WORDS, true)) {
                continue;
            }

            $words[] = $token;
        }

        return $words === [] ? null : implode(' ', array_slice($words, 0, 4));
    }

    /**
     * The row that names the columns.
     *
     * Usually the first, but not always: several of these documents repeat the
     * order number above the table, and one buyer's table starts with a sentence
     * spanning every column.
     *
     * @param  array<int, array<int, string>>  $grid
     */
    private function findHeaderRow(array $grid): ?int
    {
        $limit = min(count($grid), 4);

        for ($r = 0; $r < $limit; $r++) {
            $columns = $this->mapColumns($grid[$r]);
            $sizes = $this->sizeColumns($grid[$r]);

            $hasQuantity = isset($columns['line_quantity']);
            // MGF names neither the colour nor the size: both are inside a
            // description that reads "Add / Z2ZUO Pure Black 2ZUO / 33901 XS /
            // BULK". A table with a quantity and a description is still a table
            // of lines, and the two are dug out of the description below.
            $hasSubject = isset($columns['line_size'])
                || isset($columns['line_colour'])
                || isset($columns['_description']);

            if ($hasQuantity && $hasSubject) {
                return $r;
            }

            // The size-per-column shape has no quantity heading at all: the
            // headings are the sizes and the numbers beneath them are the
            // quantities.
            //
            // Nor does it always head the colour. BESTSELLER's matrix runs
            // "Length | Business Model | Size EU | XS | S | M | L | XL", and
            // the colour sits under Business Model without ever being named —
            // so requiring a colour heading threw the whole order away. What
            // makes this a table of lines is the row of sizes; the colour is
            // read off the row below.
            //
            // Two or more size headings are unmistakable. One is not: a sample
            // order is broken into a little matrix per delivery, each a single
            // size — "Length | Color + variant name | Size EU | S | 5 boxes" —
            // and there a named colour is what says this is an order and not a
            // stray column that happens to read like a size.
            if (! $hasQuantity
                && (count($sizes) >= 2
                    || (count($sizes) === 1 && isset($columns['line_colour'])))) {
                return $r;
            }
        }

        return null;
    }

    /**
     * Which of the line fields each column holds.
     *
     * @param  array<int, string>  $header
     * @return array<string, int>
     */
    private function mapColumns(array $header): array
    {
        $columns = [];
        $certainty = [];

        foreach ($header as $index => $cell) {
            if ($cell === '') {
                continue;
            }

            // A heading cell can carry several words — MGF writes "Line" above
            // "Article #" in one cell.
            $parts = preg_split('/\R/u', $cell) ?: [$cell];

            // Two headings run together in one cell, over two columns of data.
            // Strauss writes "Menge Einzelpreis" — quantity then price — above
            // columns that are still separate underneath, and read as one cell
            // the whole table is missed. Only where the next column's heading is
            // not itself a line field, since that would mean the columns really
            // are where they say they are.
            $spread = $this->splitHeading($cell);

            if ($spread !== null
                && array_key_exists($index + 1, $header)
                && ! $this->headsALineField($header[$index + 1])) {
                [$here, $next] = $spread;

                // Never over a column that named itself outright. Lane Bryant
                // heads a column "Color" and a later one "Color Total", and the
                // colour belongs to the first.
                foreach ([$here => $index, $next => $index + 1] as $key => $at) {
                    if (! isset($columns[$key]) || $certainty[$key] < self::CONTAINED) {
                        $columns[$key] = $at;
                        $certainty[$key] = self::CONTAINED;
                    }
                }

                continue;
            }

            foreach ($parts as $at => $part) {
                // The first line of a heading cell is the heading, however long
                // it runs: Beaumanoir's is "Product Description Supplier
                // reference Code and package description".
                //
                // What comes after it is either more heading — MGF stacks
                // "Line" over "Article #" — or the first row of data, glued on
                // where a page begins mid-table. Strauss's "Bezeichnung"
                // arrives as "Bezeichnung / e.s. Knitted hoody, / bark melange,
                // size S"; matched line by line, "bark melange, size S"
                // contains "size" and takes the size column off the
                // description, and every row beneath is thrown away for having
                // a size that is not one. Four of that order's eight pages went
                // that way.
                if ($at > 0 && ! $this->couldBeHeading($part)) {
                    continue;
                }

                [$key, $confidence] = $this->matchLabel($part, 'line');

                if ($key === null) {
                    continue;
                }

                // A heading that says the word exactly beats one that merely
                // contains it: CELIO's BOX BARCODE contains "barcode", and
                // taking it would put the carton's number on the garment.
                // Between two equally certain headings the leftmost wins, since
                // UNIT PRICE comes before TOTAL AMOUNT and only the first is the
                // price of one piece.
                if (! isset($columns[$key]) || $confidence > $certainty[$key]) {
                    $columns[$key] = $index;
                    $certainty[$key] = $confidence;
                }
            }

            if ($this->flatten($cell) === 'line' || $this->flatten($cell) === 'pos') {
                $columns['line_ref'] = $index;
            }

            // Two headings that belong to the order rather than to a line, but
            // are useful where they head a line table's column. Read from the
            // first line for the same reason as above: what follows it is the
            // row that got glued on, not more of the heading.
            [$key, $confidence] = $this->matchLabel($parts[0] ?? $cell);

            if ($confidence >= self::EXACT) {
                // CELIO, MGF and Lane Bryant all put the style in the line table
                // rather than in the header, and a document that never labels
                // its style still states it on every line.
                if ($key === 'style_no' && ! isset($columns['_style'])) {
                    $columns['_style'] = $index;
                }

                // The column MGF hides the colour and the size in.
                if ($key === 'style_name' && ! isset($columns['_description'])) {
                    $columns['_description'] = $index;
                }
            }
        }

        return $columns;
    }

    /**
     * Two line fields named in one heading cell, in the order they are named.
     *
     * @return array{0: string, 1: string}|null
     */
    private function splitHeading(string $cell): ?array
    {
        $flat = $this->flatten($cell);

        if ($flat === '' || ! str_contains($flat, ' ')) {
            return null;
        }

        $at = [];

        foreach ($this->lineSynonyms as $key => $words) {
            foreach ($words as $word) {
                $position = mb_strpos($flat, $word);

                // Whole words only: "menge" inside "mengen" is not a heading.
                if ($position === false || mb_strlen($word) < 4) {
                    continue;
                }

                if (! isset($at[$key]) || $position < $at[$key]) {
                    $at[$key] = $position;
                }
            }
        }

        if (count($at) !== 2) {
            return null;
        }

        asort($at);
        $keys = array_keys($at);

        // Two headings, side by side, not one word sitting inside another. Where
        // both were found at the same place the cell names one thing twice.
        if ($at[$keys[0]] === $at[$keys[1]]) {
            return null;
        }

        return $keys;
    }

    private function headsALineField(string $cell): bool
    {
        if (trim($cell) === '') {
            return false;
        }

        [$key] = $this->matchLabel($cell, 'line');

        return $key !== null;
    }

    /**
     * Columns whose heading is a size rather than a field.
     *
     * @param  array<int, string>  $header
     * @return array<int, string>  column index => the size as written
     */
    private function sizeColumns(array $header): array
    {
        $sizes = [];

        foreach ($header as $index => $cell) {
            $flat = $this->flatten($cell);

            if ($flat !== '' && in_array($flat, self::SIZE_WORDS, true)) {
                $sizes[$index] = trim($cell);
            }
        }

        if (count($sizes) < 2) {
            return $sizes;
        }

        // A column sitting inside the run of sizes whose heading is not one.
        //
        // In the BESTSELLER order on file the reading service turned the L
        // column's heading into "J", between M and XL. Dropping it dropped 146
        // of the order's 960 pieces, and the only sign was a total that did not
        // add up. The column is kept with the heading as the document has it, so
        // the quantity survives and the reviewer corrects one word — which is
        // the correction the review screen exists to make.
        $first = min(array_keys($sizes));
        $last = max(array_keys($sizes));

        for ($index = $first + 1; $index < $last; $index++) {
            $cell = trim($header[$index] ?? '');

            if ($cell === '' || isset($sizes[$index])) {
                continue;
            }

            // Short, and not a heading we recognise as meaning something else.
            if (mb_strlen($cell) <= 4 && ! $this->isKnownLabel($cell)) {
                $sizes[$index] = $cell;
            }
        }

        ksort($sizes);

        return $sizes;
    }

    // ---------------------------------------------------------------- filling the gaps

    /**
     * What the lines can tell the header.
     *
     * A document that never labels its unit price still states it on every line,
     * and a total quantity is the sum of the lines whether it was printed or
     * not. Both come back at a lower confidence, because we worked them out.
     *
     * @param  array<int, array<string, mixed>>  $lines
     * @return array<string, array{value: string, confidence: float, page: int, label: string}>
     */
    private function fromLines(array $lines): array
    {
        if ($lines === []) {
            return [];
        }

        $found = [];

        $total = array_sum(array_map(fn ($l) => (float) ($l['quantity'] ?? 0), $lines));

        if ($total > 0) {
            $found['order_qty'] = [
                'value' => rtrim(rtrim(number_format($total, 2, '.', ''), '0'), '.'),
                'confidence' => self::DERIVED,
                'page' => (int) ($lines[0]['source_page'] ?? 1),
                'label' => 'Added up from the lines',
            ];
        }

        // The lines that check out against their own totals, where there are
        // any: a price the document's arithmetic confirms beats one read from a
        // column that may have drifted.
        $sound = array_filter($lines, fn ($l) => ($l['price_agrees'] ?? null) === true);
        $from = $sound !== [] ? $sound : $lines;

        $prices = array_filter(
            array_map(fn ($l) => $l['unit_price'] ?? null, $from),
            fn ($p) => $p !== null && (float) $p > 0
        );

        if ($prices !== []) {
            $counts = array_count_values(array_map(fn ($p) => (string) $p, $prices));
            arsort($counts);

            $price = (string) array_key_first($counts);
            $agreeing = $counts[$price];
            $unanimous = $agreeing === count($prices);

            // A price most of the lines agree on is the order's price. Where
            // they are evenly split it is a mixed order, and picking one of them
            // would be inventing a fact.
            if ($unanimous || $agreeing / count($prices) >= 0.6) {
                $found['unit_price'] = [
                    'value' => $price,
                    'confidence' => self::DERIVED,
                    'page' => (int) ($lines[0]['source_page'] ?? 1),
                    'label' => $unanimous
                        ? ($sound !== [] && count($sound) < count($lines)
                            ? sprintf('Agreed with the line totals on %d lines', count($sound))
                            : 'The same on every line')
                        : sprintf('The price on %d of the %d lines', $agreeing, count($prices)),
                ];
            }
        }

        return $found;
    }

    /**
     * Which lines can be believed about their price.
     *
     * A purchase order states the price and the amount, and the amount is the
     * price times the quantity. Where the three agree the line is sound. Where
     * they do not, something has been read out of the wrong column and there is
     * no way to tell which of the two figures is the wrong one — so the line is
     * marked rather than corrected, and the order's price is taken from the
     * lines that do agree.
     *
     * CELIO's order is why. Its table runs across two pages and the heading row
     * on the second is one cell narrower, so every column after it lands one
     * place out: five lines read 6.89 and two read 29.99, which is the retail
     * price in euros. Overwriting the odd two with 179.14 ÷ 26 would have been
     * right for the price and wrong in principle — the same arithmetic on the
     * drifted rows divides the price by the quantity and yields 0.07.
     *
     * @param  array<int, array<string, mixed>>  $lines
     * @return array<int, array<string, mixed>>
     */
    private function reconcilePrices(array $lines): array
    {
        return array_map(function (array $line) {
            $quantity = (float) ($line['quantity'] ?? 0);
            $amount = $line['line_amount'] ?? null;
            $stated = $line['unit_price'] ?? null;

            if ($amount === null || $stated === null || $quantity <= 0) {
                return $line;
            }

            $implied = (float) $amount / $quantity;

            // A hundredth either way is the document rounding its own total.
            $line['price_agrees'] = abs((float) $stated - $implied) <= 0.01;

            return $line;
        }, $lines);
    }

    /**
     * The style, where the document puts it in a table rather than in a heading.
     *
     * Worth more than a label match that merely contained the word, which is how
     * CELIO's "URL link of style" stops winning the field. Taken only when every
     * line agrees: a document with two styles in it has no single style, and
     * choosing one of them would be inventing a fact.
     *
     * @param  array<int, array<string, mixed>>  $lines
     * @return array<string, array{value: string, confidence: float, page: int, label: string}>
     */
    private function styleFromLines(array $lines): array
    {
        $styles = array_values(array_unique(array_filter(
            array_map(fn ($l) => $l['style_no'] ?? null, $lines)
        )));

        // Several styles in one order — KARIBAN orders PK903 and PK910 on one
        // sheet. Named together, so nobody takes the order for one style;
        // each becomes its own row where the order is put on the schedule.
        if (count($styles) > 1 && count($styles) <= 6) {
            return ['style_no' => [
                'value' => implode(' / ', array_map('strval', $styles)),
                'confidence' => self::DERIVED,
                'page' => (int) ($lines[0]['source_page'] ?? 1),
                'label' => count($styles).' styles in the line table',
            ]];
        }

        if (count($styles) !== 1) {
            return [];
        }

        return ['style_no' => [
            'value' => (string) $styles[0],
            'confidence' => self::FROM_TABLE,
            'page' => (int) ($lines[0]['source_page'] ?? 1),
            'label' => 'The style column of the line table',
        ]];
    }

    /**
     * @param  array<string, array{value: string, confidence: float, page: int, label: string}>  $into
     * @param  array<string, array{value: string, confidence: float, page: int, label: string}>  $from
     */
    private function collect(array &$into, array $from): void
    {
        foreach ($from as $key => $reading) {
            if (! isset($into[$key]) || $into[$key]['confidence'] < $reading['confidence']) {
                $into[$key] = $reading;
            }
        }
    }

    /**
     * One document, one set of lines.
     *
     * A purchase order prints its colours and sizes more than once. BESTSELLER's
     * runs to nine pages and states them three ways: how each assortment is
     * packed into a box (2 small, 4 medium, 4 large, 2 extra large — twelve to a
     * carton), how many boxes go to each country, and finally SUMMING UP THE
     * PRODUCTION, which is the order. All three are size-by-colour tables and
     * all three read cleanly. Taken together they would triple the order.
     *
     * So one is chosen. The order states how many pieces it is for, and the
     * table that adds up to that number is the one that means it. Where nothing
     * adds up — because the total was not stated, or was misread — the largest
     * is taken, since a packing ratio is always smaller than the thing packed,
     * and the disagreement is reported for a person to settle.
     *
     * Tables are grouped by their heading rather than by where they appear: one
     * buyer's lines run across four pages, another repeats the same table once
     * per store, and both are one table in every sense that matters here.
     *
     * @param  array<int, array<string, mixed>>  $lines
     * @return array<int, array<string, mixed>>
     */
    private function chooseOneTable(array $lines, ?string $statedTotal): array
    {
        $groups = [];

        foreach ($lines as $line) {
            $groups[$line['_table'] ?? ''][] = $line;
        }

        if (count($groups) <= 1) {
            return array_map(fn ($l) => $this->withoutInternals($l), $lines);
        }

        // Two tables that never appear on the same page are one table carried
        // across pages, not two accounts of the same order.
        //
        // Strauss runs its order over eight pages, and the reading service
        // glues the first row into the heading on the pages that begin
        // mid-table — so those pages lose the "Pos." column and read as a
        // different shape. Treated as rivals, the four pages that kept their
        // heading were thrown away and half the order with them.
        //
        // Rivals sit together: Lane Bryant prints the summary and the size
        // breakdown on one page, and BESTSELLER its three matrices on one.
        if (! $this->groupsShareAPage($groups)) {
            return array_map(fn ($l) => $this->withoutInternals($l), $lines);
        }

        $stated = $statedTotal === null ? null : (float) preg_replace('/[^\d.]/', '', $statedTotal);

        $agreeing = [];
        $best = null;
        $bestTotal = -1.0;

        foreach ($groups as $group) {
            $total = array_sum(array_map(fn ($l) => (float) ($l['quantity'] ?? 0), $group));

            if ($stated !== null && $stated > 0 && abs($total - $stated) < 0.5) {
                $agreeing[] = $group;
            }

            if ($total > $bestTotal) {
                $best = $group;
                $bestTotal = $total;
            }
        }

        // Where two tables both add up to the order, the longer one is the one
        // worth having. Lane Bryant prints its order twice — once as a single
        // line of 1,575 pieces and once broken into five sizes — and only the
        // second can be knitted.
        if ($agreeing !== []) {
            usort($agreeing, fn ($a, $b) => count($b) <=> count($a));

            $best = $agreeing[0];
        }

        return array_map(fn ($l) => $this->withoutInternals($l), $best ?? []);
    }

    /**
     * Whether any two of these tables were read off the same page.
     *
     * @param  array<string, array<int, array<string, mixed>>>  $groups
     */
    private function groupsShareAPage(array $groups): bool
    {
        $seen = [];

        foreach ($groups as $group) {
            $pages = array_unique(array_map(fn ($l) => $l['source_page'] ?? 0, $group));

            foreach ($pages as $page) {
                if (isset($seen[$page])) {
                    return true;
                }
            }

            foreach ($pages as $page) {
                $seen[$page] = true;
            }
        }

        return false;
    }

    /**
     * @param  array<string, mixed>  $line
     * @return array<string, mixed>
     */
    private function withoutInternals(array $line): array
    {
        unset($line['_table']);

        return $line;
    }

    /**
     * The same line read twice.
     *
     * Several of these documents print their lines once in the body and again in
     * a summary, and a 27-page order repeats its heading on every page. A line
     * is the same line if its colour, size and destination agree.
     *
     * @param  array<int, array<string, mixed>>  $lines
     * @return array<int, array<string, mixed>>
     */
    private function dropDuplicateLines(array $lines): array
    {
        $seen = [];
        $kept = [];

        foreach ($lines as $line) {
            $key = implode('|', [
                // Within a table, not across them. Two tables describing the
                // same order have the same lines by definition, and dropping
                // one's as the other's duplicates leaves both incomplete —
                // which is how the fuller of the two came to lose.
                (string) ($line['_table'] ?? ''),
                $this->flatten((string) ($line['colour_text'] ?? '')),
                $this->flatten((string) ($line['size_text'] ?? '')),
                $this->flatten((string) ($line['destination'] ?? '')),
                (string) ($line['quantity'] ?? ''),
                (string) ($line['ean_code'] ?? ''),
            ]);

            if (isset($seen[$key])) {
                continue;
            }

            $seen[$key] = true;
            $kept[] = $line;
        }

        return $kept;
    }

    // ---------------------------------------------------------------- values

    /** A label reduced to the form the synonyms are written in. */
    private function flatten(string $text): string
    {
        $text = mb_strtolower(trim($text));
        $text = preg_replace('/[.:#°*]+/u', '', $text) ?? $text;
        $text = preg_replace('/\s+/u', ' ', $text) ?? $text;

        return trim($text);
    }

    private function cell(array $row, ?int $index): string
    {
        if ($index === null) {
            return '';
        }

        return trim($row[$index] ?? '');
    }

    /**
     * A number as these documents write it.
     *
     * Both conventions appear, sometimes in one file: CELIO's OCR gives
     * "1.970,54" and "29.99" on the same line. The rule that settles it is which
     * separator comes last — that one is the decimal point.
     */
    private function number(?string $text): ?float
    {
        if ($text === null) {
            return null;
        }

        // Strip a currency and anything else that is not part of the figure.
        $text = preg_replace('/[^\d,.\-]/u', '', $text) ?? '';

        if ($text === '' || ! preg_match('/\d/', $text)) {
            return null;
        }

        $lastComma = strrpos($text, ',');
        $lastDot = strrpos($text, '.');

        if ($lastComma !== false && $lastDot !== false) {
            // strtr, not str_replace with arrays: str_replace runs its
            // replacements one after another, so turning ',' into '.' and then
            // '.' into nothing left "7.703,02" as "770302" — a purchase order
            // for seven thousand read as one for three quarters of a million.
            // strtr scans the string once and replaces each character where it
            // stands.
            $text = $lastComma > $lastDot
                ? strtr($text, [',' => '.', '.' => ''])         // 1.970,54
                : str_replace(',', '', $text);                  // 1,970.54
        } elseif ($lastComma !== false) {
            // A lone comma is a decimal point where it leaves two digits behind
            // it — 13,10 — and a thousands separator otherwise: 1,118.
            $text = preg_match('/,\d{1,2}$/', $text)
                ? str_replace(',', '.', $text)
                : str_replace(',', '', $text);
        } elseif ($lastDot !== false && preg_match('/^\d{1,3}(\.\d{3})+$/', $text)) {
            // A lone full stop with exactly three digits after it, in a number
            // grouped that way throughout, is how CELIO writes a thousand:
            // 1.118 pieces, not one and an eighth. Read as a decimal it turned
            // an order for eleven hundred garments into an order for one.
            $text = str_replace('.', '', $text);
        }

        return is_numeric($text) ? (float) $text : null;
    }

    private function digits(string $text): ?string
    {
        $digits = preg_replace('/\D+/', '', $text) ?? '';

        return strlen($digits) >= 8 ? $digits : null;
    }

    /**
     * Does this read as a size?
     *
     * A named one (XL), a spelled one (LARGE), a numbered one (38), a range
     * (10/12), or something short enough to be a size this has not met. Not a
     * phrase: sizes are terse, and "Prepack Code" is a heading that landed in
     * the size column.
     */
    private function looksLikeSize(string $text): bool
    {
        $flat = $this->flatten($text);

        if ($flat === '') {
            return false;
        }

        if (in_array($flat, self::SIZE_WORDS, true) || isset(self::SIZE_WORDS_SPELLED[$flat])) {
            return true;
        }

        if (preg_match('#^\d{1,3}\s*[/-]?\s*\d{0,3}$#', $flat)) {
            return true;
        }

        return mb_strlen($flat) <= 6 && ! str_contains($flat, ' ');
    }

    /** Total rows are printed like data and must not be read as data. */
    private function looksLikeTotal(string $text): bool
    {
        $flat = $this->flatten($text);

        foreach (['total', 'sum', 'gesamt', 'summe', 'grand total', 'order total'] as $word) {
            if (str_starts_with($flat, $word)) {
                return true;
            }
        }

        return false;
    }

    /** A value put into the shape its field is stored in. */
    /**
     * The value as the catalogue says the field holds it — or nothing.
     *
     * A field declared to hold a number holds a number. When the reading is
     * prose, the honest answer is that the field was not found: showing
     * "Middle man Fee" as the order quantity is worse than showing nothing,
     * because a merchandiser scanning a full-looking form confirms it, while an
     * empty box asks to be filled in.
     *
     * Returns null where the reading cannot be what the field is for.
     */
    private function normalise(string $key, string $value): ?string
    {
        $value = trim(preg_replace('/\s+/u', ' ', $value) ?? $value);

        if ($value === '') {
            return null;
        }

        return match ($this->types[$key] ?? 'text') {
            'date' => Dates::toIso($value, $this->dayFirst),

            'number', 'money' => (function () use ($value) {
                $number = $this->number($value);

                if ($number === null) {
                    return null;
                }

                return rtrim(rtrim(number_format($number, 4, '.', ''), '0'), '.');
            })(),

            default => $this->normaliseText($key, $value),
        };
    }

    /**
     * The few text fields that are not free text.
     *
     * A currency is a three-letter code. Documents print it beside the amount
     * — "32.349,20 USD" — and the code is the part that means anything, so it
     * is taken out rather than the whole string kept.
     */
    private function normaliseText(string $key, string $value): ?string
    {
        if ($key !== 'currency') {
            return $this->checkText($key, $value);
        }

        if (preg_match('/(?<![A-Z])(USD|EUR|GBP|BDT|CHF|JPY|CNY|SEK|DKK|NOK|CAD|AUD|PLN|CZK|HKD|SGD)(?![A-Z])/u', mb_strtoupper($value), $m) === 1) {
            return $m[1];
        }

        // A bare three-letter word on its own is taken as the code; anything
        // longer is a sentence that happens to sit in the currency column.
        return preg_match('/^[A-Za-z]{3}$/u', $value) === 1 ? mb_strtoupper($value) : null;
    }
    /**
     * Words that head a column of a line table, and are therefore never a style.
     * GMS heads its table "STORE DESCR. DISPO COLOR/DESCR", and DISPO sat
     * beside "ARTICLE NO." closely enough to be read as the article.
     */
    private const NOT_A_STYLE = ['dispo', 'descr', 'description', 'color', 'colour', 'size', 'sizes', 'qty', 'quantity', 'total', 'price', 'store', 'name', 'n/a', 'na', 'tbc', 'tba'];

    /** How each country is written in full, from the codes these documents use. */
    private const COUNTRIES = [
        'BD' => 'BANGLADESH', 'CN' => 'CHINA', 'IN' => 'INDIA', 'PK' => 'PAKISTAN', 'VN' => 'VIETNAM',
        'KH' => 'CAMBODIA', 'TR' => 'TURKEY', 'LK' => 'SRI LANKA', 'MM' => 'MYANMAR', 'ID' => 'INDONESIA',
    ];

    /**
     * What a text field's value has to look like to be that field at all.
     *
     * Each rule here is a reading that came back wrong from a real order:
     * a bank as the style name, a row of store numbers as the brand, a
     * barcode as the product category, a description of the goods as the
     * shipping mode. A wrong value in a full-looking form gets confirmed;
     * an empty box gets filled in.
     */
    private function checkText(string $key, string $value): ?string
    {
        // A block that names its parts — "ID: 36015488 NAME: MGF/BEST WOOL
        // SWEATERS LTD ADDRESS: JARUN…" — means the part after NAME.
        if (in_array($key, ['factory', 'destination', 'buyer_contact', 'brand', 'style_name'], true)) {
            $part = '(?:ADDRESS|TELEPHONE|PHONE|TEL|FAX|E-?MAIL(?: ADDRESS)?|ID|NAME|CONTACT|COUNTRY|CITY|ZIP|ATTN|PURCHASER|CARE LABEL|NUMBER & NAME)\s*:';

            if (preg_match('/\bNAME\s*:\s*(.+?)(?=\s+'.$part.'|$)/u', $value, $m) === 1) {
                $value = trim($m[1]);
            } else {
                $value = trim(preg_replace('/\s+'.$part.'.*$/u', '', $value) ?? $value);
            }

            if ($value === '' || preg_match('/^[A-Z][A-Za-z &#\/.-]{0,24}:/u', $value) === 1) {
                return null;
            }
        }

        return match ($key) {
            // A style name is the garment's, never a company's.
            'style_name', 'style_details' => preg_match('/\p{L}{2}/u', $value) === 1
                && preg_match('/\b(LLC|LTD|LIMITED|INC|GMBH|CORP|BANK|BANKING|SOURCING|S\.A\.)\b/iu', $value) !== 1
                ? $value : null,

            // Store codes and "See Tech Pack" are not a brand.
            'brand', 'product_category' => preg_match('/\p{L}{2}/u', $value) === 1
                && preg_match('/^see\b/iu', $value) !== 1
                ? $value : null,

            'style_no' => in_array(mb_strtolower($value), self::NOT_A_STYLE, true) || mb_strlen($value) > 40
                ? null : $value,

            // 12GG, 7, 5/7GG, 1.5GG — a figure, and nothing else of substance.
            'gauge' => preg_match('/^(\d{1,2}(?:[.\/-]\d{1,2})?)\s*(?:G{1,2}|GAUGE)?$/iu', $value, $m) === 1
                ? $m[1].'GG' : null,

            'transport_mode' => preg_match('/\b(sea|air|ocn|ocean|vessel|truck|road|rail|courier|express|seafreight|airfreight|see|luft|lkw|by sea|by air)\b/iu', $value) === 1
                && mb_strlen($value) <= 30
                ? $value : null,

            'country_of_origin' => $this->country($value),

            default => $value,
        };
    }

    /** A country, from "BANGLADESH", "Bangladesh" or "BD TERMS OF PAYMENT…". */
    private function country(string $value): ?string
    {
        if (mb_strlen($value) <= 30 && preg_match('/^[\p{L} .-]+$/u', $value) === 1 && mb_strlen($value) > 2) {
            return $value;
        }

        // A code, then whatever the next label was: the code is the country.
        if (preg_match('/^([A-Z]{2})\b/u', $value, $m) === 1 && isset(self::COUNTRIES[$m[1]])) {
            $rest = trim(mb_substr($value, 2));

            foreach (self::COUNTRIES as $name) {
                if (str_starts_with(mb_strtoupper($rest), $name)) {
                    return $name;
                }
            }

            return self::COUNTRIES[$m[1]];
        }

        foreach (self::COUNTRIES as $name) {
            if (str_starts_with(mb_strtoupper($value), $name)) {
                return $name;
            }
        }

        return null;
    }
    /**
     * Whether a document writes 10/12/2026 for the tenth of December.
     *
     * Settled by the dates in it that can only be read one way: 13/08/2026 is
     * day first, 07/13/2026 is month first. Where it never shows, it is left
     * to the separator, as before.
     *
     * @param  array<int, array<string, mixed>>  $pages
     */
    private function dayFirstIn(array $pages): ?bool
    {
        $dayFirst = 0;
        $monthFirst = 0;

        foreach ($pages as $page) {
            preg_match_all('/(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/u', (string) ($page['full_page_text'] ?? ''), $m, PREG_SET_ORDER);

            foreach ($m as $date) {
                if ((int) $date[1] > 12 && (int) $date[2] <= 12) {
                    $dayFirst++;
                } elseif ((int) $date[2] > 12 && (int) $date[1] <= 12) {
                    $monthFirst++;
                }
            }
        }

        if ($dayFirst === $monthFirst) {
            return null;
        }

        return $dayFirst > $monthFirst;
    }
    /** The certificates the schedule's CRTFCTE column knows, as documents write them. */
    private const CERTIFICATES = [
        'GOTS' => 'GOTS', 'OCS' => 'OCS', 'GRS' => 'GRS', 'RCS' => 'RCS', 'RWS' => 'RWS', 'BCI' => 'BCI',
        'FSC' => 'FSC', 'LENZING' => 'LENZING', 'OEKO-TEX' => 'OEKO-TEX', 'OEKO TEX' => 'OEKO-TEX', 'OEKOTEX' => 'OEKO-TEX',
    ];

    /**
     * Certificates named anywhere in the document, joined as the sheet joins them.
     *
     * Only the codes in capitals and standing alone, and not a company
     * register: CELIO's footer reads "RCS Bobigny 313 334 856", which is the
     * French trade register, not the Recycled Claim Standard.
     *
     * @param  array<int, array<string, mixed>>  $pages
     * @return array<string, array{value: string, confidence: float, page: int, label: string}>
     */
    private function certificatesIn(array $pages): array
    {
        $found = [];
        $first = 0;

        foreach ($pages as $page) {
            $text = (string) ($page['full_page_text'] ?? '');

            foreach (self::CERTIFICATES as $written => $code) {
                $pattern = '/(?<![\p{L}\p{N}-])'.preg_quote($written, '/').'(?![\p{L}\p{N}-])(?!\s+[A-Z][a-z]+\s+\d)/u';

                if (preg_match($pattern, $text) === 1 && ! in_array($code, $found, true)) {
                    $found[] = $code;
                    $first = $first ?: (int) ($page['page_number'] ?? 0);
                }
            }
        }

        if ($found === []) {
            return [];
        }

        return ['certificate' => [
            'value' => implode('+', $found),
            'confidence' => self::FROM_PATTERN,
            'page' => $first,
            'label' => 'Named in the document',
        ]];
    }
}
