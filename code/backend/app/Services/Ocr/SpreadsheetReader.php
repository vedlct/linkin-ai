<?php

namespace App\Services\Ocr;

use App\Exceptions\DomainRuleException;
use SimpleXMLElement;
use ZipArchive;

/**
 * A buyer's spreadsheet, read into the same shape OCR returns.
 *
 * Not every purchase order arrives as a document. Kariban sends theirs as an
 * .xlsx, and the reading service refuses it — correctly, since there is nothing
 * to read optically. A spreadsheet already is a table, so it needs no reading at
 * all, only opening.
 *
 * The output is deliberately the same structure the OCR service returns — pages
 * with text and table markup — so one extractor reads both. Anything else means
 * two implementations of "which column is the quantity" drifting apart.
 *
 * WHY NOT A LIBRARY
 *
 * An .xlsx is a zip of XML, and the part of it a purchase order uses is the
 * first sheet, its cells, and the shared string table. That is a hundred lines
 * of standard PHP against a dependency with a large surface and its own release
 * cycle. If these files ever need charts, merged-cell geometry or formulas,
 * revisit it — this reads values, which is all an order has.
 */
class SpreadsheetReader
{
    /**
     * @return array{page_count: int, token_limit_exceeded: bool, pages: array<int, array<string, mixed>>}
     */
    public function read(string $absolutePath): array
    {
        $zip = new ZipArchive;

        if ($zip->open($absolutePath) !== true) {
            // Not an .xlsx: a CSV is a table in plain text, and is read as one.
            $grid = $this->csvGrid($absolutePath);

            if ($grid === null) {
                throw new DomainRuleException(
                    'That spreadsheet could not be opened. If it is an old .xls, save it as .xlsx and upload it again.',
                    'spreadsheet_unreadable',
                );
            }

            if ($grid === []) {
                throw new DomainRuleException('That spreadsheet is empty.', 'spreadsheet_empty');
            }

            return [
                'page_count' => 1,
                'token_limit_exceeded' => false,
                'pages' => [[
                    'page_number' => 1,
                    'full_page_text' => $this->asText($grid),
                    'region_text' => [$this->asOtsl($grid)],
                ]],
            ];
        }

        try {
            $strings = $this->sharedStrings($zip);
            $sheets = $this->sheetPaths($zip);

            if ($sheets === []) {
                throw new DomainRuleException(
                    'That spreadsheet has no worksheets in it.',
                    'spreadsheet_empty',
                );
            }

            $pages = [];

            foreach ($sheets as $index => $path) {
                $grid = $this->grid($zip, $path, $strings);

                if ($grid === []) {
                    continue;
                }

                $pages[] = [
                    'page_number' => $index + 1,
                    'full_page_text' => $this->asText($grid),
                    // The same cell markup the reading service emits, so the
                    // extractor's table reading works unchanged.
                    'region_text' => [$this->asOtsl($grid)],
                ];
            }
        } finally {
            $zip->close();
        }

        if ($pages === []) {
            throw new DomainRuleException(
                'That spreadsheet is empty.',
                'spreadsheet_empty',
            );
        }

        return [
            'page_count' => count($pages),
            'token_limit_exceeded' => false,
            'pages' => $pages,
        ];
    }

    /** @return array<int, string> */
    private function sharedStrings(ZipArchive $zip): array
    {
        $xml = $zip->getFromName('xl/sharedStrings.xml');

        if ($xml === false) {
            return [];
        }

        $parsed = $this->parse($xml);

        if ($parsed === null) {
            return [];
        }

        $strings = [];

        foreach ($parsed->si as $item) {
            // A string with mixed formatting is split into runs; the value is
            // the runs joined, which is what the cell shows.
            $text = trim((string) $item->t);

            if ($text === '') {
                foreach ($item->r as $run) {
                    $text .= (string) $run->t;
                }
            }

            $strings[] = trim($text);
        }

        return $strings;
    }

    /** @return array<int, string> */
    private function sheetPaths(ZipArchive $zip): array
    {
        $paths = [];

        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = $zip->getNameIndex($i);

            if ($name !== false && preg_match('#^xl/worksheets/sheet\d+\.xml$#', $name)) {
                $paths[] = $name;
            }
        }

        // sheet2 before sheet10, which a plain sort gets wrong.
        usort($paths, fn ($a, $b) => $this->sheetNumber($a) <=> $this->sheetNumber($b));

