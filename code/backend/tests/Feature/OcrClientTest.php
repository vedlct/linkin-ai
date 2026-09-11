<?php

namespace Tests\Feature;

use App\Exceptions\DomainRuleException;
use App\Services\Ocr\OcrClient;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * What the reading service says, and what a merchandiser is told.
 *
 * Written after the live service spent a day answering "ok" on /health while
 * refusing every upload with a 503. The screen said the file had been refused,
 * which sends somebody off to re-scan a document that was never the problem.
 * These hold the two cases apart.
 */
class OcrClientTest extends TestCase
{
    private function aFile(): string
    {
        Storage::fake('local');

        $path = storage_path('app/ocr-test-'.$this->unique().'.pdf');
        file_put_contents($path, '%PDF-1.4 not a real document');

        return $path;
    }

    public function test_a_service_that_is_up_but_cannot_read_is_not_a_refused_file(): void
    {
        Http::fake([
            '*/ocr/upload' => Http::response(
                ['error' => true, 'message' => 'OCR inference service is unavailable'],
                503
            ),
        ]);

        try {
            (new OcrClient)->read($this->aFile(), 'order.pdf');
            $this->fail('A service that cannot read should not be reported as success.');
        } catch (DomainRuleException $e) {
            $this->assertSame('ocr_unavailable', $e->code_);
            $this->assertSame(503, $e->status);
            $this->assertStringNotContainsString(
                'refused',
                $e->getMessage(),
                'Nobody should be sent to fix a document the service never looked at.'
            );
        }
    }

    public function test_a_document_the_service_actually_refuses_still_says_so(): void
    {
        Http::fake([
            '*/ocr/upload' => Http::response(
                ['message' => 'Unsupported file type'],
                422
            ),
        ]);

        try {
            (new OcrClient)->read($this->aFile(), 'order.txt');
            $this->fail('A refused document should be reported as refused.');
        } catch (DomainRuleException $e) {
            $this->assertSame('ocr_failed', $e->code_);
            $this->assertStringContainsString('Unsupported file type', $e->getMessage());
        }
    }

    public function test_a_service_that_never_answers_is_its_own_case(): void
    {
        Http::fake(fn () => throw new \Illuminate\Http\Client\ConnectionException('timed out'));

        try {
            (new OcrClient)->read($this->aFile(), 'order.pdf');
            $this->fail('A service that never answered should not look like a bad document.');
        } catch (DomainRuleException $e) {
            $this->assertSame('ocr_unreachable', $e->code_);
        }
    }

    public function test_readiness_names_the_part_that_is_down(): void
    {
        // Word for word what the live service returned for six days.
        Http::fake([
            '*/ready' => Http::response(
                ['status' => 'not_ready', 'ocr' => 'not_ready', 'formatter' => 'not_ready'],
                503
            ),
        ]);

        $status = (new OcrClient)->status();

        $this->assertFalse($status['ready']);
        $this->assertTrue($status['reachable'], 'It answered — it just cannot read.');
        $this->assertSame('not_ready', $status['parts']['ocr']);
        $this->assertStringContainsString('page reader', (string) $status['detail']);
        $this->assertStringContainsString('restart', (string) $status['detail']);
    }

    public function test_a_service_that_can_read_says_so(): void
    {
        Http::fake([
            '*/ready' => Http::response(
                ['status' => 'ready', 'ocr' => 'ready', 'formatter' => 'ready'],
                200
            ),
        ]);

        $status = (new OcrClient)->status();

        $this->assertTrue($status['ready']);
        $this->assertNull($status['detail']);
    }

    public function test_readiness_is_asked_of_ready_not_health(): void
    {
        // The bug this replaced: /health said ok while nothing could be read.
        Http::fake([
            '*/health' => Http::response(['status' => 'ok'], 200),
            '*/ready' => Http::response(['status' => 'not_ready', 'ocr' => 'not_ready'], 503),
        ]);

        $this->assertFalse(
            (new OcrClient)->status()['ready'],
            'Asking the wrong endpoint is what let a six-day outage look healthy.'
        );
    }

    public function test_a_healthy_answer_does_not_prove_the_reader_works(): void
    {
        // Exactly what the live service did: healthy in front, dead behind.
        Http::fake([
            '*/health' => Http::response(['status' => 'ok'], 200),
            '*/ocr/upload' => Http::response(['message' => 'OCR inference service is unavailable'], 503),
        ]);

        $client = new OcrClient;

        $this->assertTrue($client->isReachable());

        $this->expectException(DomainRuleException::class);
        $client->read($this->aFile(), 'order.pdf');
    }
}
