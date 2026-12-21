<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\BudgetController;
use App\Http\Controllers\CapacityController;
use App\Http\Controllers\ConsumptionController;
use App\Http\Controllers\ConsumptionHandoverController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\DepartmentProgressController;
use App\Http\Controllers\DesignRequestController;
use App\Http\Controllers\ExportController;
use App\Http\Controllers\GoodsReceiptController;
use App\Http\Controllers\LetterOfCreditController;
use App\Http\Controllers\ManagementReportController;
use App\Http\Controllers\MasterDataController;
use App\Http\Controllers\MasterScheduleController;
use App\Http\Controllers\NotificationController;
use App\Http\Controllers\PiApprovalController;
use App\Http\Controllers\PoIngestionController;
use App\Http\Controllers\PoStructureController;
use App\Http\Controllers\PreBookingController;
use App\Http\Controllers\ProductionController;
use App\Http\Controllers\PurchaseOrderController;
use App\Http\Controllers\QualityController;
use App\Http\Controllers\ReferenceController;
use App\Http\Controllers\RequirementController;
use App\Http\Controllers\RoleController;
use App\Http\Controllers\SampleController;
use App\Http\Controllers\ShipmentController;
use App\Http\Controllers\StockLedgerController;
use App\Http\Controllers\StoreController;
use App\Http\Controllers\SupplierPaymentController;
use App\Http\Controllers\SupplierPiController;
use App\Http\Controllers\UserController;
use App\Http\Controllers\YarnController;
use App\Http\Controllers\YarnFlowController;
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

/*
 * Every identifier in a path is a number.
 *
 * Without this, a mistyped or stale link — /orders/anything — reaches the
 * controller, which is typed to take an int, and the request dies as a 500
 * Server Error. The same URL with a number that does not exist answers 404, as
 * it should. Saying up front what an id looks like lets a path that cannot be
 * one fall through to "not found" instead of to a fault, and keeps the log
 * clear for faults that are real.
 */
