<?php

namespace App\Support\Xlsx;

use App\Exceptions\DomainRuleException;
use SimpleXMLElement;
use ZipArchive;

/**
 * An .xlsx workbook, read for its values and for how its cells are painted.
 *
 * The buyer-order reader beside this needs only values from the first sheet.
 * The master schedule needs more: sheets found by name, dates that Excel stores
 * as day numbers, and cell colours — because the planners mark a cancelled
 * order by painting its row red and a pre-booking by painting it grey, and a
 * reader that ignores colour imports cancelled orders as live ones.
 *
 * Still no library. An .xlsx is a zip of XML; the parts used here are the
 * workbook's sheet list, the shared strings, the style table and the sheets.
 */
final class Workbook
{
    private const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

    /** Number formats Excel builds in that show a date or a time. */
    private const BUILT_IN_DATE_FORMATS = [14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58];

    private ZipArchive $zip;

    /** @var array<string, string> sheet name => path inside the zip */
    private array $sheetPaths = [];

    /** @var array<int, string> */
    private array $strings = [];

    /** @var array<int, array{fill: ?string, font: ?string, date: bool}> xf index => resolved style */
    private array $styles = [];

    private bool $date1904 = false;

    /** @var array<string, Sheet> */
    private array $loaded = [];

    private function __construct() {}

    public static function open(string $path): self
    {
        $book = new self;
        $book->zip = new ZipArchive;

        if (! is_file($path) || $book->zip->open($path) !== true) {
            throw new DomainRuleException(
                'The workbook could not be opened. If it is an old .xls, save it as .xlsx first.',
                'workbook_unreadable',
            );
        }

        $book->readSheetList();
        $book->strings = $book->readSharedStrings();
        $book->styles = $book->readStyles();

        return $book;
    }

    public function close(): void
    {
        $this->zip->close();
    }

    /** @return array<int, string> */
    public function sheetNames(): array
    {
        return array_keys($this->sheetPaths);
    }

    public function has(string $name): bool
    {
        return isset($this->sheetPaths[$name]);
    }

    public function sheet(string $name): Sheet
    {
        if (isset($this->loaded[$name])) {
            return $this->loaded[$name];
        }

        if (! isset($this->sheetPaths[$name])) {
            throw new DomainRuleException(
                "The workbook has no sheet called \"{$name}\".",
                'workbook_sheet_missing',
            );
        }

        return $this->loaded[$name] = $this->readSheet($name, $this->sheetPaths[$name]);
    }

    // ------------------------------------------------------------ the parts

    private function readSheetList(): void
    {
        $workbook = $this->xml('xl/workbook.xml');
        $rels = $this->xml('xl/_rels/workbook.xml.rels');

        if ($workbook === null || $rels === null) {
            throw new DomainRuleException('The workbook is missing its sheet list.', 'workbook_unreadable');
        }

        if (isset($workbook->workbookPr)) {
            $flag = (string) $workbook->workbookPr['date1904'];
            $this->date1904 = in_array(strtolower($flag), ['1', 'true'], true);
        }

        $targets = [];

        foreach ($rels->Relationship as $rel) {
            $target = (string) $rel['Target'];
            // Relative to xl/, or absolute from the package root.
            $targets[(string) $rel['Id']] = str_starts_with($target, '/')
                ? ltrim($target, '/')
                : 'xl/'.ltrim($target, './');
        }

        foreach ($workbook->sheets->sheet as $sheet) {
            $id = (string) $sheet->attributes(self::NS_REL)['id'];

            if (isset($targets[$id])) {
                $this->sheetPaths[trim((string) $sheet['name'])] = $targets[$id];
            }
        }
    }

    /** @return array<int, string> */
    private function readSharedStrings(): array
    {
        $parsed = $this->xml('xl/sharedStrings.xml');

        if ($parsed === null) {
            return [];
        }

        $strings = [];

        foreach ($parsed->si as $item) {
            // Plain text, or runs of differently formatted text joined together.
            // Phonetic guides (rPh) are not part of what the cell shows.
            $text = (string) $item->t;

            foreach ($item->r as $run) {
                $text .= (string) $run->t;
            }

            $strings[] = $text;
        }

        return $strings;
    }

    /** @return array<int, array{fill: ?string, font: ?string, date: bool}> */
    private function readStyles(): array
    {
        $parsed = $this->xml('xl/styles.xml');

        if ($parsed === null) {
            return [];
        }

        $customFormats = [];

        if (isset($parsed->numFmts)) {
            foreach ($parsed->numFmts->numFmt as $format) {
                $customFormats[(int) $format['numFmtId']] = (string) $format['formatCode'];
            }
        }

        $fills = [];

        foreach ($parsed->fills->fill ?? [] as $fill) {
            $pattern = $fill->patternFill;
            $fills[] = ($pattern !== null && (string) $pattern['patternType'] === 'solid')
                ? $this->colourKey($pattern->fgColor)
                : null;
        }

        $fonts = [];

        foreach ($parsed->fonts->font ?? [] as $font) {
            $fonts[] = isset($font->color) ? $this->colourKey($font->color) : null;
        }

        $styles = [];

        foreach ($parsed->cellXfs->xf ?? [] as $xf) {
            $formatId = (int) $xf['numFmtId'];

            $styles[] = [
                'fill' => $fills[(int) $xf['fillId']] ?? null,
                'font' => $fonts[(int) $xf['fontId']] ?? null,
                'date' => in_array($formatId, self::BUILT_IN_DATE_FORMATS, true)
                    || (isset($customFormats[$formatId]) && $this->looksLikeDateFormat($customFormats[$formatId])),
            ];
        }

        return $styles;
    }

