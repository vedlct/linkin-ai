<?php

namespace App\Services\MasterSchedule;

/**
 * What the BYR NAME column of the master schedule says, taken apart.
 *
 * The planners write one cell for three things: "J&J(PREMIUM)- SHAZAL" is the
 * buyer Bestseller, its brand Jack & Jones Premium, and the merchandiser who
 * handles it. Across one year's workbook that cell is spelled ninety-odd ways —
 * "Kappahl" and "KAPPAHL INITIAL PRE-BOOKING- RUMON", "MGF(VS - PINK-HOL26)-
 * SHAFIQ/M" — and a buyer report that trusts the spelling lists KappAhl twice
 * and Bestseller under nine names.
 *
 * The buyer names this resolves to are the ones the workbook's own buyer-wise
 * shipment table uses, so a total here and a total there are about the same
 * buyer.
 */
final class BuyerLabel
{
    /**
     * Brand words that come first in the cell, and the buyer that owns them.
     * Checked in order: the first pattern that matches the start of the label
     * decides.
     *
     * @var array<int, array{0: string, 1: string}>
     */
    private const BUYER_PATTERNS = [
        ['/^(J\s*&\s*J|JJXX|ONLY|VERO\s*MODA|SELECTED|OBJECT|PRODUKT)\b/', 'BESTSELLER'],
        // Victoria's Secret and its Pink line are sourced through MGF but
        // reported apart from MGF's other brands.
        ['/^MGF\b.*\b(VS|V\.S|PINK|SWIM)/', 'MGF(V.S)'],
        ['/^MGF\b/', 'MGF'],
        ['/^EL\s*CORTE/', 'ELCORTE'],
        ['/^EL\s*GANSO/', 'EL GANSO'],
        ['/^BUGATTI/', 'BUGATTI'],
        ['/^ARETEX/', 'ARETEX'],
        ['/^CELIO/', 'CELIO'],
        ['/^TERRA\s*NOVA/', 'TERRANOVA'],
        ['/^BONOBO/', 'BONOBO'],
        ['/^GMS\b/', 'GMS/P&C'],
        ['/^KATAG/', 'KATAG'],
        ['/^KAPPAHL/', 'KAPPAHL'],
        ['/^COLOMBUS/', 'COLOMBUS'],
        ['/^ENGELBERT/', 'ENGELBERT'],
        ['/^(JO-?Y-?JO|JOYJO)/', 'JO-Y-JO'],
        ['/^SCROLL/', 'SCROLL'],
        ['/^CONTEMP/', 'CONTEMPO'],
        ['/^GKK\b/', 'GKK'],
        ['/^KOMAR/', 'KOMAR'],
        // Cupcake is a Tesco label; the style numbers on those rows say so.
        ['/^CUPCAKE/', 'TESCO'],
        ['/^TESCO/', 'TESCO'],
        ['/^KARIBAN/', 'KARIBAN'],
        ['/^PEPCO/', 'PEPCO'],
        ['/^CAMAIEU/', 'CAMAIEU'],
        ['/^POT\b/', 'POT'],
        ['/^PIONN?I?E+R\b/', 'PIONNER'],
    ];

    /**
     * Buyer => [code, name]. Four of these buyers were already set up — with
     * their order templates — before the schedule was imported, and keep their
     * codes so those templates stay attached.
     *
     * @var array<string, array{0: string, 1: string}>
     */
    private const BUYERS = [
        'BESTSELLER' => ['BST-JJ', 'Bestseller'],
        'MGF' => ['MGF-LB', 'MGF'],
        'MGF(V.S)' => ['MGF-VS', 'MGF (Victoria\'s Secret)'],
        'KARIBAN' => ['KRB-FR', 'Kariban'],
        'ELCORTE' => ['ELCORTE', 'El Corte Inglés'],
        'EL GANSO' => ['ELGANSO', 'El Ganso'],
        'BUGATTI' => ['BUGATTI', 'Bugatti'],
        'ARETEX' => ['ARETEX', 'Aretex'],
        'CELIO' => ['CELIO', 'Celio'],
        'TERRANOVA' => ['TERRANOVA', 'Terranova'],
        'BONOBO' => ['BONOBO', 'Bonobo'],
        'GMS/P&C' => ['GMS-PC', 'GMS / P&C'],
        'KATAG' => ['KATAG', 'Katag'],
        'KAPPAHL' => ['KAPPAHL', 'KappAhl'],
        'COLOMBUS' => ['COLOMBUS', 'Colombus'],
        'ENGELBERT' => ['ENGELBERT', 'Engelbert Strauss'],
        'JO-Y-JO' => ['JOYJO', 'Jo-Y-Jo'],
        'SCROLL' => ['SCROLL', 'Scroll'],
        'CONTEMPO' => ['CONTEMPO', 'Contempo'],
        'GKK' => ['GKK', 'Galeria Karstadt Kaufhof'],
        'KOMAR' => ['KOMAR', 'Komar'],
        'TESCO' => ['TESCO', 'Tesco'],
        'PEPCO' => ['PEPCO', 'Pepco'],
        'CAMAIEU' => ['CAMAIEU', 'Camaieu'],
        'POT' => ['POT', 'POT'],
        'PIONNER' => ['PIONNER', 'Pionier'],
        'UNNAMED' => ['UNNAMED', 'Buyer not named on the schedule'],
    ];

