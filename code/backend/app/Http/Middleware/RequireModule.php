<?php

namespace App\Http\Middleware;

use App\Support\ActingContext;
use App\Support\ApiResponse;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Gate a route on a module, and on whether the caller may write in it.
 *
 * Used as module:budget or module:budget,write — or module:design|merchandise
 * for data two departments work on together, opened by either.
 *
 * Used as module:budget or module:budget,write. Read and write are separate
 * because the roles genuinely differ: a management user reads the budget module
 * without being able to move a single figure in it.
 *
 * This is access to a screen's data, not authority to approve. Being able to
 * open the budget module and being allowed to approve an invoice against it are
 * different questions, and the second is answered by approval_authorities.
 */
class RequireModule
{
    public function handle(Request $request, Closure $next, string $module, string $level = 'read'): Response
    {
        $user = ActingContext::user();

        if (! $user) {
            return ApiResponse::error('unauthenticated', 'Sign in first.', 401);
        }

        $permissions = $user->modulePermissions();

        // Any one of the modules named will do.
        $granted = null;
        $named = explode('|', $module);

        foreach ($named as $one) {
            $access = $permissions[$one] ?? null;

            if ($access !== null && $access['read'] && ($granted === null || ($level === 'write' && $access['write']))) {
                $granted = $access;
            }
        }

        $module = implode(' or ', $named);

        if ($granted === null || ! $granted['read']) {
            return ApiResponse::error(
                'module_forbidden',
                "Your role does not open the {$module} module.",
                403
            );
        }

        if ($level === 'write' && ! $granted['write']) {
            return ApiResponse::error(
                'read_only',
                "You may view the {$module} module but not change anything in it.",
                403
            );
        }

        return $next($request);
    }
}
