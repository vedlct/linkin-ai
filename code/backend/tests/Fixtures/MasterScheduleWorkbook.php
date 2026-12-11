<?php

namespace Tests\Fixtures;

use ZipArchive;

/**
 * A small master schedule, written as a real .xlsx.
 *
 * The client's workbook is 23 sheets and several megabytes of their buyers'
 * business; a test needs one month of it and the three summary sheets, laid out
 * the way the planners lay them out — including the red row, the grey row, the
 * capacity tables under the orders and one total-minutes cell that points at
 * the wrong row.
 *
 * March 2031, so nothing else in the test database shares its month.
 */
final class MasterScheduleWorkbook
{
    private const RED = 1;

    private const GREY = 2;

    private const DATE = 3;

    /**
     * @param  bool  $withoutDynamicOrder  Leave out row 6, as if the planners had deleted it.
     */
    public static function sample(string $path, string $suffix, bool $withoutDynamicOrder = false): string
    {
        $headings = [
            'A' => 'SL', 'B' => 'BYR NAME', 'C' => 'STY/ART/ORD#', 'D' => 'GG', 'E' => 'ORDER QTY',
            'F' => 'PRPSED INSP DT', 'G' => 'TEN.YRN IN-HOUSE DT LOC', 'H' => 'TEN YRN IN-HOUSE DT IMP',
            'I' => 'TEN. TRMS(SWING+PCKING) ETA DT', 'J' => 'ATTACHMENT (ZIPPER/BUTTON/BADGE)',
            'K' => 'NYL-SPAN/LUREX/NYL/ELASTIC',
            'L' => 'PROD APPROVAL STATUS', 'M' => 'PROD STATUS',
            'N' => 'PROJECTED LOC YRN PROD. STRT APPX', 'O' => 'PROJECTED IMP YRN PROD. STRT APPX',
            'P' => 'LT FOR LOC YRN', 'Q' => 'LT FOR IMP YRN', 'R' => 'YARN COMPOSITION',
            'S' => 'STYLE DETAILS', 'T' => 'REMARKS', 'U' => 'CRTFCTE',
            'V' => 'SMPL/COSTING MIN', 'W' => 'LOC', 'X' => 'IMP',
            'Y' => 'TTL MIN- ORD/STYLE', 'Z' => "DSIL ORD'S",
        ];

        $month = [
            1 => ['A' => 'CONFIRMED QTY MONTH MARCH 2031'],
            2 => $headings,
            3 => ['A' => self::date('2031-03-05'), 'C' => 'HIGHLIGHTS: GREEN- FOLLOW UP NEEDED; GREY- PRE-BOOKING; RED- CANCELLED'],
            5 => [
                'A' => 1, 'B' => 'JJXX- ATIQ', 'C' => "ST-{$suffix}-1", 'D' => 12, 'E' => 1000,
                'F' => self::date('2031-03-20'), 'H' => 'IN-HOUSE (2ND MAR)',
                'I' => 'IN-HOUSE', 'J' => 'ZIPPER IN-HOUSE', 'K' => 'NYL-SPAN ORDERED',
                'L' => 'OK', 'M' => 'CLOSE', 'O' => self::date('2031-02-04'), 'Q' => 103,
                'R' => '100% Cotton', 'S' => 'Crew neck pullover', 'U' => 'GRS',
                'V' => 60, 'X' => 'FEB', 'Y' => 60000,
            ],
            6 => [
                'A' => 2, 'B' => 'MGF(VS - PINK-HOL26)- SHAFIQ', 'C' => "ST-{$suffix}-2", 'D' => 7, 'E' => 500,
                'F' => self::date('2031-03-10'), 'G' => 'ORDERED ETA 15TH APR', 'L' => 'PP OK', 'M' => 'RUNNING DS',
                'S' => 'Cardigan', 'V' => 40, 'Y' => 20000, 'Z' => 'DSIL',
            ],
            7 => [
                'A' => 3, 'B' => ['v' => 'ELCORTE- NAG LITON', 's' => self::RED], 'C' => ['v' => "ST-{$suffix}-3", 's' => self::RED],
                'D' => 12, 'E' => 0, 'V' => 50, 'Y' => 0,
            ],
            8 => [
                'A' => 4, 'B' => ['v' => 'J&J INITIAL PRE-BOOKING', 's' => self::GREY], 'C' => ['v' => "PB-{$suffix}", 's' => self::GREY],
                'D' => 12, 'E' => 2000, 'V' => 55, 'Y' => 110000,
            ],
            // The TTL MIN cell here is wrong on purpose: 300 × 45 is 13,500.
            9 => [
                'A' => 5, 'B' => 'KATAG- MAHBUB', 'C' => "ST-{$suffix}-4", 'D' => 'MUL', 'E' => 300,
                'F' => self::date('2031-03-25'), 'V' => 45, 'Y' => 99999,
            ],
            // A running total typed into the buyer column.
            10 => ['B' => 288288, 'E' => 3800],
            11 => ['A' => 'SLOT WISE CFMD+PRE-BOOKED MIN'],
            12 => [
                'A' => 'GG', 'B' => '1ST SLOT- TILL 10TH OCT CAPACITY 30%', 'C' => '1ST SLOT GG WISE MIN',
                'E' => '1ST LOT GG WISE QTY', 'G' => '2ND SLOT- TILL 20TH OCT CAPACITY 35%',
                'I' => '2ND SLOT GG WISE MIN', 'K' => '2ND LOT GG WISE QTY',
            ],
            13 => ['A' => 12, 'B' => 171600, 'C' => 110000, 'E' => 2000, 'G' => 200200, 'I' => 60000, 'K' => 1000],
            14 => ['A' => 'G.T', 'B' => 240240, 'C' => 110000, 'E' => 2000, 'G' => 280280, 'I' => 60000, 'K' => 1000],
            16 => [
                'A' => 'GG', 'B' => 'CAPACITY QTY/GG', 'E' => 'GG', 'F' => 'QTY/GG',
                'J' => 'MIN/GG', 'L' => 'CAPACITY MIN/GG', 'N' => 'BALANCE MIN/GG',
            ],
            17 => ['A' => 12, 'B' => 3000, 'E' => 12, 'F' => 3000, 'J' => 170000, 'L' => 171600, 'N' => 1600],
            18 => ['A' => 'G.T', 'B' => 3800, 'E' => 'G.T', 'F' => 3800, 'J' => 289999, 'L' => 240240, 'N' => -49759],
            // Under the tables, where an order is out of the import's reach.
            20 => ['B' => 'ONLY- UZZAL', 'C' => "ST-{$suffix}-BELOW", 'D' => 12, 'E' => 100, 'V' => 30],
        ];

        if ($withoutDynamicOrder) {
            unset($month[6]);
        }

        $summary = [
            1 => ['B' => 'BUYER/BRAND NAME'],
            10 => ['B' => 'GG/MIN WISE CAPACITY/MONTH'],
            11 => ['A' => '12', 'B' => 171600],
            12 => ['A' => 'MUL', 'B' => 68640],
            13 => ['A' => 'G.T', 'B' => 240240],
            26 => ['A' => 'GG/MINUTE/QTY'] + array_combine(
                ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'],
                ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'],
            ),
            30 => ['A' => 'MULTI (5+7) QTY/MONTH', 'E' => 800],
            31 => ['A' => 'MIN PER MONTH', 'E' => 119999],
            36 => ['A' => '12 GG QTY/MONTH', 'E' => 3000],
            37 => ['A' => 'MIN PER MONTH', 'E' => 170000],
            39 => ['A' => 'TTL QTY/MONTH', 'E' => 3800],
            40 => ['A' => 'TTL MIN/MONTH', 'E' => 289999],
        ];

        $capacity = [
            1 => ['A' => 'Best Wool Sweaters Limited'],
            4 => ['M' => 'Updated on', 'O' => self::date('2031-02-25')],
            5 => ['A' => 'Working Days / Month', 'C' => 26, 'D' => 'Shifts / Day', 'F' => 2, 'G' => 'Two-Shift Minutes / Day', 'I' => 1320, 'J' => 'Efficiency', 'L' => 1],
            7 => ['A' => 'Gauge Type', 'B' => 'Brand Name', 'C' => 'Machine Quantity (Installed)'],
            8 => ['C' => 'Best Wool', 'D' => 'Surabari', 'E' => 'Dynamic', 'F' => 'Brand Total'],
            9 => ['A' => '14/12G', 'B' => 'Shima Seiki', 'C' => 3, 'D' => 1, 'E' => 2, 'F' => 6],
            10 => ['A' => '7/5G', 'B' => 'Fengfan', 'C' => 1, 'D' => 0, 'E' => 1, 'F' => 2],
            11 => ['A' => 'Knitting Overall', 'B' => 'Knitting Overall', 'C' => 4],
            21 => ['A' => 'Factory', 'B' => '14/12G', 'E' => '7/5G', 'H' => 'All Gauge'],
            22 => ['B' => 'Production', 'C' => 'Sample', 'D' => 'Total', 'E' => 'Production', 'F' => 'Sample', 'G' => 'Total', 'H' => 'Production'],
            23 => ['A' => 'Best Wool', 'B' => 2, 'C' => 1, 'D' => 3, 'E' => 1, 'F' => 0, 'G' => 1],
            24 => ['A' => 'Surabari', 'B' => 1, 'C' => 0, 'D' => 1, 'E' => 0, 'F' => 0, 'G' => 0],
            25 => ['A' => 'Dynamic', 'B' => 2, 'C' => 0, 'D' => 2, 'E' => 1, 'F' => 0, 'G' => 1],
            26 => ['A' => 'Total Machine', 'B' => 5],
        ];

        $exports = [
            78 => ['A' => 'EXPORT SUMMARY-2031'],
            79 => ['A' => 'MONTH', 'B' => 'ORDER QTY', 'C' => 'SHIPPED QTY', 'D' => 'EXCESS QTY', 'E' => 'SHIPPED VALUE'],
            80 => ['A' => 'JANUARY', 'B' => 100, 'C' => 102, 'D' => 2, 'E' => 700.5],
            81 => ['A' => 'FEBRUARY', 'B' => 0, 'C' => 0, 'D' => 0, 'E' => 0],
            82 => ['A' => 'TOTAL', 'B' => 100],
            95 => ['A' => 'YEAR OF TOTAL EXPORT SUMMARY-2031 OF BEST WOOL', 'I' => 'YEAR OF TOTAL EXPORT SUMMARY-2031 OF DYNAMIC'],
            96 => [
                'A' => 'MONTH', 'B' => 'ORDER QTY', 'C' => 'EXCESS QTY', 'D' => 'TOTAL QTY', 'E' => 'TOTAL VALUE',
                'I' => 'MONTH', 'J' => 'TOTAL ORDER QTY "PCS"', 'K' => 'TOTAL EXCESS QTY "PCS"', 'L' => 'TOTAL EXPORT QTY "PCS"', 'M' => 'TOTAL EXPORT VALUE $',
            ],
            97 => ['A' => 'JANUARY', 'B' => 60, 'C' => 1, 'D' => 61, 'E' => 420.25, 'I' => 'JANUARY', 'J' => 40, 'K' => 1, 'L' => 41, 'M' => 280.25],
            98 => ['A' => 'TOTAL=', 'I' => 'TOTAL='],
        ];

        $yarn = [
            1 => ['G' => 'Update'],
            3 => ['G' => self::date('2031-03-05')],
            5 => [
                'G' => 'SL', 'H' => 'Buyer Name', 'I' => 'Style Name', 'J' => 'GG', 'K' => 'Order Qnty',
                'L' => 'Inspection Date', 'M' => 'Local yarn ETA', 'N' => 'Imported yarn ETA',
                'O' => 'YARN COMPOSITION', 'P' => 'STYLE DETAILS', 'Q' => 'Remarks',
            ],
            6 => ['G' => 'YARN INHOUSE MARCH'],
            7 => [
                'G' => 1, 'H' => 'JJXX- ATIQ', 'I' => "ST-{$suffix}-1", 'J' => 12, 'K' => 1000,
                'L' => self::date('2031-03-20'), 'M' => self::date('2031-02-10'),
                'O' => '100% Cotton', 'P' => 'Crew neck pullover',
            ],
            // The planner knows neither date on this row, and says so in words.
            8 => [
                'G' => 2, 'H' => 'KATAG- MAHBUB', 'I' => "ST-{$suffix}-4", 'J' => 'MUL', 'K' => 300,
                'L' => 'DD 9TH MAY BUT INSERTED IN FEB', 'N' => 'ORDERED ETA 25TH APR', 'Q' => 'MAR',
            ],
            9 => ['G' => 1300],
            11 => ['A' => 'ADVANCE GARMENT QTY PRODUCTION POSSIBLE BASED YARN DELIVERY MONTH'],
            12 => ['A' => 'GG', 'C' => 'MAR', 'D' => 'APR'],
            13 => ['A' => 'MULTI 3, 5 & 7', 'C' => 300, 'D' => 0],
            14 => ['A' => '9 & 12', 'C' => 1000, 'D' => 0],
        ];

        $comparison = [
            4 => ['A' => 'BUYER/GG WISE QTY COMPARISON'],
            7 => ['A' => 'SL.', 'B' => 'BYR/BRND NAME', 'C' => 'GG', 'D' => 'JAN', 'E' => 'FEB', 'F' => 'MAR', 'G' => 'TOTAL QTY'],
            8 => ['A' => 1, 'B' => 'J&J CFMD QTY', 'C' => '3/5/7 GG', 'F' => 1000, 'G' => 1000, 'H' => 'Kept for February'],
            9 => ['B' => 'INITIAL PRE-BOOKED QTY', 'C' => '3/5/7 GG', 'F' => 2000, 'G' => 2000],
            10 => ['B' => 'QTY BALANCE TO UTILIZE', 'C' => '3/5/7 GG', 'F' => 1000, 'G' => 1000],
            11 => ['A' => 2, 'B' => 'KATAG CFMD QTY', 'C' => '9/12 GG', 'F' => 300, 'G' => 300],
            13 => ['A' => 'GRAND TOTAL CFMD QTY', 'F' => 1300, 'G' => 1300],
            14 => ['A' => 'INITIAL 3/5/7 GG PRE-BOOKED QTY', 'G' => 2000],
            15 => ['A' => 'GRND TTL QTY BAL TO UTILIZE', 'G' => 1000],
        ];

        $plan = [
            1 => ['A' => 'Update', 'C' => 'PLANNING CALCULATION'],
            5 => array_combine(
                ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'],
                ['Jan', 'Feb', 'Mar', 'April', 'May', 'Jun', 'July', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'TOTAL QTY'],
            ),
            6 => ['A' => 'Multiguage 3-5-7 CAPACITY IN MINUTES', 'B' => 68640, 'D' => 68640, 'N' => 68640],
            7 => ['A' => 'ADVANCE PRODUCTION MINUTES', 'D' => 1000],
            8 => ['A' => 'NEW QTY CAN TAKE', 'D' => 20],
            9 => ['A' => '12 GG CAPACITY IN MINUTES', 'B' => 171600, 'D' => 171600, 'N' => 171600],
            11 => ['A' => 'QTY CALCULATED BASED ON ADVANCE PRODUCTION POSSIBLE'],
        ];

        $history = [
            1 => ['A' => 'Month', 'B' => 'Knitting', 'C' => 'Linking', 'D' => 'Packing', 'E' => 'Remarks'],
            2 => ['A' => "December'30", 'B' => 100, 'C' => 90, 'D' => 80, 'E' => '2031 Order Qty. Only'],
        ];

        $exports += [
            113 => ['A' => 'FACTORY WISE TOTAL SHIPMENT STATUS'],
            115 => ['A' => 'SL NO', 'B' => 'FACTORY NAME', 'C' => 'January', 'D' => 'February', 'O' => 'TOTAL QTY'],
            116 => ['A' => 1, 'B' => 'BEST WOOL-1', 'C' => 61, 'D' => 0, 'O' => 61],
            117 => ['A' => 2, 'B' => 'DYNAMIC SWE:', 'C' => 41, 'D' => 0, 'O' => 41],
            118 => ['A' => 'TOTAL QTY =', 'C' => 102],
            120 => ['A' => 'SL.', 'B' => 'Buyer Name', 'C' => 'Jan', 'D' => 'Feb', 'O' => 'TOTAL QTY'],
            121 => ['A' => 1, 'B' => 'BESTSELLER', 'C' => 102, 'D' => 0, 'O' => 102],
            122 => ['A' => 'G. TOTAL =', 'C' => 102],
        ];

        return self::write($path, [
            'BWSL&DISL PROD SUMMERY OF 2031' => $exports,
            "20 DEC'30-10 MAR'31 YARN ETA" => $yarn,
            'COMPARISON- 1ST BKNG+CFMD+LFT' => $comparison,
            'EXCESS QTY BASED CAPACITY' => $plan,
            "BW DS PROD OF 2030 1st JAN'31" => $history,
            'ORDER BOOKING SUMMARY OF 2031' => $summary,
            'MARCH 2031' => $month,
            'CAPACITY' => $capacity,
        ]);
    }

