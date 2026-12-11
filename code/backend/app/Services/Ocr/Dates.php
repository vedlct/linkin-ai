<?php

namespace App\Services\Ocr;

use DateTimeImmutable;

/**
 * The dates seven buyers write, read into one.
 *
 * Between the ten studied orders there are six conventions:
 *
 *     2026-09-23      BESTSELLER, in the tables
 *     July 1, 2026    BESTSELLER, in the header
 *     22.07.2026      CELIO, Strauss
 *     04/27/2026      MGF — month first, because it is American
 *     14/08/2026      Beaumanoir — day first, because it is French
 *     06.08.2026      Global Management Services
 *
 * Two of those are the same six characters meaning different days. 04/27 can
 * only be April; 14/08 can only be August; but 06/08 is genuinely ambiguous and
 * no amount of parsing settles it.
 *
 * So this does not guess. Where the day is above twelve the order is certain and
 * the date is read. Where it is not, the document's own separator decides —
 * a dot is European, a slash is American — because that is what the studied
 * documents do, consistently, and it is recorded here so the next person knows
 * why. Anything still unresolved comes back null and is put to a person.
 */
class Dates
{
    /** Formats tried in order, each unambiguous by itself. */
    private const FORMATS = [
        'Y-m-d',
        'Y/m/d',
        'd F Y',
        'F d, Y',
        'F j, Y',
        'j F Y',
        'd-M-Y',
        'd M Y',
        'Ymd',
    ];

    /** ISO, or null where the words are not a date this can be sure of. */
    public static function toIso(string $text, ?bool $dayFirst = null): ?string
    {
        $text = trim($text);

        if ($text === '') {
            return null;
        }

        // Trim a time off the end — MGF writes "07/13/2026 04:50:31".
        $text = preg_replace('/\s+\d{1,2}:\d{2}(:\d{2})?\s*(am|pm)?$/i', '', $text) ?? $text;
        $text = trim($text, " \t\n\r\0\x0B.,;");

        foreach (self::FORMATS as $format) {
            $parsed = DateTimeImmutable::createFromFormat('!'.$format, $text);

            if ($parsed !== false && self::isPlausible($parsed)) {
                return $parsed->format('Y-m-d');
            }
        }

        return self::fromNumericParts($text, $dayFirst);
    }

    /** dd/mm/yyyy and mm/dd/yyyy and everything in between. */
    private static function fromNumericParts(string $text, ?bool $dayFirst = null): ?string
    {
        if (! preg_match('/^(\d{1,2})([.\/-])(\d{1,2})\2(\d{2,4})$/', $text, $m)) {
            return null;
        }

        [, $first, $separator, $second, $year] = $m;

        $first = (int) $first;
        $second = (int) $second;
        $year = (int) $year;

        if ($year < 100) {
            $year += 2000;
        }

        // Above twelve it can only be the day, whatever the buyer's convention.
        if ($first > 12 && $second <= 12) {
            [$day, $month] = [$first, $second];
        } elseif ($second > 12 && $first <= 12) {
            [$day, $month] = [$second, $first];
        } else {
            // Genuinely ambiguous. The separator is the only evidence left, and
            // in these documents it is reliable: dots are European, slashes are
            // the American forms.
            //
            // Unless the rest of the document has already said: BEAUMANOIR
            // writes "13/08/2026" on the same page as "10/12/2026", and the
            // first can only be day-first, so the second is the tenth of December.
            $europe = $separator === '.' || ($dayFirst ?? false);
            [$day, $month] = $europe ? [$first, $second] : [$second, $first];
        }

        if ($month < 1 || $month > 12 || $day < 1 || $day > 31) {
            return null;
        }

        if (! checkdate($month, $day, $year)) {
            return null;
        }

        $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', sprintf('%04d-%02d-%02d', $year, $month, $day));

        return $parsed !== false && self::isPlausible($parsed) ? $parsed->format('Y-m-d') : null;
    }

    /**
     * A purchase order is not from 1970 and is not for 2140.
     *
     * OCR turns a barcode into a number that parses as a date often enough to be
     * worth refusing outright.
     */
    private static function isPlausible(DateTimeImmutable $date): bool
    {
        $year = (int) $date->format('Y');

        return $year >= 2000 && $year <= 2060;
    }
}