    private function readSheet(string $name, string $path): Sheet
    {
        $parsed = $this->xml($path);
        $cells = [];
        $maxRow = 0;
        $maxColumn = 0;

        if ($parsed !== null && isset($parsed->sheetData)) {
            foreach ($parsed->sheetData->row as $row) {
                foreach ($row->c as $cell) {
                    [$column, $rowNumber] = $this->address((string) $cell['r']);
                    $style = $this->styles[(int) $cell['s']] ?? ['fill' => null, 'font' => null, 'date' => false];

                    $value = $this->cellValue($cell, $style['date']);

                    if ($value === null && $style['fill'] === null) {
                        continue;
                    }

                    $cells[$rowNumber][$column] = [
                        'v' => $value,
                        'fill' => $style['fill'],
                        'font' => $style['font'],
                    ];

                    $maxRow = max($maxRow, $rowNumber);
                    $maxColumn = max($maxColumn, $column);
                }
            }
        }

        return new Sheet($name, $cells, $maxRow, $maxColumn);
    }

    // ------------------------------------------------------------ pieces

    /**
     * What a cell holds, as the cell shows it.
     *
     * Formulas arrive as their last calculated value, which is what the
     * planners read. An error — #VALUE!, #DIV/0! — is no value at all.
     */
    private function cellValue(SimpleXMLElement $cell, bool $isDate): string|float|null
    {
        $type = (string) $cell['t'];

        return match ($type) {
            's' => $this->nonEmpty($this->strings[(int) $cell->v] ?? ''),
            'inlineStr' => $this->nonEmpty((string) $cell->is->t),
            'str' => $this->nonEmpty((string) $cell->v),
            'b' => ((string) $cell->v) === '1' ? 'TRUE' : 'FALSE',
            'e' => null,
            default => $this->number((string) $cell->v, $isDate),
        };
    }

    private function number(string $raw, bool $isDate): string|float|null
    {
        if ($raw === '' || ! is_numeric($raw)) {
            return $this->nonEmpty($raw);
        }

        $number = (float) $raw;

        if (! $isDate) {
            return $number;
        }

        // Excel counts days from 30 December 1899 (or 1 January 1904). A time
        // of day is the fraction; the schedule's dates carry none worth keeping.
        $base = $this->date1904 ? '1904-01-01' : '1899-12-30';
        $days = (int) floor($number);

        return date('Y-m-d', strtotime("{$base} +{$days} days"));
    }

    private function nonEmpty(string $text): ?string
    {
        $text = trim($text);

        return $text === '' ? null : $text;
    }

    /** "rgb:FFFF0000", "theme:0:-0.25", "idx:10" — or null. */
    private function colourKey(?SimpleXMLElement $colour): ?string
    {
        if ($colour === null) {
            return null;
        }

        if (isset($colour['rgb'])) {
            return 'rgb:'.strtoupper((string) $colour['rgb']);
        }

        if (isset($colour['theme'])) {
            return 'theme:'.(int) $colour['theme'].':'.round((float) ($colour['tint'] ?? 0), 2);
        }

        if (isset($colour['indexed'])) {
            return 'idx:'.(int) $colour['indexed'];
        }

        return null;
    }

    private function looksLikeDateFormat(string $code): bool
    {
        // Quoted text, escaped characters and [Red]/[h] sections are not the
        // date parts; strip them before looking for day, month and year codes.
        $bare = preg_replace(['/"[^"]*"/', '/\\\\./', '/\[[^\]]*\]/'], '', $code) ?? $code;

        return (bool) preg_match('/[dy]/i', $bare);
    }

    /** "AB12" => [28, 12], both one-based. */
    private function address(string $reference): array
    {
        preg_match('/^([A-Z]+)(\d+)$/', strtoupper($reference), $m);

        $column = 0;

        foreach (str_split($m[1] ?? 'A') as $letter) {
            $column = $column * 26 + (ord($letter) - 64);
        }

        return [$column, (int) ($m[2] ?? 1)];
    }

    private function xml(string $path): ?SimpleXMLElement
    {
        $content = $this->zip->getFromName($path);

        if ($content === false) {
            return null;
        }

        $previous = libxml_use_internal_errors(true);

        try {
            // A workbook is data from outside; entity loading stays off.
            $parsed = simplexml_load_string($content, SimpleXMLElement::class, LIBXML_NONET | LIBXML_COMPACT | LIBXML_PARSEHUGE);

            return $parsed === false ? null : $parsed;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
    }
}