    /** @return array{v: float, s: int} */
    private static function date(string $date): array
    {
        return ['v' => (strtotime("{$date} UTC") - strtotime('1899-12-30 UTC')) / 86400, 's' => self::DATE];
    }

    /**
     * @param  array<string, array<int, array<string, mixed>>>  $sheets
     */
    private static function write(string $path, array $sheets): string
    {
        $main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
        $rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::CREATE | ZipArchive::OVERWRITE);

        $sheetList = '';
        $relList = '';
        $n = 0;

        foreach ($sheets as $name => $rows) {
            $n++;
            $sheetList .= '<sheet name="'.htmlspecialchars($name, ENT_XML1).'" sheetId="'.$n.'" r:id="rId'.$n.'"/>';
            $relList .= '<Relationship Id="rId'.$n.'" Type="'.$rel.'/worksheet" Target="worksheets/sheet'.$n.'.xml"/>';
            $zip->addFromString("xl/worksheets/sheet{$n}.xml", self::sheetXml($main, $rows));
        }

        $zip->addFromString('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
        $zip->addFromString('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="'.$main.'" xmlns:r="'.$rel.'"><sheets>'.$sheetList.'</sheets></workbook>');
        $zip->addFromString('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'.$relList.'</Relationships>');
        $zip->addFromString('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="'.$main.'">'
            .'<fonts count="1"><font><sz val="11"/></font></fonts>'
            .'<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
            .'<fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill></fill>'
            .'<fill><patternFill patternType="solid"><fgColor theme="0" tint="-0.249977111117893"/></patternFill></fill></fills>'
            .'<borders count="1"><border/></borders>'
            .'<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="0" fontId="0" fillId="2"/>'
            .'<xf numFmtId="0" fontId="0" fillId="3"/><xf numFmtId="14" fontId="0" fillId="0"/></cellXfs>'
            .'</styleSheet>');

        $zip->close();

        return $path;
    }

    /** @param  array<int, array<string, mixed>>  $rows */
    private static function sheetXml(string $main, array $rows): string
    {
        ksort($rows);
        $xml = '';

        foreach ($rows as $number => $cells) {
            uksort($cells, fn ($a, $b) => strlen($a) <=> strlen($b) ?: strcmp($a, $b));
            $xml .= '<row r="'.$number.'">';

            foreach ($cells as $column => $cell) {
                $value = is_array($cell) ? $cell['v'] : $cell;
                $style = is_array($cell) ? ' s="'.$cell['s'].'"' : '';
                $ref = $column.$number;

                $xml .= is_string($value)
                    ? '<c r="'.$ref.'" t="inlineStr"'.$style.'><is><t>'.htmlspecialchars($value, ENT_XML1).'</t></is></c>'
                    : '<c r="'.$ref.'"'.$style.'><v>'.$value.'</v></c>';
            }

            $xml .= '</row>';
        }

        return '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="'.$main.'"><sheetData>'.$xml.'</sheetData></worksheet>';
    }
}
