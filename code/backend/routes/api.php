<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\ConsumptionController;
use App\Http\Controllers\PoIngestionController;
use App\Http\Controllers\ProductionController;
use App\Http\Controllers\PurchaseOrderController;
use App\Http\Controllers\ReferenceController;
use App\Http\Controllers\RoleController;
use App\Http\Controllers\SampleController;
use App\Http\Controllers\UserController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API routes
|--------------------------------------------------------------------------
|
| Every route below the auth middleware runs with an acting user and an acting
| company already established, and with both bound to the database session so
| that whatever the request writes is attributable.
|
| The path carries the major version. A breaking change takes a new version
| rather than altering this one.
|
*/

Route::prefix('v1')->group(function () {

    // ---------------------------------------------------------------- public
    Route::post('auth/login', [AuthController::class, 'login']);
    Route::post('auth/refresh', [AuthController::class, 'refresh']);

    // ------------------------------------------------------------ signed in
    Route::middleware('auth.token')->group(function () {
        Route::post('auth/logout', [AuthController::class, 'logout']);
        Route::get('auth/me', [AuthController::class, 'me']);
        Route::post('auth/switch-company', [AuthController::class, 'switchCompany']);
        // No module and no role: everybody must be able to replace the
        // password an administrator handed them.
        Route::post('auth/change-password', [AuthController::class, 'changePassword']);

        // Reference data for dropdowns. Company-scoped by the models, so a
        // BWSL user never sees a DISL-only buyer.
        Route::get('reference', [ReferenceController::class, 'index']);

        // --------------------------------------------------- merchandise
        Route::middleware('module:merchandise')->group(function () {
            Route::get('orders', [PurchaseOrderController::class, 'index']);
            Route::get('orders/{id}', [PurchaseOrderController::class, 'show']);

            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('orders', [PurchaseOrderController::class, 'store']);
                Route::put('orders/{id}', [PurchaseOrderController::class, 'update']);
                Route::delete('orders/{id}', [PurchaseOrderController::class, 'destroy']);
                Route::post('orders/{id}/advance', [PurchaseOrderController::class, 'advance']);
                Route::post('orders/{id}/confirm', [PurchaseOrderController::class, 'confirm']);
            });
        });

        // --------------------------------------------------------- design
        Route::middleware('module:design')->group(function () {
            Route::get('consumptions', [ConsumptionController::class, 'index']);
            Route::get('consumptions/{id}', [ConsumptionController::class, 'show']);
            Route::get('styles/{styleId}/consumption', [ConsumptionController::class, 'current']);

            Route::middleware('module:design,write')->group(function () {
                Route::post('consumptions', [ConsumptionController::class, 'supersede']);
                Route::put('consumptions/{id}/lines', [ConsumptionController::class, 'replaceLines']);
                Route::post('consumptions/{id}/approve', [ConsumptionController::class, 'approve']);
            });
        });

        // -------------------------------------------------------- samples
        Route::middleware('module:sample')->group(function () {
            Route::get('samples', [SampleController::class, 'index']);
            // Declared before samples/{id} — otherwise "status-report" is read
            // as an id and the board 404s.
            Route::get('samples/status-report', [SampleController::class, 'statusReport']);
            // A style's whole sampling history, phase by phase.
            Route::get('samples/cycle', [SampleController::class, 'cycle']);
            Route::get('samples/{id}', [SampleController::class, 'show']);
            // Streamed rather than served from a public folder: an unreleased
            // garment's photograph should not sit on a guessable URL.
            Route::get('samples/{id}/attachments/{attachmentId}', [SampleController::class, 'downloadAttachment']);

            Route::middleware('module:sample,write')->group(function () {
                Route::post('samples', [SampleController::class, 'store']);
                Route::patch('samples/{id}', [SampleController::class, 'update']);
                // The cycle: merchandiser → designer → merchandiser → buyer.
                Route::post('samples/{id}/hand-over', [SampleController::class, 'handOver']);
                Route::post('samples/{id}/feedback', [SampleController::class, 'recordFeedback']);
                Route::post('samples/{id}/submit', [SampleController::class, 'submit']);
                Route::post('samples/{id}/decide', [SampleController::class, 'decide']);
                // Sampling runs to the shipment: a settled category opens the
                // next one rather than ending the work.
                Route::post('samples/{id}/advance-phase', [SampleController::class, 'advancePhase']);
                Route::post('samples/{id}/attachments', [SampleController::class, 'attach']);
                Route::delete('samples/{id}/attachments/{attachmentId}', [SampleController::class, 'deleteAttachment']);
            });
        });

        // ------------------------------------------------------- the floors
        //
        // Knitting, linking and finishing keep the same four records — the
        // plan, the day's work, what was asked of the store and what the store
        // gave — and differ only by the stage they are filtered on, so one set
        // of routes serves all three screens.
        //
        // Its own group: the floor is not merchandising, and a management user
        // who watches it holds no merchandise module to be let in by.
        Route::middleware('module:production')->group(function () {
            Route::get('production/stages', [ProductionController::class, 'stages']);
            Route::get('production/plans', [ProductionController::class, 'plans']);
            Route::get('production/progress', [ProductionController::class, 'progress']);
            Route::get('production/requisitions', [ProductionController::class, 'requisitions']);
            Route::get('production/issues', [ProductionController::class, 'issues']);
        });

        Route::middleware('module:production,write')->group(function () {
            Route::post('production/plans', [ProductionController::class, 'storePlan']);
            Route::patch('production/plans/{id}', [ProductionController::class, 'updatePlan']);
            Route::post('production/progress', [ProductionController::class, 'recordProgress']);
            Route::patch('production/progress/{id}', [ProductionController::class, 'updateProgress']);
            Route::post('production/requisitions', [ProductionController::class, 'createRequisition']);
        });

        // ------------------------------------------- reading buyer documents
        //
        // A buyer's purchase order arrives as a PDF or a scan, goes to the
        // reading service, and lands in a queue for a merchandiser to confirm.
        // It belongs to merchandising because that is who answers for the order
        // that comes out of it.
        Route::middleware('module:merchandise')->group(function () {
            // The form itself, which is data rather than a screen.
            Route::get('po-documents/form', [PoIngestionController::class, 'form']);
            Route::get('po-documents', [PoIngestionController::class, 'queue']);
            // Declared before {id} so "form" is not read as an id.
            // Declared before po-documents/{id}, or "service-status" is read
            // as a staging id — which is exactly what it did.
            Route::get('po-documents/service-status', [PoIngestionController::class, 'serviceStatus']);
            Route::get('po-documents/{id}', [PoIngestionController::class, 'show']);
            Route::get('po-documents/{id}/text', [PoIngestionController::class, 'text']);

            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('po-documents', [PoIngestionController::class, 'upload']);
                // Files that were taken in and never read — the queue cannot
                // show them, because there is no reading to show.
                Route::get('po-documents/files/unread', [PoIngestionController::class, 'unreadFiles']);
                Route::post('po-documents/files/{fileId}/read', [PoIngestionController::class, 'reread']);
                Route::patch('po-documents/{id}', [PoIngestionController::class, 'revise']);
                Route::post('po-documents/{id}/lines', [PoIngestionController::class, 'addLine']);
                Route::patch('po-documents/{id}/lines/{lineId}', [PoIngestionController::class, 'reviseLine']);
                Route::delete('po-documents/{id}/lines/{lineId}', [PoIngestionController::class, 'deleteLine']);
                Route::post('po-documents/{id}/confirm', [PoIngestionController::class, 'confirm']);
                Route::post('po-documents/{id}/reject', [PoIngestionController::class, 'reject']);
                // For a file that should never have been read: the wrong
                // document, a test, a page scanned twice. Never a confirmed one.
                Route::delete('po-documents/{id}', [PoIngestionController::class, 'destroy']);

                // The client maintains the form themselves — a buyer starts
                // sending a floorset date and it is a field, not a remark.
                Route::post('po-fields', [PoIngestionController::class, 'addField']);
                Route::delete('po-fields/{fieldId}', [PoIngestionController::class, 'removeField']);
            });
        });
        // ------------------------------------------------- administration
        //
        // Gated on its own module rather than on a role code checked by name,
        // which is the thing roles exist to stop. The administrator role is the
        // only one the module is granted to, and the database refuses to let
        // that role give it up.
        Route::middleware('module:admin')->group(function () {
            Route::get('users', [UserController::class, 'index']);
            Route::get('users/{id}', [UserController::class, 'show']);
            Route::get('roles', [RoleController::class, 'index']);

            Route::middleware('module:admin,write')->group(function () {
                Route::post('users', [UserController::class, 'store']);
                Route::put('users/{id}', [UserController::class, 'update']);
                Route::delete('users/{id}', [UserController::class, 'destroy']);
                Route::post('users/{id}/restore', [UserController::class, 'restore']);
                // Five wrong passwords locks an account; letting somebody back
                // in is a person's decision, not a timer's.
                Route::post('users/{id}/unlock', [UserController::class, 'unlock']);
                Route::post('users/{id}/reset-password', [UserController::class, 'resetPassword']);
                Route::post('users/{id}/revoke-sessions', [UserController::class, 'revokeSessions']);

                Route::post('roles', [RoleController::class, 'store']);
                Route::put('roles/{id}', [RoleController::class, 'update']);
                Route::delete('roles/{id}', [RoleController::class, 'destroy']);
            });
        });
    });
});
