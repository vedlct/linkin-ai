<?php

namespace Tests\Unit;

use App\Services\MasterSchedule\BuyerLabel;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The BYR NAME cell, as the planners actually write it.
 *
 * Every label here is copied from the 11 September 2026 workbook.
 */
class BuyerLabelTest extends TestCase
{
    /** @return array<string, array{0: string, 1: string, 2: ?string, 3: ?string, 4: bool}> */
    public static function labels(): array
    {
        return [
            'brand in brackets' => ['J&J(PREMIUM)- SHAZAL', 'BST-JJ', 'Jack & Jones Premium', 'Shazal', false],
            'a Bestseller brand on its own' => ['ONLY PRE-BOOKING- UZZAL', 'BST-JJ', 'Only', 'Uzzal', true],
            'a collection is not a booking' => ['J&J (PRE-COLLECTION)- ZIA', 'BST-JJ', 'Jack & Jones Pre-Collection', 'Zia', false],
            'Victoria\'s Secret through MGF' => ['MGF(VS - Swim-SU26)- SHAFIQ', 'MGF-VS', 'VS Swim', 'Shafiq', false],
            'Pink is Victoria\'s Secret' => ['MGF (PINK-FA26)- SHAFIQ', 'MGF-VS', 'Pink', 'Shafiq', false],
            'MGF\'s other brands' => ['MGF(LANE BRYANT)- ARNOB', 'MGF-LB', 'Lane Bryant', 'Arnob', false],
            'a season is not a brand' => ['MGF(SP-27 )- SHAFIQ', 'MGF-LB', null, 'Shafiq', false],
            'merchandiser written first' => ['MAHBUB GKK-MENS', 'GKK', 'Mens', 'Mahbub', false],
            'holding space for a brand' => ['PRE-BOOKING- MISHAL FOR SELECTED', 'BST-JJ', 'Selected', 'Mishal', true],
            'no buyer named' => ['PRE-BOOKING MISHAL', 'UNNAMED', null, 'Mishal', true],
            'a dash before the name' => ['PIONNER -FAISAL', 'PIONNER', null, 'Faisal', false],
            'Tesco\'s label' => ['Cupcake- MAHBUB', 'TESCO', 'Cupcake', 'Mahbub', false],
            'dashes in the buyer\'s own name' => ['JO-Y-JO(NEXT)- RUMON', 'JOYJO', 'Next', 'Rumon', false],
            'spelling of a buyer' => ['Kappahl- RUMON', 'KAPPAHL', null, 'Rumon', false],
            'a two-word name' => ['ELCORTE- NAG LITON', 'ELCORTE', null, 'Nag Liton', false],
            'a qualifier after the dash' => ['J&J- REBEL- SHAZAL', 'BST-JJ', 'Jack & Jones Rebel', 'Shazal', false],
        ];
    }

    #[DataProvider('labels')]
    public function test_a_label_is_read_as_buyer_brand_and_merchandiser(
        string $label,
        string $buyerCode,
        ?string $brand,
        ?string $merchandiser,
        bool $isPreBooking,
    ): void {
        $parsed = BuyerLabel::parse($label);

        $this->assertSame($buyerCode, $parsed->buyerCode, 'buyer');
        $this->assertSame($brand, $parsed->brand, 'brand');
        $this->assertSame($merchandiser, $parsed->merchandiser, 'merchandiser');
        $this->assertSame($isPreBooking, $parsed->isPreBooking, 'pre-booking');
    }
}
