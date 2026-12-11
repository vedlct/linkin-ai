<?php

namespace App\Support\Xlsx;

/**
 * One worksheet: values, and how each cell is painted.
 *
 * Rows and columns are one-based, the way the planners say them — row 2,
 * column D — so what the importer asks for reads the same as the workbook.
 */
final class Sheet
{
    /**
     * @param  array<int, array<int, array{v: string|float|null, fill: ?string, font: ?string}>>  $cells
     */
    public function __construct(
        private readonly string $name,
        private readonly array $cells,
        private readonly int $maxRow,
        private readonly int $maxColumn,
    ) {}

    public function name(): string
    {
        return $this->name;
    }

    public function maxRow(): int
    {
        return $this->maxRow;
    }

    public function maxColumn(): int
    {
        return $this->maxColumn;
    }

    public function value(int $row, int $column): string|float|null
    {
        return $this->cells[$row][$column]['v'] ?? null;
    }

    /** The cell as text, whatever it holds. */
    public function text(int $row, int $column): string
    {
        $value = $this->value($row, $column);

        if ($value === null) {
            return '';
        }

        if (is_float($value)) {
            // 1440 rather than 1440.0; a style number written as a number.
            return floor($value) === $value ? (string) (int) $value : (string) $value;
        }

        return trim($value);
    }

    /** A number, or null where the cell holds none. */
    public function number(int $row, int $column): ?float
    {
        $value = $this->value($row, $column);

        if (is_float($value)) {
            return $value;
        }

        if (is_string($value)) {
            $clean = str_replace([',', ' '], '', $value);

            return is_numeric($clean) ? (float) $clean : null;
        }

        return null;
    }

    /** "Y-m-d" where the cell holds a date Excel knows is a date, otherwise null. */
    public function date(int $row, int $column): ?string
    {
        $value = $this->value($row, $column);

        return is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) ? $value : null;
    }

    public function fill(int $row, int $column): ?string
    {
        return $this->cells[$row][$column]['fill'] ?? null;
    }

    public function fontColour(int $row, int $column): ?string
    {
        return $this->cells[$row][$column]['font'] ?? null;
    }

    /**
     * The column whose heading on this row matches, or null.
     *
     * Headings are matched loosely — case, spacing and punctuation ignored, and
     * a heading that starts with the words asked for counts — because the same
     * column reads "TTL MIN- ORD/STYLE" on one sheet and "TOTAL MIN PER
     * ORD/STYLE" on another, and January 2027 has an extra column that moves
     * every heading after it one place to the right.
     *
     * Where one row carries two tables side by side — the export summary puts
     * Best Wool on the left and Dynamic on the right under identical headings —
     * $from and $to keep the search inside one of them.
     *
     * @param  array<int, string>  $candidates
     */
    public function findColumn(int $headingRow, array $candidates, int $from = 1, ?int $to = null): ?int
    {
        $normalise = fn (string $s) => preg_replace('/[^A-Z0-9]+/', '', strtoupper($s)) ?? '';

        for ($column = max(1, $from); $column <= min($to ?? $this->maxColumn, $this->maxColumn); $column++) {
            $heading = $normalise($this->text($headingRow, $column));

            if ($heading === '') {
                continue;
            }

            foreach ($candidates as $candidate) {
                $wanted = $normalise($candidate);

                if ($wanted !== '' && str_starts_with($heading, $wanted)) {
                    return $column;
                }
            }
        }

        return null;
    }
}