    /** Bestseller's brand words, as the brand is written in full. */
    private const BESTSELLER_BRANDS = [
        'J&J' => 'Jack & Jones',
        'JJXX' => 'JJXX',
        'ONLY' => 'Only',
        'VEROMODA' => 'Vero Moda',
        'SELECTED' => 'Selected',
        'OBJECT' => 'Object',
        'PRODUKT' => 'Produkt',
    ];

    /**
     * Words after the last dash that finish the brand rather than name a
     * person: "J&J- REBEL", "VEROMODA- INDIA", "MAHBUB GKK-MENS".
     */
    private const QUALIFIERS = ['REBEL', 'ORIGINALS', 'INDIA', 'MENS', 'LADIES', 'REVIEW', 'CORE', 'PREMIUM', 'ESS', 'KIDS', 'WOMEN', 'MEN'];

    private function __construct(
        public readonly string $buyerKey,
        public readonly string $buyerCode,
        public readonly string $buyerName,
        public readonly ?string $brand,
        public readonly ?string $merchandiser,
        public readonly bool $isPreBooking,
    ) {}

    public static function parse(string $label): self
    {
        $text = strtoupper(trim(preg_replace('/\s+/u', ' ', $label) ?? $label));

        // "INITIAL PRE-BOOKING", "ALL BRAND APPROX PRE-BOOKING", a bare "PRE":
        // the row holds capacity for orders not yet received. Taken out before
        // the rest is read, so "ONLY PRE-BOOKING- UZZAL" reads as Only, Uzzal.
        // A bare PRE counts only as a word of its own: "J&J (PRE-COLLECTION)" is
        // a collection, not a booking.
        $isPreBooking = (bool) preg_match('/PRE[\s-]*BOOK|(?<![A-Z-])PRE(?![A-Z-])/', $text);
        $text = preg_replace('/\b(INITIAL\s+|ALL BRAND APPROX\s+)?PRE[\s-]*BOOK(ING|ED)?\b|(?<![A-Z-])PRE(?![A-Z-])/', ' ', $text) ?? $text;

        // "- MISHAL FOR SELECTED": a merchandiser holding space for a brand.
        $hint = null;

        if (preg_match('/^[\s-]*([A-Z]+)\s+FOR\s+(.+)$/', trim($text), $m)) {
            [$text, $hint] = [$m[2].' - '.$m[1], $m[2]];
        }

        [$brandPart, $merchandiser] = self::splitMerchandiser(trim($text, " -\t"));

        // "MAHBUB GKK": the merchandiser's name written before the buyer.
        if (preg_match('/^([A-Z]+)\s+(GKK|MGF|KATAG)\b(.*)$/', $brandPart, $m)) {
            $merchandiser ??= $m[1];
            $brandPart = $m[2].$m[3];
        }

        $buyerKey = self::buyerFor($brandPart) ?? ($hint !== null ? self::buyerFor($hint) : null);

        // A row that names a person and no buyer ("PRE-BOOKING MISHAL").
        if ($buyerKey === null && $merchandiser === null && preg_match('/^[A-Z]+$/', $brandPart)) {
            $merchandiser = $brandPart;
            $brandPart = '';
        }

        $buyerKey ??= 'UNNAMED';
        [$code, $name] = self::BUYERS[$buyerKey];

        return new self(
            $buyerKey,
            $code,
            $name,
            self::brandFor($buyerKey, $brandPart),
            $merchandiser !== null ? self::personName($merchandiser) : null,
            $isPreBooking,
        );
    }

    /** "SHAFIQ/MIZAN" => "Shafiq/Mizan", "NAG LITON" => "Nag Liton". */
    private static function personName(string $text): string
    {
        return ucwords(strtolower(trim($text)), " /");
    }

