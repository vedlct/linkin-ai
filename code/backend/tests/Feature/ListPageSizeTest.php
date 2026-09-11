<?php

namespace Tests\Feature;

use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * The list screens ask for the whole set in one call.
 *
 * None of them has a pager yet, so the interface sends `per_page=200` and shows
 * whatever comes back. When a controller capped that at 100 the request was
 * refused outright, and the screen could only say "could not load" — the page
 * looked broken while the data behind it was fine.
 *
 * These tests pin the two sides together. If a list screen starts asking for
 * more, raise the cap here first and let the failure say so.
 */
class ListPageSizeTest extends TestCase
{
    /** What every list screen sends: see `per_page` in frontend/src/services/linkin-api.ts. */
    private const PAGE_SIZE_THE_SCREENS_ASK_FOR = 200;

    public static function listEndpoints(): array
    {
        return [
            'sample rounds' => ['/api/v1/samples'],
            'purchase orders' => ['/api/v1/orders'],
        ];
    }

    #[DataProvider('listEndpoints')]
    public function test_the_list_accepts_the_page_size_the_screen_asks_for(string $path): void
    {
        ['token' => $token] = $this->signIn('merch@linkin.ai', companyId: 1);

        $response = $this->getJson(
            $path.'?per_page='.self::PAGE_SIZE_THE_SCREENS_ASK_FOR,
            ['Authorization' => 'Bearer '.$token],
        );

        $response->assertOk();
        $response->assertJsonStructure(['data']);
    }
}
