<?php

namespace App\Http\Middleware;

use App\Models\UserSession;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

/**
 * Resolve the caller from their bearer token, and establish the acting context.
 *
 * The token is looked up by its hash — the plain value is never stored, so
 * there is nothing to compare it against but the digest.
 *
 * The acting company comes from the session rather than from the request. That
 * is the whole point of the multi-company design: a caller cannot ask to be
 * treated as being in the other company simply by saying so in a header.
 */
class AuthenticateToken
{
    public function handle(Request $request, Closure $next): Response
    {
        $plain = $request->bearerToken();

        if (! $plain) {
            return ApiResponse::error(
                'unauthenticated',
                'This endpoint requires a bearer token.',
                401
            );
        }

        $session = UserSession::query()
            ->where('access_token_hash', UserSession::hashToken($plain))
            ->first();

        if (! $session || ! $session->isLive()) {
            return ApiResponse::error(
                'invalid_token',
                'The session has expired or been revoked. Sign in again.',
                401
            );
        }

        $user = $session->user()->first();

        if (! $user || ! $user->isActive()) {
            return ApiResponse::error(
                'account_unavailable',
                'This account is no longer active.',
                403
            );
        }

        // One identifier for this request, carried into every audit row the
        // request writes, so a figure can be traced to the single request that
        // produced it rather than only to a person and a minute.
        $requestId = (string) Str::uuid();

        ActingContext::set($user, $session->active_company_id, $requestId, $request->ip());
        ActingContext::bindToDatabase();

        $request->attributes->set('session', $session);
        $request->attributes->set('request_id', $requestId);

        $session->forceFill(['last_seen_at' => now()])->save();

        $response = $next($request);
        $response->headers->set('X-Request-Id', $requestId);

        // A connection returned to the pool must not carry this user into the
        // next request that borrows it.
        ActingContext::clearDatabaseBinding();
        ActingContext::reset();

        return $response;
    }
}
