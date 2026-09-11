<?php

namespace App\Services\Ocr;

use App\Exceptions\DomainRuleException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * The reading service.
 *
 * One call, one document: the file goes up, and what comes back is every page's
 * text plus the tables the service recognised. The tables matter more than the
 * text — read as prose, a purchase order's line table is a wall of numbers in
 * which 26 might be a quantity, a pack size or part of a barcode; read as a
 * table, 26 is in the column headed MASTER PACK.
 *
 * The service is on the client's own infrastructure and its address is a
 * setting, not a constant. It has moved once already.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO
 *
 * The service also offers to turn a document into an invoice, using a language
 * model. That endpoint answers for invoices, not for garment purchase orders: it
 * returns a product, a quantity and a price, and knows nothing of colour, size
 * breakdowns, cargo closing dates or incoterms — which is most of what a
 * purchase order is. It was also unavailable when this was built. Our own
 * extractor reads the fields, from the same text, deterministically, and can be
 * tested against the ten documents on file.
 */
class OcrClient
{
    public function enabled(): bool
    {
        return (bool) config('erp.ocr.enabled', true);
    }

    public function endpoint(): string
    {
        return rtrim((string) config('erp.ocr.endpoint', 'https://blens.ai:9760'), '/');
    }

    /**
     * Is the service in a state to read anything?
     *
     * Asked of /ready, not /health. /health answers for the web service in
     * front of the reading model and says "ok" whenever that process is up —
     * it said so for six days while every upload came back 503, because the
     * models behind it had not loaded. /ready answers for the models, which is
     * the question actually being asked.
     *
     * @return array{ready: bool, reachable: bool, parts: array<string, string>, detail: ?string}
     */
    public function status(): array
    {
        try {
            $response = Http::timeout(10)
                ->withoutVerifying()
                ->get($this->endpoint().'/ready');
        } catch (ConnectionException $e) {
            return [
                'ready' => false,
                'reachable' => false,
                'parts' => [],
                'detail' => 'The reading service could not be reached at all.',
            ];
        }

        $body = $response->json();
        $body = is_array($body) ? $body : [];

        // Everything but the overall verdict is a named part — "ocr",
        // "formatter" — and naming the one that is down is the difference
        // between a useful call to whoever runs it and "it is broken".
        $parts = [];

        foreach ($body as $key => $value) {
            if ($key !== 'status' && is_string($value)) {
                $parts[$key] = $value;
            }
        }

        $ready = $response->successful() && ($body['status'] ?? null) === 'ready';

        return [
            'ready' => $ready,
            'reachable' => true,
            'parts' => $parts,
            'detail' => $ready ? null : $this->explain($parts),
        ];
    }

    /**
     * Which parts are down, in words somebody can act on.
     *
     * @param  array<string, string>  $parts
     */
    private function explain(array $parts): string
    {
        $down = array_keys(array_filter($parts, fn ($state) => $state !== 'ready'));

        if ($down === []) {
            return 'The reading service is not ready.';
        }

        $names = [
            'ocr' => 'the page reader',
            'formatter' => 'the text formatter',
        ];

        $readable = array_map(fn ($key) => $names[$key] ?? $key, $down);

        return 'The reading service is up, but '.implode(' and ', $readable)
            .' '.(count($readable) === 1 ? 'has' : 'have')
            .' not started. Whoever runs it needs to restart it.';
    }

    /** Is the service answering at all? Kept for callers that ask only that. */
    public function isReachable(): bool
    {
        return $this->status()['reachable'];
    }

    /**
     * Read one document.
     *
     * @return array{page_count: int, token_limit_exceeded: bool, pages: array<int, array<string, mixed>>}
     *
     * @throws DomainRuleException when the service refuses the file or cannot be reached
     */
    public function read(string $absolutePath, string $fileName): array
    {
        if (! is_file($absolutePath)) {
            throw new DomainRuleException(
                'The uploaded file could not be found on disk, so it cannot be read.',
                'file_missing',
            );
        }

        $timeout = (int) config('erp.ocr.timeout_seconds', 300);

        try {
            $response = Http::timeout($timeout)
                // The service presents a certificate its own hostname does not
                // match. It is the client's own machine, reached over their own
                // network, and refusing to talk to it would stop the feature
                // rather than secure it. Revisit when the certificate is fixed.
                ->withoutVerifying()
                ->attach('file', file_get_contents($absolutePath), $fileName)
                ->post($this->endpoint().'/ocr/upload');
        } catch (ConnectionException $e) {
            Log::warning('OCR service unreachable', ['endpoint' => $this->endpoint(), 'error' => $e->getMessage()]);

            throw new DomainRuleException(
                'The reading service did not answer. The file has been kept — try reading it again, or fill the form in by hand.',
                'ocr_unreachable',
                503,
            );
        }

        if ($response->status() === 413) {
            throw new DomainRuleException(
                'The reading service refused the file for being too large.',
                'ocr_file_too_large',
            );
        }

        // A 5xx is the service's own trouble, not this document's. Sending the
        // file again in ten minutes is the right advice; correcting it is not,
        // and a merchandiser told "the file was refused" will reasonably spend
        // the afternoon re-scanning a document that was never the problem.
        if ($response->serverError()) {
            Log::warning('OCR service is up but not reading', [
                'endpoint' => $this->endpoint(),
                'status' => $response->status(),
                'said' => $response->json('message'),
            ]);

            throw new DomainRuleException(
                'The reading service is running but cannot read anything at the moment. '
                .'The file has been kept — try again shortly, or fill the form in by hand.',
                'ocr_unavailable',
                503,
            );
        }

        if (! $response->successful()) {
            $message = (string) ($response->json('message') ?? 'The reading service refused the file.');

            throw new DomainRuleException(
                $message,
                'ocr_failed',
                422,
            );
        }

        $body = $response->json();

        if (! is_array($body) || ! isset($body['pages']) || ! is_array($body['pages'])) {
            throw new DomainRuleException(
                'The reading service answered in a shape this version does not understand.',
                'ocr_unexpected_response',
                502,
            );
        }

        return [
            'page_count' => (int) ($body['page_count'] ?? count($body['pages'])),
            // A very long document is read as far as the service's limit and no
            // further. Saying so is the difference between a short order and a
            // truncated one.
            'token_limit_exceeded' => (bool) ($body['token_limit_exceeded'] ?? false),
            'pages' => array_values($body['pages']),
        ];
    }
}
