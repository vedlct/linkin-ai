<?php

use App\Exceptions\DomainRuleException;
use App\Http\Middleware\AuthenticateToken;
use App\Http\Middleware\RequireModule;
use App\Support\ApiResponse;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->alias([
            'auth.token' => AuthenticateToken::class,
            'module' => RequireModule::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*'),
        );

        /*
         * Every error leaves through one shape: a machine-readable code and a
         * reason a person can act on.
         *
         * The important case is the last one. The consequential rules — budget
         * ceiling, sample gate, workflow legality, immutability — are enforced
         * in the database, so their refusals arrive here as query exceptions.
         * They are not faults; they are the system working. Passing the
         * trigger's own message through means a merchandiser is told "Budget
         * exceeded by USD 4,200" rather than "Server Error".
         */
        $exceptions->render(function (DomainRuleException $e) {
            return ApiResponse::error($e->code_, $e->getMessage(), $e->status);
        });

        $exceptions->render(function (ValidationException $e) {
            return ApiResponse::error(
                'validation_failed',
                'Some of what was sent could not be accepted.',
                422,
                $e->errors()
            );
        });

        $exceptions->render(function (AuthorizationException $e) {
            return ApiResponse::error('forbidden', 'You may not do that.', 403);
        });

        $exceptions->render(function (NotFoundHttpException $e, Request $request) {
            if (! $request->is('api/*')) {
                return null;
            }

            return ApiResponse::error('not_found', 'No such resource.', 404);
        });

        $exceptions->render(function (QueryException $e, Request $request) {
            if (! $request->is('api/*')) {
                return null;
            }

            if (DomainRuleException::isDomainRule($e)) {
                $rule = DomainRuleException::fromDatabase($e);

                return ApiResponse::error($rule->code_, $rule->getMessage(), $rule->status);
            }

            report($e);

            return ApiResponse::error(
                'database_error',
                'The database refused the operation.',
                500
            );
        });
    })->create();