    /** @return array<string, array{0: string, 1: string}> */
    public static function knownBuyers(): array
    {
        return self::BUYERS;
    }

    /**
     * "MGF(VS - PINK-HOL26)- SHAFIQ/M" => ["MGF(VS - PINK-HOL26)", "SHAFIQ/M"].
     *
     * The merchandiser follows the last dash that is not inside brackets. What
     * follows it is a person unless it is one of the words that complete a brand.
     *
     * @return array{0: string, 1: ?string}
     */
    private static function splitMerchandiser(string $text): array
    {
        $depth = 0;
        $split = null;

        for ($i = 0, $n = strlen($text); $i < $n; $i++) {
            $char = $text[$i];
            $depth += $char === '(' ? 1 : ($char === ')' ? -1 : 0);

            if ($char === '-' && $depth <= 0) {
                $split = $i;
            }
        }

        if ($split === null) {
            return [$text, null];
        }

        $left = trim(substr($text, 0, $split));
        $right = trim(substr($text, $split + 1));

        if ($right === '' || $left === '') {
            return [trim($left.' '.$right), null];
        }

        // JO-Y-JO has dashes of its own; "-Y" and "-JO" are not people.
        if (preg_match('/^(Y|JO|Y-JO)\b/', $right) && preg_match('/JO$|Y$/', $left)) {
            return [$text, null];
        }

        $firstWord = strtok($right, ' (/');

        if (in_array($firstWord, self::QUALIFIERS, true)) {
            return [$left.'('.$right.')', null];
        }

        return [$left, $right];
    }

    private static function buyerFor(string $text): ?string
    {
        $text = trim($text);

        foreach (self::BUYER_PATTERNS as [$pattern, $buyer]) {
            if (preg_match($pattern, $text)) {
                return $buyer;
            }
        }

        return null;
    }

    private static function brandFor(string $buyerKey, string $text): ?string
    {
        $text = trim(preg_replace('/\s+/', ' ', $text) ?? $text);
        $inBrackets = null;

        if (preg_match('/\(([^()]*(?:\([^()]*\)[^()]*)*)\)/', $text, $m)) {
            $inBrackets = trim($m[1], " -");
        }

        if ($buyerKey === 'BESTSELLER') {
            preg_match('/^(J\s*&\s*J|JJXX|ONLY|VERO\s*MODA|SELECTED|OBJECT|PRODUKT)\s*(.*)$/', $text, $m);
            $word = str_replace(' ', '', $m[1] ?? '');
            $name = self::BESTSELLER_BRANDS[$word] ?? self::titleCase($m[1] ?? $text);
            // Whatever follows the brand word: "(PREMIUM)", "HOMME", "(REBEL-MEN'S)".
            $rest = trim(str_replace(['(', ')'], ' ', $m[2] ?? ''), " -");

            return $rest === '' ? $name : $name.' '.self::titleCase(preg_replace('/\s+/', ' ', $rest) ?? $rest);
        }

        if ($buyerKey === 'MGF(V.S)') {
            return match (true) {
                str_contains($text, 'PINK') => 'Pink',
                str_contains($text, 'SWIM') => 'VS Swim',
                default => 'Victoria\'s Secret',
            };
        }

        if ($buyerKey === 'TESCO' && str_starts_with($text, 'CUPCAKE')) {
            return 'Cupcake';
        }

        if ($inBrackets === null || $inBrackets === '') {
            return null;
        }

        // A season written where a brand would be — "MGF(SP-27 )" — is not a brand.
        if (preg_match('/^(SP|SU|FA|HO|AW|SS)[\s-]*\d{2}$/', $inBrackets)) {
            return null;
        }

        return self::titleCase($inBrackets);
    }

    private static function titleCase(string $text): string
    {
        $text = trim($text);

        // Short codes stay as written — FH, DH, QVC, ASB 177 — unless they are
        // part of a hyphenated word: "PRE-COLLECTION" reads "Pre-Collection".
        return preg_replace_callback('/[A-Z][A-Z\']+/', function ($m) use ($text) {
            [$word, $offset] = $m[0];
            $hyphenated = ($text[$offset - 1] ?? '') === '-' || ($text[$offset + strlen($word)] ?? '') === '-';

            return strlen($word) <= 3 && ! $hyphenated ? $word : ucfirst(strtolower($word));
        }, $text, -1, $count, PREG_OFFSET_CAPTURE) ?? $text;
    }
}