        return $paths;
    }

    private function sheetNumber(string $path): int
    {
        preg_match('/sheet(\d+)\.xml$/', $path, $m);

        return (int) ($m[1] ?? 0);
    }

    /**
     * One worksheet as a rectangular grid of strings.
     *
     * Cells are addressed, not sequential — a row with nothing in columns B and
     * C jumps from A to D — so each value is placed at its own column index and
     * the gaps are left empty. Reading them in order instead would shift every
     * value on the row into the wrong column, which on a purchase order means
     * the price landing under the quantity.
     *
     * @param  array<int, string>  $strings
     * @return array<int, array<int, string>>
     */
    private function grid(ZipArchive $zip, string $path, array $strings): array
    {
        $xml = $zip->getFromName($path);

        if ($xml === false) {
            return [];
        }

        $sheet = $this->parse($xml);

        if ($sheet === null || ! isset($sheet->sheetData)) {
            return [];
        }

        $rows = [];
        $widest = 0;

        foreach ($sheet->sheetData->row as $row) {
            $cells = [];

            foreach ($row->c as $cell) {
                $reference = (string) $cell['r'];
                $column = $this->columnIndex($reference);
                $type = (string) $cell['t'];

                $value = match ($type) {
                    's' => $strings[(int) $cell->v] ?? '',
                    'inlineStr' => trim((string) $cell->is->t),
                    default => trim((string) $cell->v),
                };

                if ($value !== '') {
                    $cells[$column] = $value;
                    $widest = max($widest, $column + 1);
                }
            }

            $rows[] = $cells;
        }

        if ($widest === 0) {
            return [];
        }

        $grid = [];

        foreach ($rows as $cells) {
            $line = array_fill(0, $widest, '');

            foreach ($cells as $index => $value) {
                if ($index < $widest) {
                    $line[$index] = $value;
                }
            }

            // A row with nothing in it is a spacer; the buyers use plenty.
            if (implode('', $line) !== '') {
                $grid[] = $line;
            }
        }

        return $grid;
    }

    /**
     * A CSV file as a grid: the same shape a sheet of an .xlsx makes.
     *
     * Null when the file is not text — an old binary .xls, say — so the caller
     * can say what to do instead. The separator is whichever of comma,
     * semicolon or tab the first line uses most: exports from European
     * systems write semicolons.
     *
     * @return array<int, array<int, string>>|null
     */
    private function csvGrid(string $absolutePath): ?array
    {
        $text = @file_get_contents($absolutePath);

        if ($text === false || str_contains($text, "\0")) {
            return null;
        }

        // A byte-order mark, and Windows line ends, are not part of any cell.
        $text = preg_replace('/^\xEF\xBB\xBF/', '', $text);
        $text = str_replace("\r\n", "\n", $text);

        if (! mb_check_encoding($text, 'UTF-8')) {
            $text = mb_convert_encoding($text, 'UTF-8', 'Windows-1252');
        }

        $first = strtok($text, "\n") ?: '';
        $separator = collect([',', ';', "\t"])->sortByDesc(fn ($s) => substr_count($first, $s))->first();

        $rows = [];
        $widest = 0;

        foreach (preg_split('/\n/', $text) as $line) {
            if (trim($line) === '') {
                continue;
            }

            $cells = array_map(fn ($cell) => trim((string) $cell), str_getcsv($line, $separator));
            $rows[] = $cells;
            $widest = max($widest, count($cells));
        }

        return array_values(array_filter(
            array_map(fn ($cells) => array_pad($cells, $widest, ''), $rows),
            fn ($cells) => implode('', $cells) !== ''
        ));
    }

    /** "AB12" -> column 27, zero-based. */
    private function columnIndex(string $reference): int
    {
        preg_match('/^([A-Z]+)/', strtoupper($reference), $m);

        $letters = $m[1] ?? 'A';
        $index = 0;

        foreach (str_split($letters) as $letter) {
            $index = $index * 26 + (ord($letter) - 64);
        }

        return $index - 1;
    }

    /** @param  array<int, array<int, string>>  $grid */
    private function asText(array $grid): string
    {
        return implode("\n", array_map(
            fn (array $row) => trim(implode('  ', array_filter($row, fn ($c) => $c !== ''))),
            $grid
        ));
    }

    /** @param  array<int, array<int, string>>  $grid */
    private function asOtsl(array $grid): string
    {
        $out = '';

        foreach ($grid as $row) {
            foreach ($row as $cell) {
                $out .= $cell === '' ? '<ecel>' : '<fcel>'.$cell;
            }

            $out .= '<nl>';
        }

        return $out;
    }

    private function parse(string $xml): ?SimpleXMLElement
    {
        $previous = libxml_use_internal_errors(true);

        try {
            // A spreadsheet is data from outside; entity loading stays off.
            $parsed = simplexml_load_string($xml, SimpleXMLElement::class, LIBXML_NONET | LIBXML_NOENT);

            return $parsed === false ? null : $parsed;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
    }
}
