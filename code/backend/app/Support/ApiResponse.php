<?php

namespace App\Support;

use Illuminate\Http\JsonResponse;

/**
 * The one shape every response takes.
 *
 * The architecture asks for "a machine-readable code with a human-readable
 * reason, so a refused budget approval explains itself to the caller". Both
 * halves matter: the code is what a client branches on, the reason is what a
 * merchandiser reads when the system will not let them do something.
 */
final class ApiResponse
{
    public static function ok(mixed $data = null, array $meta = []): JsonResponse
    {
        $body = ['data' => $data];
        if ($meta !== []) {
            $body['meta'] = $meta;
        }

        return response()->json($body);
    }

    public static function created(mixed $data = null): JsonResponse
    {
        return response()->json(['data' => $data], 201);
    }

    public static function noContent(): JsonResponse
    {
        return response()->json(null, 204);
    }

    /**
     * @param  array<string, array<string>>  $details  field => messages
     */
    public static function error(
        string $code,
        string $message,
        int $status = 400,
        array $details = []
    ): JsonResponse {
        $body = [
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
        ];

        if ($details !== []) {
            $body['error']['details'] = $details;
        }

        if ($requestId = ActingContext::requestId()) {
            $body['error']['request_id'] = $requestId;
        }

        return response()->json($body, $status);
    }

    /**
     * A page of results, with the cursor information a client needs and nothing
     * it does not.
     */
    public static function paginated(\Illuminate\Contracts\Pagination\LengthAwarePaginator $page, mixed $data = null): JsonResponse
    {
        return response()->json([
            'data' => $data ?? $page->items(),
            'meta' => [
                'page' => $page->currentPage(),
                'per_page' => $page->perPage(),
                'total' => $page->total(),
                'last_page' => $page->lastPage(),
            ],
        ]);
    }
}