foreach (['id', 'poId', 'lineId', 'poItemId', 'attachmentId', 'styleId', 'stockItemId', 'fileId', 'fieldId'] as $identifier) {
    Route::pattern($identifier, '[0-9]+');
}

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

        // The screen everybody lands on. No module: a dashboard everybody has
        // is the point of having one, and every figure on it is a count rather
        // than a record — company-scoped whether or not the person reading it
        // holds the module the number came from.
        Route::get('dashboard', [DashboardController::class, 'index']);

        // ------------------------------------------- moving an order on
        //
        // Outside the merchandise module on purpose. The workflow names which
        // department makes each move — Design completes the consumption, Yarn
        // and Store mark their materials ready — and a design user who cannot
        // reach the move cannot make it, which left merchandising making every
        // department's moves for them. The controller checks the step belongs
        // to the caller; the database checks the move is legal.
        //
        // Declared before orders/{id}, or "waiting-for-me" is read as an id.
        Route::get('orders/waiting-for-me', [PurchaseOrderController::class, 'waitingForMe']);
        Route::post('orders/{id}/advance', [PurchaseOrderController::class, 'advance']);
        // Several orders onto the GM's master schedule at once, from the PO list.
        Route::post('orders/send-to-schedule', [PurchaseOrderController::class, 'sendToSchedule']);
        // Straight to any department; merchandising's, checked in the controller.
        Route::post('orders/{id}/send-to', [PurchaseOrderController::class, 'sendTo']);

        // Each department's block of the PO list, kept from its own page. The
        // controller checks the department; Admin and the GM may keep any.
        Route::get('departments/{block}/orders', [DepartmentProgressController::class, 'board']);
        Route::patch('orders/{id}/progress/{block}', [DepartmentProgressController::class, 'update']);

        // --------------------------------------------------- merchandise
        Route::middleware('module:merchandise')->group(function () {
            // My PO: the master schedule cut down to one merchandiser's orders.
            Route::get('my-orders/schedule', [MasterScheduleController::class, 'mine']);
            // What they typed on it and have not sent, and sending rows of it
            // to the GM for approval.
            Route::put('my-orders/drafts', [MasterScheduleController::class, 'saveDrafts']);
            Route::put('my-orders/new-rows', [MasterScheduleController::class, 'saveNewRows']);
            Route::get('my-orders/pending', [MasterScheduleController::class, 'pendingDrafts']);
            Route::post('my-orders/send', [MasterScheduleController::class, 'sendDrafts']);
            Route::get('orders', [PurchaseOrderController::class, 'index']);
            // Declared before orders/{id}, or "summary" is read as an id.
            Route::get('orders/summary', [PurchaseOrderController::class, 'summary']);
            Route::get('orders/{id}', [PurchaseOrderController::class, 'show']);

            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('orders', [PurchaseOrderController::class, 'store']);
                Route::put('orders/{id}', [PurchaseOrderController::class, 'update']);
                Route::delete('orders/{id}', [PurchaseOrderController::class, 'destroy']);
                Route::post('orders/{id}/confirm', [PurchaseOrderController::class, 'confirm']);
            });
        });

        // --------------------------------------------------------- design
        //
        // Two things that look alike and are not. A style consumption is what a
        // style takes, kept per style and superseded when it is re-measured. A
        // design request is one order's sheet, asked for by merchandising and
        // answered by Design — with the back-and-forth that goes with it.
        Route::middleware('module:design')->group(function () {
            Route::get('consumptions', [ConsumptionController::class, 'index']);
            Route::get('consumptions/{id}', [ConsumptionController::class, 'show']);
            Route::get('styles/{styleId}/consumption', [ConsumptionController::class, 'current']);

            Route::middleware('module:design,write')->group(function () {
                Route::post('consumptions', [ConsumptionController::class, 'supersede']);
                Route::put('consumptions/{id}/lines', [ConsumptionController::class, 'replaceLines']);
                Route::post('consumptions/{id}/approve', [ConsumptionController::class, 'approve']);
            });

            // Design fills the sheet in and hands it over.
            Route::middleware('module:design,write')->group(function () {
                Route::put('design-requests/{id}/lines', [DesignRequestController::class, 'replaceLines']);
                Route::post('design-requests/{id}/submit', [DesignRequestController::class, 'submit']);
            });
        });

        // The sheets are read by both sides of them: Design, who answers, and
        // merchandising, who asked and decides.
        Route::middleware('module:design|merchandise')->group(function () {
            // Declared before design-requests/{id}.
            Route::get('design-requests/summary', [DesignRequestController::class, 'summary']);
            Route::get('design-requests', [DesignRequestController::class, 'index']);
            Route::get('design-requests/{id}', [DesignRequestController::class, 'show']);
        });

        // Asking for a sheet and deciding on one belong to merchandising: it is
        // their order, and they are the ones who answer for the figures
        // sourcing then buys against.
        Route::get('design-requests/{id}/breakdowns', [DesignRequestController::class, 'breakdowns'])
            ->middleware('module:merchandise');
        Route::get('consumption-handovers', [ConsumptionHandoverController::class, 'index'])
            ->middleware('module:merchandise|yarn|quality');
        Route::post('design-requests/{id}/send-to-yarn', [ConsumptionHandoverController::class, 'send'])
            ->middleware('module:merchandise,write')->whereNumber('id');
        Route::post('consumption-handovers/{id}/receive', [ConsumptionHandoverController::class, 'receive'])
            ->middleware('module:yarn,write')->whereNumber('id');
        Route::put('consumption-handovers/{id}/inventory', [ConsumptionHandoverController::class, 'saveInventory'])
            ->middleware('module:yarn,write')->whereNumber('id');
        Route::post('consumption-handovers/{id}/qc', [ConsumptionHandoverController::class, 'inspect'])
            ->middleware('module:quality,write')->whereNumber('id');
        Route::post('consumption-handovers/{id}/share', [ConsumptionHandoverController::class, 'share'])
            ->middleware('module:yarn,write')->whereNumber('id');
        Route::middleware('module:merchandise,write')->group(function () {
            Route::put('design-requests/{id}/breakdowns', [DesignRequestController::class, 'saveBreakdown']);
            Route::post('design-requests', [DesignRequestController::class, 'store']);
            Route::post('design-requests/styles', [DesignRequestController::class, 'storeForStyles']);
            Route::post('design-requests/{id}/approve', [DesignRequestController::class, 'approve']);
            Route::post('design-requests/{id}/reject', [DesignRequestController::class, 'reject']);
            Route::post('design-requests/{id}/revise', [DesignRequestController::class, 'revise']);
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

        // ------------------------------------------- sourcing: the document
        //
        // A Performa Invoice is the supplier's committed price, and raising one
        // is the merchandiser's or the sourcing officer's work — both roles
        // hold this module. Deciding on it is not here: see the budget group
        // below, because the person who negotiates a price must not also be the
        // person who approves it.
        Route::middleware('module:sourcing')->group(function () {
            // What the order needs, and what stock already covers (Q17). The
            // shortfall is the only part that reaches a supplier.
            //
            // Declared before requirements/{id}, or "summary" is read as an id.
            Route::get('requirements/summary', [RequirementController::class, 'summaryTotals']);
            Route::get('requirements', [RequirementController::class, 'index']);
            Route::get('requirements/{id}', [RequirementController::class, 'show']);
            Route::get('requirements/{id}/stock', [RequirementController::class, 'stock']);
            // What has actually been bought against the requirements. The yarn
            // and store modules place these orders; the people who raised the
            // requirement need to know whether anybody has.
            Route::get('sourcing/supplier-orders', [RequirementController::class, 'supplierOrders']);

            Route::get('supplier-pis', [SupplierPiController::class, 'index']);
            Route::get('supplier-pis/{id}', [SupplierPiController::class, 'show']);

            Route::middleware('module:sourcing,write')->group(function () {
                Route::post('requirements/calculate', [RequirementController::class, 'calculate']);
                Route::post('requirements/{id}/allocate-stock', [RequirementController::class, 'allocate']);
                Route::post('requirements/{id}/stock-checked', [RequirementController::class, 'markStockChecked']);
                Route::patch('requirements/{id}', [RequirementController::class, 'update']);
            });

            Route::middleware('module:sourcing,write')->group(function () {
                Route::post('supplier-pis', [SupplierPiController::class, 'store']);
                Route::patch('supplier-pis/{id}', [SupplierPiController::class, 'update']);
                Route::put('supplier-pis/{id}/lines', [SupplierPiController::class, 'replaceLines']);
                // Once submitted the document is read-only: GM Boss decides on
                // what was sent, not on what it became afterwards.
                Route::post('supplier-pis/{id}/submit', [SupplierPiController::class, 'submit']);
                // Q12 — a refused invoice is replaced, never edited.
                Route::post('supplier-pis/{id}/replacement', [SupplierPiController::class, 'replacement']);
                Route::post('supplier-pis/{id}/cancel', [SupplierPiController::class, 'cancel']);
            });
        });

        // ----------------------------------------------- budget: the control
        //
        // GM Boss sets a ceiling per buyer, style and stage, and every supplier
        // invoice is checked against it before money can be committed. The
        // client was explicit that this is not a procedural signature but the
        // real control, which is why the gate sits behind its own module rather
        // than inside merchandising.
        //
        // Opening the module is not authority to approve. That is decided by
        // approval_authorities inside sp_approve_supplier_pi, which refuses an
        // approver who holds none and one whose limit the invoice exceeds.
        Route::middleware('module:budget')->group(function () {
            // Declared before budgets/{id}, or "summary" is read as an id.
            Route::get('budgets/summary', [BudgetController::class, 'summaryTotals']);
            Route::get('budgets', [BudgetController::class, 'index']);
            Route::get('budgets/{id}', [BudgetController::class, 'show']);

            // The rates a foreign invoice is converted at. Part of the decision,
            // so they live with it.
            Route::get('fx-rates', [BudgetController::class, 'fxRates']);

            // Declared before pi-approvals/{id} for the same reason.
            Route::get('pi-approvals/decisions', [PiApprovalController::class, 'decisions']);
            Route::get('pi-approvals', [PiApprovalController::class, 'queue']);
            Route::get('pi-approvals/{id}', [PiApprovalController::class, 'show']);

            Route::middleware('module:budget,write')->group(function () {
                Route::post('budgets', [BudgetController::class, 'store']);
                // Q11 — a ceiling moves only through here, and only with a
                // reason, which the procedure and its trigger both insist on.
                Route::post('budgets/{id}/revise', [BudgetController::class, 'revise']);
                Route::patch('budgets/{id}/status', [BudgetController::class, 'setStatus']);
                Route::post('fx-rates', [BudgetController::class, 'storeFxRate']);

                Route::post('pi-approvals/{id}/decide', [PiApprovalController::class, 'decide']);
            });
        });

        // ------------------------------------------------ commercial: money
        //
        // What happens after GM Boss approves a price. A foreign supplier is
        // paid under a letter of credit, a local one by transfer (Q23); an
        // invoice is paid in instalments (Q21) and delivered in consignments
        // (Q22); one credit may cover several invoices (Q20) and is amended
        // rather than replaced (Q24).
        //
        // Releasing a payment is what turns committed budget money into spent
        // money — a trigger does it, so the figure moves whatever route the
        // payment was recorded by.
        Route::middleware('module:commercial')->group(function () {
            Route::get('letters-of-credit', [LetterOfCreditController::class, 'index']);
            Route::get('letters-of-credit/{id}', [LetterOfCreditController::class, 'show']);

            // Declared before payments/{id} is ever added, and before anything
            // else that could read "pipeline" as an id.
            Route::get('payments/pipeline', [SupplierPaymentController::class, 'pipeline']);
            Route::get('payments', [SupplierPaymentController::class, 'index']);

            Route::get('goods-receipts', [GoodsReceiptController::class, 'index']);
            Route::get('goods-receipts/{id}', [GoodsReceiptController::class, 'show']);

            // The selling half: documents out, proceeds back. Declared before
            // exports/{id}, or "undocumented" is read as an id.
            Route::get('exports/undocumented', [ExportController::class, 'undocumented']);
            Route::get('exports', [ExportController::class, 'index']);
            Route::get('exports/{id}', [ExportController::class, 'show']);

            Route::middleware('module:commercial,write')->group(function () {
                Route::post('letters-of-credit', [LetterOfCreditController::class, 'store']);
                Route::post('letters-of-credit/{id}/invoices', [LetterOfCreditController::class, 'link']);
                // Q24 — an amendment is a record, never an edit of the credit.
                Route::post('letters-of-credit/{id}/amendments', [LetterOfCreditController::class, 'amend']);
                Route::patch('letters-of-credit/{id}/status', [LetterOfCreditController::class, 'setStatus']);

                Route::post('payments', [SupplierPaymentController::class, 'store']);
                // The one call here that spends the budget, and the one that
                // cannot be undone.
                Route::post('payments/{id}/pay', [SupplierPaymentController::class, 'pay']);
                Route::post('payments/{id}/cancel', [SupplierPaymentController::class, 'cancel']);

                Route::post('goods-receipts', [GoodsReceiptController::class, 'store']);

                Route::post('exports', [ExportController::class, 'store']);
                Route::patch('exports/{id}', [ExportController::class, 'update']);
                // Documents move forwards; a refused set is recorded as a
                // discrepancy rather than quietly stepped back.
                Route::post('exports/{id}/advance', [ExportController::class, 'advance']);
            });
        });

        // ----------------------------------------------------- pre-booking
        //
        // Capacity promised to a buyer before firm orders exist — "roughly
        // twelve thousand pieces in March". Q4 kept it, and four management
        // reports measure against it; a sample round asks whether the garment
        // is acceptable and says nothing about how much will be ordered, so
        // neither replaces the other.
        //
        // It sits under merchandising, which is who makes the promise.
        Route::middleware('module:merchandise')->group(function () {
            // Declared before pre-bookings/{id}.
            Route::get('pre-bookings/summary', [PreBookingController::class, 'summaryTotals']);
            Route::get('pre-bookings', [PreBookingController::class, 'index']);
            Route::get('pre-bookings/{id}', [PreBookingController::class, 'show']);

            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('pre-bookings', [PreBookingController::class, 'store']);
                Route::patch('pre-bookings/{id}', [PreBookingController::class, 'update']);
                // Reconciling the promise against what was actually ordered.
                Route::post('pre-bookings/{id}/orders', [PreBookingController::class, 'linkOrder']);
                Route::delete('pre-bookings/{id}/orders/{poId}', [PreBookingController::class, 'unlinkOrder']);
                Route::post('pre-bookings/{id}/cancel', [PreBookingController::class, 'cancel']);
            });
        });

        // ----------------------------------------------- management reports
        //
        // Each reads a database view rather than assembling its figures in PHP:
        // the same totals are quoted in a meeting, exported to a spreadsheet and
        // read off a screen, and three implementations of one total is three
        // answers to one question.
        //
        // A view cannot see who is asking, so the company boundary is applied
        // in the controller — and the one report meant to span both companies
        // takes an explicit flag rather than leaking by omission.
        Route::middleware('module:reports')->group(function () {
            Route::get('reports/dashboard', [ManagementReportController::class, 'dashboard']);
            Route::get('reports/po-tracker', [ManagementReportController::class, 'poTracker']);
            Route::get('reports/order-booking-summary', [ManagementReportController::class, 'orderBookingSummary']);
            Route::get('reports/monthly-confirmed-qty', [ManagementReportController::class, 'monthlyConfirmedQty']);
            Route::get('reports/booking-vs-confirmed', [ManagementReportController::class, 'bookingVsConfirmed']);
            Route::get('reports/production-summary', [ManagementReportController::class, 'productionSummary']);
            Route::get('reports/production-dashboard', [ManagementReportController::class, 'productionDashboard']);
        });

        // ------------------------------------- the ledger and the hand-overs
        //
        // Every balance in the system is the sum of the ledger's entries, so
        // this is the only screen that can say why a figure looks wrong. It is
        // read-only: a ledger that can be edited is not a ledger, and a mistake
        // is undone by a reversing entry rather than by changing the original.
        //
        // The floor hand-overs sit beside it because they ask the same question
        // about garments. Both counts are recorded — knitting says 4,000 and
        // linking says 3,940 — and the gap between them is generated, so a
        // floor cannot declare that nothing is missing.
        Route::middleware('module:production')->group(function () {
            Route::get('stock/inventory', [StockLedgerController::class, 'inventory']);
            Route::get('stock/movements', [StockLedgerController::class, 'movements']);
            Route::get('stock/lots/{stockItemId}/history', [StockLedgerController::class, 'lotHistory']);

            // Declared before transfers/{id}.
            Route::get('transfers/summary', [StockLedgerController::class, 'transferSummary']);
            Route::get('transfers', [StockLedgerController::class, 'transfers']);

            Route::middleware('module:production,write')->group(function () {
                Route::post('transfers', [StockLedgerController::class, 'storeTransfer']);
                Route::post('transfers/{id}/receive', [StockLedgerController::class, 'receiveTransfer']);
                Route::post('transfers/{id}/settle', [StockLedgerController::class, 'settleTransfer']);
            });
        });

        // ----------------------------------------------------- the shipments
        //
        // Merchandising books the sailing and decides what is loaded; commercial
        // takes over once it has gone, with the export documents that follow it.
        //
        // The loading list is not paperwork. sp_release_shipment refuses a
        // shipment carrying an order with an outstanding failed inspection, and
        // it finds those orders by joining through the items — so a shipment
        // with none is one that check cannot see into. Nothing wrote them until
        // this controller existed, and the block had never once fired.
        Route::middleware('module:merchandise')->group(function () {
            // Declared before shipments/{id}.
            Route::get('shipments/summary', [ShipmentController::class, 'summary']);
            Route::get('shipments', [ShipmentController::class, 'index']);
            Route::get('shipments/{id}', [ShipmentController::class, 'show']);

            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('shipments', [ShipmentController::class, 'store']);
                Route::patch('shipments/{id}', [ShipmentController::class, 'update']);
                Route::put('shipments/{id}/items', [ShipmentController::class, 'replaceItems']);
                Route::post('shipments/{id}/ready', [ShipmentController::class, 'markReady']);
                Route::post('shipments/{id}/release', [ShipmentController::class, 'release']);
            });
        });

        // -------------------------------------------------- the master data
        //
        // The four things everything else points at: a buyer and a style for an
        // order, a supplier for an invoice or a letter of credit, a material for
        // a consumption sheet and every stock lot. Until these existed the
        // system could run the demo data and nothing else.
        //
        // Split by who actually knows the answer rather than hidden behind an
        // administration screen: buyers and styles belong to merchandising, who
        // take the order; suppliers and materials to sourcing, who are the ones
        // that negotiated the lead time.
        //
        // Reading is open to both, because a yarn controller choosing a supplier
        // needs the list as much as the person who added it.
        Route::middleware('module:merchandise')->group(function () {
            Route::get('masters/buyers', [MasterDataController::class, 'buyers']);
            Route::get('masters/styles', [MasterDataController::class, 'styles']);

            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('masters/buyers', [MasterDataController::class, 'storeBuyer']);
                Route::patch('masters/buyers/{id}', [MasterDataController::class, 'updateBuyer']);
                Route::post('masters/buyers/{id}/brands', [MasterDataController::class, 'storeBrand']);
                Route::post('masters/buyers/{id}/deactivate', [MasterDataController::class, 'deactivateBuyer']);

                Route::post('masters/styles', [MasterDataController::class, 'storeStyle']);
                Route::patch('masters/styles/{id}', [MasterDataController::class, 'updateStyle']);
            });
        });

        Route::middleware('module:sourcing')->group(function () {
            Route::get('masters/suppliers', [MasterDataController::class, 'suppliers']);
            Route::get('masters/materials', [MasterDataController::class, 'materials']);

            Route::middleware('module:sourcing,write')->group(function () {
                Route::post('masters/suppliers', [MasterDataController::class, 'storeSupplier']);
                Route::patch('masters/suppliers/{id}', [MasterDataController::class, 'updateSupplier']);
                Route::post('masters/suppliers/{id}/deactivate', [MasterDataController::class, 'deactivateSupplier']);

                Route::post('masters/materials', [MasterDataController::class, 'storeMaterial']);
                Route::patch('masters/materials/{id}', [MasterDataController::class, 'updateMaterial']);
            });
        });

        // ---------------------------------------------------- notifications
        //
        // Behind no module: everybody has an inbox, and which alerts reach it
        // is already decided by who they are addressed to. A merchandiser who
        // holds no commercial module still gets told their invoice was
        // approved.
        //
        // Nothing here raises an alert. Every row is written by a trigger at
        // the moment the thing it reports happened, so the alert and the fact
        // behind it cannot disagree; the two rules that depend on time passing
        // rather than on an event are raised by the daily sweep instead.
        Route::get('notifications', [NotificationController::class, 'index']);
        Route::get('notifications/unread-count', [NotificationController::class, 'unreadCount']);
        Route::post('notifications/read-all', [NotificationController::class, 'markAllRead']);
        Route::post('notifications/{id}/read', [NotificationController::class, 'markRead']);
        // Off this person's bell; the alert stays in the record and on everyone else's.
        Route::post('notifications/clear-all', [NotificationController::class, 'clearAll']);
        Route::post('notifications/{id}/clear', [NotificationController::class, 'clear']);

        // Knowing why your inbox looks the way it does is not a privilege.
        // Changing it is.
        Route::get('notification-rules', [NotificationController::class, 'rules']);

        Route::middleware('module:admin,write')->group(function () {
            Route::patch('notification-rules/{id}', [NotificationController::class, 'updateRule']);
        });

        // ------------------------------------ the shape of a buyer's order
        //
        // Q27 settled seven formats as the launch set, and each needs something
        // the colour x size grid has no room for: a dozen countries with their
        // own transport modes, five organisations at five addresses, three
        // numbers for one order, three price components on a line, box-level
        // packing. None of it replaces the order — po_items still holds the
        // grid — and all of it hangs off the header or off a line.
        //
        // Each part is replaced whole. These come off a document as a set, so a
        // re-read is a new set rather than an edit of the old one; merging two
        // sets of countries by hand is how a country stays behind after the
        // buyer has dropped it.
        Route::middleware('module:merchandise')->group(function () {
            Route::get('orders/{poId}/structure', [PoStructureController::class, 'show']);
            Route::get('parties', [PoStructureController::class, 'parties']);

            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('parties', [PoStructureController::class, 'storeParty']);
                Route::put('orders/{poId}/references', [PoStructureController::class, 'replaceReferences']);
                Route::put('orders/{poId}/parties', [PoStructureController::class, 'replaceParties']);
                Route::put('orders/{poId}/distributions', [PoStructureController::class, 'replaceDistributions']);
                Route::put('orders/{poId}/packing', [PoStructureController::class, 'replacePacking']);
                Route::put('order-lines/{poItemId}/prices', [PoStructureController::class, 'replaceLinePrices']);
                Route::put('order-lines/{poItemId}/codes', [PoStructureController::class, 'replaceLineCodes']);
            });
        });

        // ------------------------------------------------------- the store
        //
        // Accessories and trims. The same four steps as yarn — receive,
        // inspect, requisition, issue — but a delivery is a header with lines,
        // because one challan carries seven small items and typing it seven
        // times is how challans stop being typed at all.
        //
        // Two calls go through procedures. Accepting a line calls
        // sp_inspect_store_line, which records the verdict and posts only the
        // difference from what was already accepted; issuing calls
        // sp_issue_stock_to_floor naming the requisition line it answers, so
        // the floor's request fills up as the goods leave.
        Route::middleware('module:store')->group(function () {
            Route::get('store/dashboard', [StoreController::class, 'dashboard']);
            Route::get('store/orders', [StoreController::class, 'orders']);
            Route::get('store/receipts', [StoreController::class, 'receipts']);
            Route::get('store/inspections', [StoreController::class, 'inspections']);
            Route::get('store/requisitions', [StoreController::class, 'requisitions']);
            Route::get('store/issues', [StoreController::class, 'issues']);
            Route::get('store/inventory', [StoreController::class, 'inventory']);

            Route::middleware('module:store,write')->group(function () {
                Route::patch('store/orders/{poId}', [StoreController::class, 'updateOrder']);
                Route::post('store/receipts', [StoreController::class, 'storeReceipt']);
                Route::post('store/receipt-lines/{lineId}/inspect', [StoreController::class, 'inspectLine']);
                Route::post('store/requisitions/{id}/approve', [StoreController::class, 'approveRequisition']);
                Route::post('store/issues', [StoreController::class, 'storeIssue']);
            });
        });

        // -------------------------------------------------------- yarn
        //
        // One chain, read from either end: merchandising asks whether an
        // order's yarn can be covered, and the floor eventually receives it.
        //
        // Two of these are procedures rather than writes. Inspecting a lot
        // calls sp_receive_yarn_batch, which records the verdict and posts the
        // accepted quantity to the stock ledger in one transaction — there is
        // no state in which yarn is accepted and not on the shelf. Issuing
        // calls sp_issue_stock_to_floor per lot, so the balance follows the
        // ledger rather than the note.
        //
        // Shade approval gates the issue: a lot whose swatch card came back
        // rejected does not go up to the machines, which is what the card is
        // for.
        Route::middleware('module:yarn')->group(function () {
            Route::get('yarn/dashboard', [YarnController::class, 'dashboard']);

            // Declared before yarn/requests/{id}.
            Route::get('yarn/requests', [YarnController::class, 'requests']);
            Route::get('yarn/requests/{id}', [YarnController::class, 'showRequest']);

            Route::get('yarn/orders', [YarnController::class, 'orders']);
            Route::get('yarn/orders/{id}', [YarnController::class, 'showOrder']);
            Route::get('yarn/batches', [YarnController::class, 'batches']);
            Route::get('yarn/swatches', [YarnController::class, 'swatches']);
            Route::get('yarn/test-reports', [YarnController::class, 'testReports']);
            Route::get('yarn/inventory', [YarnController::class, 'inventory']);
            Route::get('yarn/issuable-lots', [YarnController::class, 'issuableLots']);
            Route::get('yarn/issues', [YarnController::class, 'issues']);
            Route::get('yarn/supplier-performance', [YarnController::class, 'supplierPerformance']);

            // The yarn workflow — the controller's part: stages 5, 6 and 8.
            Route::get('yarn/flow/pis', [YarnFlowController::class, 'pis']);
            Route::get('yarn/flow/pis/{id}/file', [YarnFlowController::class, 'piFile'])->whereNumber('id');
            Route::get('yarn/flow/lines', [YarnFlowController::class, 'lines']);
            Route::get('yarn/flow/deliveries', [YarnFlowController::class, 'deliveries']);
            Route::get('yarn/flow/next-ref', [YarnFlowController::class, 'nextRef']);


            Route::middleware('module:yarn,write')->group(function () {
                Route::post('yarn/requests', [YarnController::class, 'storeRequest']);
                Route::patch('yarn/requests/{id}/availability', [YarnController::class, 'recordAvailability']);

                Route::post('yarn/requests/{id}/quotations', [YarnController::class, 'storeQuotation']);
                Route::post('yarn/quotations/{id}/select', [YarnController::class, 'selectQuotation']);

                Route::post('yarn/orders', [YarnController::class, 'storeOrder']);
                Route::patch('yarn/orders/{id}', [YarnController::class, 'updateOrder']);
                Route::post('yarn/orders/{id}/batches', [YarnController::class, 'storeBatch']);
                Route::post('yarn/batches/{id}/inspect', [YarnController::class, 'inspectBatch']);

                Route::post('yarn/swatches', [YarnController::class, 'storeSwatch']);
                Route::post('yarn/swatches/{id}/decision', [YarnController::class, 'decideSwatch']);

                Route::post('yarn/test-reports', [YarnController::class, 'storeTestReport']);
                Route::post('yarn/issues', [YarnController::class, 'storeIssue']);

                Route::post('yarn/flow/pis/{id}/record', [YarnFlowController::class, 'record']);
                Route::post('yarn/flow/deliveries', [YarnFlowController::class, 'receive']);
                Route::post('yarn/flow/deliveries/{id}/confirm', [YarnFlowController::class, 'confirm']);

            });
        });

        // --------------------------------------------- capacity planning
        //
        // A machine serves one gauge and cannot be re-pointed, so capacity is a
        // pool per unit, gauge and month rather than one heap of minutes. An
        // order books against the pool that matches it, and sp_allocate_capacity
        // refuses a booking the month cannot take — unless overbooking is
        // switched on, in which case the month goes negative and says so.
        Route::middleware('module:capacity')->group(function () {
            // Declared before capacity/{id}.
            Route::get('capacity/summary', [CapacityController::class, 'summaryTotals']);
            Route::get('capacity/machines', [CapacityController::class, 'machines']);
            Route::get('capacity/standard-minutes', [CapacityController::class, 'standardMinutes']);
            Route::get('capacity', [CapacityController::class, 'index']);
            Route::get('capacity/{id}', [CapacityController::class, 'show']);

            Route::middleware('module:capacity,write')->group(function () {
                Route::post('capacity', [CapacityController::class, 'store']);
                Route::patch('capacity/{id}', [CapacityController::class, 'update']);
                Route::post('capacity/allocations', [CapacityController::class, 'allocate']);
                // Releasing minutes is a status change, never a deletion: the
                // month has to remember it was promised and to whom.
                Route::patch('capacity/allocations/{id}', [CapacityController::class, 'setAllocationStatus']);
            });
        });

        // ------------------------------------------------ quality control
        //
        // One inspection register across incoming material, the floors and
        // pre-shipment, so the defect trend reads across the factory rather
        // than per department.
        //
        // No endpoint here takes a verdict. An inspection is opened with its
        // counts, its findings are recorded, and sp_record_qc_inspection
        // decides what those findings mean against the checkpoint's limits —
        // one critical defect failing the lot whatever the limits say. An
        // inspector records findings, not conclusions, which is also what makes
        // the shipment gate in sp_release_shipment mean anything.
        Route::middleware('module:quality')->group(function () {
            // Declared before inspections/{id}, or these are read as ids.
            Route::get('inspections/summary', [QualityController::class, 'summaryTotals']);
            Route::get('inspections/defect-analysis', [QualityController::class, 'defectAnalysis']);
            Route::get('inspections/reference', [QualityController::class, 'reference']);
            Route::get('inspections', [QualityController::class, 'index']);
            Route::get('inspections/{id}', [QualityController::class, 'show']);
            // The yarn workflow — QC's part: stage 7.
            Route::get('quality/yarn/deliveries', [YarnFlowController::class, 'deliveries']);

            Route::middleware('module:quality,write')->group(function () {
                Route::post('quality/yarn/deliveries/{id}/qc', [YarnFlowController::class, 'qcReport']);
                Route::post('inspections', [QualityController::class, 'store']);
                Route::put('inspections/{id}/defects', [QualityController::class, 'recordDefects']);
                // Takes no body: the verdict is the database's.
                Route::post('inspections/{id}/decide', [QualityController::class, 'decide']);
                Route::post('inspections/{id}/reinspect', [QualityController::class, 'reinspect']);
                // Shipping against a failure is allowed, and recorded as a
                // concession with a reason rather than a rule quietly skipped.
                Route::post('inspections/{id}/concede', [QualityController::class, 'concede']);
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

            // The production flowchart (IE-PF-SWT-001): Phase 01 to 08B.
            Route::get('production/flow', [\App\Http\Controllers\ProductionFlowController::class, 'overview']);
            Route::get('production/flow/search', [\App\Http\Controllers\ProductionFlowController::class, 'search']);
            Route::get('production/flow/daily-report', [\App\Http\Controllers\ProductionFlowController::class, 'dailyReport']);
            Route::get('production/flow/orders/{poId}', [\App\Http\Controllers\ProductionFlowController::class, 'order'])->whereNumber('poId');
            Route::get('production/ie/setup', [\App\Http\Controllers\KnittingIeController::class, 'setup']);
            Route::get('production/ie/day', [\App\Http\Controllers\KnittingIeController::class, 'day']);
            Route::get('production/ie/month', [\App\Http\Controllers\KnittingIeController::class, 'month']);
            Route::get('production/ie/smv', [\App\Http\Controllers\KnittingIeController::class, 'smv']);
            Route::get('production/ie/goals', [\App\Http\Controllers\KnittingIeController::class, 'goals']);
            Route::get('production/flow/sections/{section}', [\App\Http\Controllers\ProductionFlowController::class, 'board'])->where('section', '[a-z]+');
        });

        Route::middleware('module:production,write')->group(function () {
            Route::post('production/plans', [ProductionController::class, 'storePlan']);
            Route::patch('production/plans/{id}', [ProductionController::class, 'updatePlan']);
            Route::post('production/progress', [ProductionController::class, 'recordProgress']);
            Route::patch('production/progress/{id}', [ProductionController::class, 'updateProgress']);
            Route::post('production/requisitions', [ProductionController::class, 'createRequisition']);

            Route::post('production/flow/orders/{poId}/entries', [\App\Http\Controllers\ProductionFlowController::class, 'record'])->whereNumber('poId');
            Route::put('production/ie/setup', [\App\Http\Controllers\KnittingIeController::class, 'saveSetup']);
            Route::put('production/ie/day', [\App\Http\Controllers\KnittingIeController::class, 'saveDay']);
            Route::put('production/ie/smv', [\App\Http\Controllers\KnittingIeController::class, 'saveSmv']);
            Route::put('production/ie/goals', [\App\Http\Controllers\KnittingIeController::class, 'saveGoal']);
            Route::put('production/flow/daily-report/extras', [\App\Http\Controllers\ProductionFlowController::class, 'saveReportExtras']);
            Route::post('production/flow/orders/{poId}/entries/batch', [\App\Http\Controllers\ProductionFlowController::class, 'recordMany'])->whereNumber('poId');
            Route::delete('production/flow/entries/{id}', [\App\Http\Controllers\ProductionFlowController::class, 'deleteEntry'])->whereNumber('id');
            Route::post('production/flow/orders/{poId}/setups', [\App\Http\Controllers\ProductionFlowController::class, 'setSetup'])->whereNumber('poId');
            Route::post('production/flow/orders/{poId}/setups/undo', [\App\Http\Controllers\ProductionFlowController::class, 'undoSetup'])->whereNumber('poId');
            Route::put('production/flow/orders/{poId}/route', [\App\Http\Controllers\ProductionFlowController::class, 'updateRoute'])->whereNumber('poId');
        });

        // ------------------------------------------- reading buyer documents
        //
        // A buyer's purchase order arrives as a PDF or a scan, goes to the
        // reading service, and lands in a queue for a merchandiser to confirm.
        // It belongs to merchandising because that is who answers for the order
        // that comes out of it.
        Route::middleware('module:merchandise')->group(function () {
            // The yarn workflow — the merchandiser's part: stages 3 to 5, and
            // what has become of the yarn since.
            Route::get('merchandise/yarn/orders', [YarnFlowController::class, 'orders']);
            Route::get('merchandise/yarn/requirement/{poId}', [YarnFlowController::class, 'requirement']);
            Route::get('merchandise/yarn/dyeing-orders', [YarnFlowController::class, 'dyeingOrders']);
            Route::get('merchandise/yarn/pis', [YarnFlowController::class, 'pis']);
            Route::get('merchandise/yarn/pis/{id}/file', [YarnFlowController::class, 'piFile'])->whereNumber('id');
            Route::get('merchandise/yarn/lines', [YarnFlowController::class, 'lines']);
            Route::get('merchandise/yarn/deliveries', [YarnFlowController::class, 'deliveries']);
            Route::middleware('module:merchandise,write')->group(function () {
                Route::post('merchandise/yarn/dyeing-orders', [YarnFlowController::class, 'placeDyeingOrder']);
                Route::post('merchandise/yarn/pis', [YarnFlowController::class, 'handOver']);
            });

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
        // The master schedule: the GM's workbook, which the factory runs on.
        // Every role reads it — as the spreadsheet, and as tables — and the
        // GM and the administrator keep it. Who reads and who writes is set on
        // Roles & Permissions, like any other module.
        Route::middleware('module:schedule')->group(function () {
            // The client's own planning workbook, served as the workbook: the
            // tabs along the bottom, the columns in their order, and the colour
            // key each month sheet prints above its rows.
            Route::get('master-schedule/tabs', [MasterScheduleController::class, 'tabs']);
            Route::get('master-schedule/month/{month}', [MasterScheduleController::class, 'month']);
            // The three worked sheets, served as grids rather than as lists.
            Route::get('master-schedule/sheet/{key}', [MasterScheduleController::class, 'sheet']);
            // The schedule as a spreadsheet: the workbook as it was last saved,
            // and the orders its rows are tied to, read fresh.
            Route::get('master-schedule/workbook', [MasterScheduleController::class, 'workbook']);
            Route::get('master-schedule/pictures/{hash}', [MasterScheduleController::class, 'picture']);
            // Changes made on the order form by somebody who does not keep the
            // schedule, waiting on the sheet for the GM.
            Route::get('master-schedule/changes', [MasterScheduleController::class, 'changes']);
            // A row's colour, painted by management or a merchandiser, who read
            // the sheet without keeping it. Who may use which colour is checked there.
            Route::patch('master-schedule/rows/{poId}/colour', [MasterScheduleController::class, 'colourRow']);

            Route::middleware('module:schedule,write')->group(function () {
                // The GM approves a waiting change, corrected or as asked, or
                // turns it down.
                Route::post('master-schedule/changes/{id}/approve', [MasterScheduleController::class, 'approveChange']);
                Route::post('master-schedule/changes/{id}/reject', [MasterScheduleController::class, 'rejectChange']);
                // A cell changed on the schedule is a change to the order, and
                // is written to the order rather than to a copy of it.
                Route::patch('master-schedule/rows/{poId}', [MasterScheduleController::class, 'updateRow']);
                // A row put on the sheet is an order raised, and a row taken
                // off it is an order withdrawn.
                Route::post('master-schedule/month/{month}/rows', [MasterScheduleController::class, 'insertRow']);
                Route::delete('master-schedule/rows/{poId}', [MasterScheduleController::class, 'deleteRow']);
                // The spreadsheet saves itself whole, writes a paste of many
                // rows in one go, and keeps the rows in the order they stand in.
                Route::put('master-schedule/workbook', [MasterScheduleController::class, 'saveWorkbook']);
                Route::put('master-schedule/pictures/{hash}', [MasterScheduleController::class, 'keepPicture']);
                Route::patch('master-schedule/rows', [MasterScheduleController::class, 'updateRows']);
                Route::put('master-schedule/month/{month}/order', [MasterScheduleController::class, 'reorder']);
            });
        });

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
