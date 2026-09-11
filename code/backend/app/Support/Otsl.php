<?php

namespace App\Support;

/**
 * The table markup the reading service returns, turned into rows and cells.
 *
 * Alongside the plain text of each page, the service hands back the tables it
 * recognised, written in a compact cell markup:
 *
 *     <fcel>Purchase Order Nr:<fcel>60129278<fcel>Order type:<nl>
 *     <fcel>Season:<fcel>SUMMER 2027<ecel><ecel><nl>
 *
 *     <fcel>  a cell with content
 *     <ecel>  an empty cell
 *     <lcel>  this cell is part of the one to its left  (a horizontal span)
 *     <ucel>  this cell is part of the one above it     (a vertical span)
 *     <xcel>  part of a span in both directions
 *     <nl>    end of the row
 *
 * This matters more than it looks. Read as plain text, a purchase order's line
 * table is a wall of words in which "26" might be a quantity, a master pack or
 * part of a barcode. Read as a table, "26" is in the column headed MASTER PACK,
 * and the reading stops being guesswork.
 *
 * Spans are filled with the empty string rather than repeating the spanning
 * cell's text. A row of a buyer's document that spans four columns is a heading
 * or a note, and repeating its words four times would make it look like data.
 */
class Otsl
{
    private const CELL_TAGS = '<fcel>|<ecel>|<lcel>|<ucel>|<xcel>';

    /** Does this region hold a table at all? */
    public static function isTable(string $region): bool
    {
        return str_contains($region, '<fcel>');
    }

    /**
     * One region of markup as a rectangular grid.
     *
     * Rows are padded to the width of the widest, because a caller reading
     * "column 6 of every row" should not have to check whether row 4 ended
     * early — which, in these documents, it frequently does.
     *
     * @return array<int, array<int, string>>
     */
    public static function toGrid(string $region): array
    {
        $rows = [];

        foreach (explode('<nl>', $region) as $line) {
            if (trim($line) === '') {
                continue;
            }

            $cells = [];
            $parts = preg_split('/('.self::CELL_TAGS.')/', $line, -1, PREG_SPLIT_DELIM_CAPTURE);

            // preg_split leaves the text before the first tag at index 0, which
            // is empty in well-formed markup. From there the parts alternate
            // tag, text, tag, text.
            for ($i = 1; $i < count($parts); $i += 2) {
                $tag = $parts[$i];
                $text = $parts[$i + 1] ?? '';

                $cells[] = $tag === '<fcel>' ? self::clean($text) : '';
            }

            if ($cells !== []) {
                $rows[] = $cells;
            }
        }

        if ($rows === []) {
            return [];
        }

        $width = max(array_map('count', $rows));

        return array_map(
            fn (array $row) => array_pad($row, $width, ''),
            $rows
        );
    }

    /**
     * Every table on a page, in the order the service found them.
     *
     * @param  array<int, string>  $regions
     * @return array<int, array<int, array<int, string>>>
     */
    public static function grids(array $regions): array
    {
        $grids = [];

        foreach ($regions as $region) {
            if (! self::isTable($region)) {
                continue;
            }

            $grid = self::toGrid($region);

            if ($grid !== []) {
                $grids[] = $grid;
            }
        }

        return $grids;
    }

    /**
     * The literal newlines the service writes inside a cell.
     *
     * They arrive escaped — a backslash followed by an n — and they carry
     * meaning: a cell reading "Shipping mode:\nIncoterm:\nPayment terms:" is
     * three labels stacked against three values in the cell beside it. Turning
     * them into real newlines is what lets that pairing be recovered.
     */
    private static function clean(string $text): string
    {
        $text = str_replace(['\\n', "\r\n", "\r"], "\n", $text);

        // Trim each line, then the whole, keeping the internal breaks.
        $lines = array_map('trim', explode("\n", $text));

        return trim(implode("\n", $lines));
    }
}
