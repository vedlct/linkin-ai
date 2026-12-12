import { createBrowserRouter, Navigate } from "react-router"

import { MerchandiseListPage } from "@/pages/merchandise/MerchandiseListPage"
import { MyPoRedirect } from "@/routes/my-po-redirect"

import { MasterSchedulePage } from "@/pages/admin/MasterSchedulePage"
import { RolesPage } from "@/pages/admin/RolesPage"
import { UsersPage } from "@/pages/admin/UsersPage"
import { AuthLayout } from "@/layouts/AuthLayout"
import { DailyProductionReportPage } from "@/pages/production/flow/DailyProductionReportPage"
import { IeDailyPage } from "@/pages/production/ie/IeDailyPage"
import { IeGoalsPage } from "@/pages/production/ie/IeGoalsPage"
import { IeReportsPage } from "@/pages/production/ie/IeReportsPage"
import { IeSetupPage } from "@/pages/production/ie/IeSetupPage"
import { IeSmvPage } from "@/pages/production/ie/IeSmvPage"
import { OrderFlowPage } from "@/pages/production/flow/OrderFlowPage"
import { ProductionFlowPage } from "@/pages/production/flow/ProductionFlowPage"
import { SectionBoardPage } from "@/pages/production/flow/SectionBoardPage"
import { FloorDashboardPage } from "@/pages/production/floor/FloorDashboardPage"
import { FloorIssueLogPage } from "@/pages/production/floor/FloorIssueLogPage"
import { FloorPlanningPage } from "@/pages/production/floor/FloorPlanningPage"
import { FloorRequisitionPage } from "@/pages/production/floor/FloorRequisitionPage"
import { BudgetCeilingsPage } from "@/pages/budget/BudgetCeilingsPage"
import { BudgetDashboardPage } from "@/pages/budget/BudgetDashboardPage"
import { ExchangeRatesPage } from "@/pages/budget/ExchangeRatesPage"
import { PiApprovalsPage } from "@/pages/budget/PiApprovalsPage"
import { PiDecisionsPage } from "@/pages/budget/PiDecisionsPage"
import { CommercialDashboardPage } from "@/pages/commercial/CommercialDashboardPage"
import { ExportsPage } from "@/pages/commercial/ExportsPage"
import { GoodsReceiptsPage } from "@/pages/commercial/GoodsReceiptsPage"
import { LettersOfCreditPage } from "@/pages/commercial/LettersOfCreditPage"
import { PaymentsPage } from "@/pages/commercial/PaymentsPage"
import { CapacityPlanningPage } from "@/pages/capacity/CapacityPlanningPage"
import { DefectAnalysisPage } from "@/pages/quality/DefectAnalysisPage"
import { InspectionRegisterPage } from "@/pages/quality/InspectionRegisterPage"
import { RequirementsPage } from "@/pages/sourcing/RequirementsPage"
import { SourcingDashboardPage } from "@/pages/sourcing/SourcingDashboardPage"
import { SupplierPiListPage } from "@/pages/sourcing/SupplierPiListPage"
import { DashboardLayout } from "@/layouts/DashboardLayout"
import { ChangePasswordPage } from "@/pages/auth/ChangePasswordPage"
import { ForgotPasswordPage } from "@/pages/auth/ForgotPasswordPage"
import { LoginPage } from "@/pages/auth/LoginPage"
import { ResetPasswordPage } from "@/pages/auth/ResetPasswordPage"
import { NotFoundPage } from "@/pages/common/NotFoundPage"
import { UnauthorizedPage } from "@/pages/common/UnauthorizedPage"
import { ExecutiveDashboardPage } from "@/pages/dashboard/ExecutiveDashboardPage"
import { DesignReportsPage, DesignSettingsPage } from "@/pages/design/DesignModulePages"
import { DesignRequestsPage } from "@/pages/design/DesignRequestsPage"
import { MasterDataPage } from "@/pages/merchandise/MasterDataPage"
import { BuyersSettingsPage } from "@/pages/settings/BuyersSettingsPage"
import { MaterialsSettingsPage } from "@/pages/settings/MaterialsSettingsPage"
import { StylesSettingsPage } from "@/pages/settings/StylesSettingsPage"
import { SuppliersSettingsPage } from "@/pages/settings/SuppliersSettingsPage"
import { MerchandiseSourcingViewPage } from "@/pages/merchandise/MerchandiseSourcingViewPage"
import { MerchandiseStockPage } from "@/pages/merchandise/MerchandiseStockPage"
import { PoEntryPage } from "@/pages/merchandise/PoEntryPage"
import { PoViewPage } from "@/pages/merchandise/PoViewPage"
import { PoReviewPage } from "@/pages/merchandise/PoReviewPage"
import { PoStructurePage } from "@/pages/merchandise/PoStructurePage"
import { MerchandiseDashboardPage } from "@/pages/merchandise/MerchandiseDashboardPage"
import { PreBookingPage } from "@/pages/merchandise/PreBookingPage"
import { ShipmentsPage } from "@/pages/merchandise/ShipmentsPage"
import { SampleCyclePage } from "@/pages/sample/SampleCyclePage"
import { SampleDashboardPage } from "@/pages/sample/SampleDashboardPage"
import { SampleRoundsPage } from "@/pages/sample/SampleRoundsPage"
import { SampleStatusReportPage } from "@/pages/sample/SampleStatusReportPage"
import { MerchandiseSettingsPage } from "@/pages/merchandise/MerchandiseSettingsPage"
import { UserProfilePage } from "@/pages/profile/UserProfilePage"
import { BookingVariancePage } from "@/pages/reports/BookingVariancePage"
import { ManagementDashboardPage } from "@/pages/reports/ManagementDashboardPage"
import { MerchandiseManagementReportPage } from "@/pages/reports/MerchandiseManagementReportPage"
import { MonthlyConfirmedPage } from "@/pages/reports/MonthlyConfirmedPage"
import { OrderBookingSummaryPage } from "@/pages/reports/OrderBookingSummaryPage"
import { PoTrackerPage } from "@/pages/reports/PoTrackerPage"
import { ProductionDashboardPage } from "@/pages/reports/ProductionDashboardPage"
import { ProductionSummaryPage } from "@/pages/reports/ProductionSummaryPage"
import { DefaultRedirect } from "@/routes/default-redirect"
import { StockLedgerPage } from "@/pages/production/StockLedgerPage"
import { TransfersPage } from "@/pages/production/TransfersPage"
import { ProtectedRoute } from "@/routes/protected-route"
import { StoreDashboardPage } from "@/pages/store/StoreDashboardPage"
import { StoreInventoryPage } from "@/pages/store/StoreInventoryPage"
import { StoreOrdersPage } from "@/pages/store/StoreOrdersPage"
import { StoreReceiptsPage } from "@/pages/store/StoreReceiptsPage"
import { StoreReportsPage } from "@/pages/store/StoreReportsPage"
import { StoreRequisitionQueuePage } from "@/pages/store/StoreRequisitionQueuePage"
import { DesignOrdersPage } from "@/pages/design/DesignOrdersPage"
import { MerchandiseYarnPiPage } from "@/pages/yarn/flow/MerchandiseYarnPiPage"
import { QualityYarnQcPage } from "@/pages/yarn/flow/QualityYarnQcPage"
import { YarnInventoryPage } from "@/pages/yarn/flow/YarnInventoryPage"
import { YarnSwatchCardsPage } from "@/pages/yarn/YarnSwatchCardsPage"
import { YarnPiHandoversPage } from "@/pages/yarn/flow/YarnPiHandoversPage"
import { YarnQcConfirmPage } from "@/pages/yarn/flow/YarnQcConfirmPage"
import { YarnReceiveDeliveryPage } from "@/pages/yarn/flow/YarnReceiveDeliveryPage"
import { ConsumptionHandovers } from "@/pages/design/ConsumptionHandovers"

const basename = import.meta.env.BASE_URL === "/" ? "/" : import.meta.env.BASE_URL.replace(/\/$/, "")

export const router = createBrowserRouter([
  {
    path: "/",
    element: <DefaultRedirect />,
  },
  {
    element: <AuthLayout />,
    children: [
      {
        path: "/login",
        element: <LoginPage />,
      },
      {
        path: "/forgot-password",
        element: <ForgotPasswordPage />,
      },
      {
        path: "/reset-password",
        element: <ResetPasswordPage />,
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: <DashboardLayout />,
        children: [
          {
            path: "/profile",
            element: <UserProfilePage />,
          },
          {
            // Outside every module gate: somebody on a temporary password is
            // held here, and holding them somewhere they cannot open would
            // leave them nowhere at all.
            path: "/change-password",
            element: <ChangePasswordPage />,
          },
          {
            children: [
              {
                path: "/dashboard",
                element: <ExecutiveDashboardPage />,
              },
            ],
          },
          {
            element: <ProtectedRoute allowedRoles={["super_admin", "merchandising_user"]} />,
            children: [
              {
                path: "/merchandise/dashboard",
                element: <MerchandiseDashboardPage />,
              },
              {
                path: "/merchandise",
                element: <MerchandiseListPage />,
              },
              {
                // Every consumption sheet merchandising asked Design for — still with
                // Design, waiting for approval, sent back or approved.
                path: "/merchandise/consumption",
                element: <DesignRequestsPage queue="merchandise" />,
              },
              {
                // One merchandiser's orders, month by month, as the schedule has them.
                path: "/merchandise/my-po",
                // Switched off: the PO list is the one view of the orders.
                element: <MyPoRedirect />,
              },
              {
                // Reading a buyer's purchase order is done on My PO now, where
                // the reading becomes a row or opens the full order form. The
                // old list page sends there. Declared before the review route
                // so "po-documents" is not read as a document id.
                path: "/merchandise/po-documents",
                element: <Navigate to="/merchandise/orders/new?upload=1" replace />,
              },
              {
                path: "/merchandise/po-documents/:id",
                element: <PoReviewPage />,
              },
              // Creating and editing an order, laid out as the GM's field sheet.
              {
                path: "/merchandise/orders/new",
                element: <PoEntryPage />,
              },
              {
                path: "/merchandise/orders/:id/edit",
                element: <PoEntryPage />,
              },
              // One order, all of it, to read — and to send on.
              {
                path: "/merchandise/orders/:id",
                element: <PoViewPage />,
              },
              // What a buyer's order carries beyond the colour and size grid.
              {
                path: "/merchandise/orders/:id/structure",
                element: <PoStructurePage />,
              },
              {
                path: "/merchandise/pre-booking",
                element: <PreBookingPage />,
              },
              {
                path: "/pre-booking",
                element: <Navigate to="/merchandise/pre-booking" replace />,
              },
              // Yarn and the store own buying and chasing. This answers the
              // merchandiser's question instead: has anybody bought what my
              // order needs, and will it be here in time.
              {
                path: "/merchandise/sourcing",
                element: <MerchandiseSourcingViewPage />,
              },
              // The four things everything else points at. Nothing can be
              // recorded until they exist, so they are one screen rather
              // than four buried ones.
              {
                path: "/merchandise/masters",
                element: <MasterDataPage />,
              },
              // ...and each of them also on its own, under Settings, because
              // somebody sent to add a buyer should not have to know that
              // buyers live behind a tab on a page called master data. Buyers
              // and styles are merchandising's to keep, which is the same
              // module the server checks before it will add one.
              //
              // The section's own route opens the first screen in it. The menu
              // only expands it, but a role whose whole menu is this section
              // would otherwise be sent somewhere that does not exist.
              {
                path: "/settings",
                element: <Navigate to="/settings/buyers" replace />,
              },
              {
                path: "/settings/buyers",
                element: <BuyersSettingsPage />,
              },
              {
                path: "/settings/styles",
                element: <StylesSettingsPage />,
              },
              {
                path: "/merchandise/supplier",
                element: <Navigate to="/merchandise/masters" replace />,
              },
              // The floors' own screens are the real ones; a merchandiser
              // reads them rather than keeping a second copy.
              {
                path: "/merchandise/production",
                element: <Navigate to="/production/transfers" replace />,
              },
              {
                path: "/merchandise/inventory",
                element: <Navigate to="/merchandise/inventory/yarn" replace />,
              },
              // The yarn inventory, read by the merchandisers whose PIs it
              // holds — in place of their own yarn inventory workbooks.
              {
                path: "/merchandise/inventory/yarn",
                element: <YarnInventoryPage merchandise />,
              },
              // The merchandiser's part of the yarn workflow: requirement, dyeing order
              // and the PI handed to the yarn controller.
              {
                path: "/merchandise/yarn-pi",
                element: <MerchandiseYarnPiPage />,
              },
              {
                path: "/merchandise/inventory/store",
                element: <MerchandiseStockPage category="Accessory" />,
              },
              // The container and its loading list — which is also what the
              // quality block on release reads.
              {
                path: "/merchandise/shipment",
                element: <ShipmentsPage />,
              },
              {
                path: "/merchandise/report",
                element: <MerchandiseManagementReportPage />,
              },
              {
                path: "/merchandise/settings",
                element: <MerchandiseSettingsPage />,
              },
              // The masters have a screen of their own now.
              {
                path: "/merchandise/master-excel",
                element: <Navigate to="/merchandise/masters" replace />,
              },
            ],
          },
          {
            // The gate. GM Boss sets a ceiling and decides every supplier
            // invoice against it; management reads the same screens without
            // being able to move a figure, which is what the module's read-only
            // grant in the database already says.
            //
            // Opening these screens is not authority to approve — that is
            // decided per approver in the database, and an approver who holds
            // none is refused at the moment of the decision rather than here.
            element: (
              <ProtectedRoute
                allowedRoles={["super_admin", "gm_boss", "management_user"]}
              />
            ),
            children: [
              {
                path: "/budget",
                element: <Navigate to="/budget/dashboard" replace />,
              },
              {
                path: "/budget/dashboard",
                element: <BudgetDashboardPage />,
              },
              {
                path: "/budget/ceilings",
                element: <BudgetCeilingsPage />,
              },
              {
                path: "/budget/approvals",
                element: <PiApprovalsPage />,
              },
              {
                path: "/budget/decisions",
                element: <PiDecisionsPage />,
              },
              {
                path: "/budget/exchange-rates",
                element: <ExchangeRatesPage />,
              },
            ],
          },
          {
            // Gauge-wise machine minutes. Merchandising plans against it and
            // management reads it; 017 grants both.
            element: (
              <ProtectedRoute
                allowedRoles={[
                  "super_admin",
                  "merchandising_user",
                  "management_user",
                  "planning_user",
                  "production_user",
                ]}
              />
            ),
            children: [
              {
                path: "/capacity",
                element: <Navigate to="/capacity/planning" replace />,
              },
              {
                path: "/capacity/planning",
                element: <CapacityPlanningPage />,
              },
            ],
          },
          {
            // One inspection register across the whole factory, and its own
            // role: the client's Q32 asked for QC to have a login apart from
            // the yarn and store departments that used to hold inspection.
            element: <ProtectedRoute allowedRoles={["super_admin", "qc_user"]} />,
            children: [
              {
                path: "/quality",
                element: <Navigate to="/quality/dashboard" replace />,
              },
              {
                path: "/quality/dashboard",
                element: <InspectionRegisterPage />,
              },
              {
                path: "/quality/defects",
                element: <DefectAnalysisPage />,
              },
              // QC's part of the yarn workflow: inspecting what yarn received.
              {
                path: "/quality/yarn",
                element: <QualityYarnQcPage />,
              },
              { path: "/quality/consumption", element: <ConsumptionHandovers door="quality" /> },
            ],
          },
          {
            // What happens after the price is approved: money out under a
            // credit or by transfer, and goods in against the invoice. Its own
            // module and its own role — the person who releases money is not
            // the person who negotiated the price or the one who approved it.
            element: (
              <ProtectedRoute allowedRoles={["super_admin", "commercial_user"]} />
            ),
            children: [
              {
                path: "/commercial",
                element: <Navigate to="/commercial/dashboard" replace />,
              },
              {
                path: "/commercial/dashboard",
                element: <CommercialDashboardPage />,
              },
              {
                path: "/commercial/payments",
                element: <PaymentsPage />,
              },
              {
                path: "/commercial/letters-of-credit",
                element: <LettersOfCreditPage />,
              },
              {
                path: "/commercial/goods-receipts",
                element: <GoodsReceiptsPage />,
              },
              {
                path: "/commercial/exports",
                element: <ExportsPage />,
              },
            ],
          },
          {
            // The document, rather than the decision. Merchandising and
            // sourcing both raise Performa Invoices; neither can decide on one.
            element: (
              <ProtectedRoute
                allowedRoles={["super_admin", "merchandising_user", "sourcing_user"]}
              />
            ),
            children: [
              {
                path: "/sourcing",
                element: <Navigate to="/sourcing/dashboard" replace />,
              },
              {
                path: "/sourcing/dashboard",
                element: <SourcingDashboardPage />,
              },
              {
                path: "/sourcing/requirements",
                element: <RequirementsPage />,
              },
              {
                path: "/sourcing/invoices",
                element: <SupplierPiListPage />,
              },
              // Suppliers and materials sit here rather than beside buyers and
              // styles, because sourcing is the module the server checks before
              // it will add one — the people who negotiated the lead time are
              // the people who know it.
              {
                path: "/sourcing/settings",
                element: <Navigate to="/settings/suppliers" replace />,
              },
              {
                path: "/settings/suppliers",
                element: <SuppliersSettingsPage />,
              },
              {
                path: "/settings/materials",
                element: <MaterialsSettingsPage />,
              },
            ],
          },
          {
            // A module of its own, at its own base route, open to the roles the
            // database grants it: merchandising raises the samples, design
            // develops them, and the sample room makes them. All three write.
            element: (
              <ProtectedRoute
                allowedRoles={[
                  "super_admin",
                  "merchandising_user",
                  "design_user",
                  "sample_user",
                ]}
              />
            ),
            children: [
              {
                path: "/sample",
                element: <Navigate to="/sample/dashboard" replace />,
              },
              {
                path: "/sample/dashboard",
                element: <SampleDashboardPage />,
              },
              {
                path: "/sample/rounds",
                element: <SampleRoundsPage />,
              },
              {
                path: "/sample/status-board",
                element: <SampleStatusReportPage />,
              },
              {
                path: "/sample/cycle",
                element: <SampleCyclePage />,
              },
              // The guide and every bookmark still say /samples. A moved route
              // should not become a dead link.
              {
                path: "/samples",
                element: <Navigate to="/sample/rounds" replace />,
              },
              {
                path: "/samples/status-board",
                element: <Navigate to="/sample/status-board" replace />,
              },
            ],
          },
          {
            element: <ProtectedRoute allowedRoles={["super_admin", "design_user"]} />,
            children: [
              {
                path: "/design",
                element: <Navigate to="/design/dashboard" replace />,
              },
              // One screen, three cuts of the same queue. The dashboard is the
              // whole of it with the counts on top, which for this module is
              // what a dashboard honestly is.
              {
                path: "/design/dashboard",
                element: <DesignRequestsPage queue="all" />,
              },
              {
                path: "/design/po-list",
                element: <DesignOrdersPage />,
              },
              {
                path: "/design/request-consumption",
                element: <DesignRequestsPage queue="design" />,
              },
              {
                path: "/design/submitted-po-list",
                element: <DesignRequestsPage queue="merchandising" />,
              },
              {
                path: "/design/request",
                element: <Navigate to="/design/request-consumption" replace />,
              },
              {
                path: "/design/consumption",
                element: <Navigate to="/design/request-consumption" replace />,
              },
              {
                path: "/design/style-po",
                element: <Navigate to="/design/request-consumption" replace />,
              },
              {
                path: "/design/reports",
                element: <DesignReportsPage />,
              },
              {
                path: "/design/settings",
                element: <DesignSettingsPage />,
              },
            ],
          },
          {
            element: <ProtectedRoute allowedRoles={["super_admin", "yarn_user"]} />,
            children: [
              // The yarn controller's part of the yarn workflow, in the order
              // the yarn moves: PI recorded, lot received, QC confirmed, stock.
              {
                path: "/yarn",
                element: <Navigate to="/yarn/pis" replace />,
              },
              {
                path: "/yarn/pis",
                element: <YarnPiHandoversPage />,
              },
              {
                path: "/yarn/receipt",
                element: <YarnReceiveDeliveryPage />,
              },
              { path: "/yarn/consumption", element: <ConsumptionHandovers door="yarn" /> },
              {
                path: "/yarn/inspection",
                element: <YarnQcConfirmPage />,
              },
              {
                path: "/yarn/inventory",
                element: <YarnInventoryPage />,
              },
              // Shade approval: the swatch knitted from a lot, sent to the buyer.
              {
                path: "/yarn/swatch-card",
                element: <YarnSwatchCardsPage />,
              },
              // Where the older yarn screens were, so old links still land.
              ...[
                ["/yarn/dashboard", "/yarn/pis"],
                ["/yarn/requisition", "/yarn/pis"],
                ["/yarn/check-requests", "/yarn/pis"],
                ["/yarn/po-list", "/yarn/pis"],
                ["/yarn/supplier-orders", "/yarn/pis"],
                ["/yarn/delivery-log", "/yarn/receipt"],
                ["/yarn/batch-inspection", "/yarn/inspection"],
                ["/yarn/report", "/yarn/inventory"],
                ["/yarn/report/swatch-physical", "/yarn/swatch-card"],
                ["/yarn/issue-to-knitting", "/yarn/inventory"],
              ].map(([path, to]) => ({ path, element: <Navigate to={to} replace /> })),
            ],
          },
          {
            element: <ProtectedRoute allowedRoles={["super_admin", "store_user"]} />,
            children: [
              {
                path: "/store",
                element: <StoreDashboardPage />,
              },
              {
                path: "/store/po-list",
                element: <StoreOrdersPage />,
              },
              // Entering a delivery and checking it are one conversation: the
              // challan is entered in the morning and walked round the shelf in
              // the afternoon, by the same person. Two screens would mean
              // finding the challan twice.
              {
                path: "/store/receive-accessories",
                element: <StoreReceiptsPage mode="receiving" />,
              },
              {
                path: "/store/inspection",
                element: <StoreReceiptsPage mode="inspection" />,
              },
              {
                path: "/store/requisitions",
                element: <StoreRequisitionQueuePage />,
              },
              {
                path: "/store/inventory",
                element: <StoreInventoryPage />,
              },
              {
                path: "/store/reports",
                element: <StoreReportsPage />,
              },
              // Where the module's own older paths pointed.
              {
                path: "/store/issue-log",
                element: <Navigate to="/store/requisitions" replace />,
              },
              {
                path: "/store/floor-delivery",
                element: <Navigate to="/store/requisitions" replace />,
              },
              {
                path: "/store/accessories-po",
                element: <Navigate to="/store/po-list" replace />,
              },
              {
                path: "/store/stock-receipt",
                element: <Navigate to="/store/receive-accessories" replace />,
              },
              {
                path: "/store/reports/accessories-inspection",
                element: <Navigate to="/store/reports" replace />,
              },
              {
                path: "/store/reports/accessories-receiving",
                element: <Navigate to="/store/reports" replace />,
              },
              {
                path: "/store/status-report",
                element: <Navigate to="/store/reports" replace />,
              },
            ],
          },
          {
            // Only the administrator, and the API says so too: every one of
            // these endpoints sits behind the admin module, so a role given
            // the menu but not the module still gets nowhere.
            element: <ProtectedRoute allowedRoles={["super_admin"]} />,
            children: [
              {
                path: "/admin",
                element: <Navigate to="/admin/users" replace />,
              },
              {
                path: "/admin/users",
                element: <UsersPage />,
              },
              {
                path: "/admin/roles",
                element: <RolesPage />,
              },
              // Where the schedule used to live, before everyone could read it.
              {
                path: "/admin/master-schedule",
                element: <Navigate to="/master-schedule" replace />,
              },
            ],
          },
          {
            // The GM's workbook. Open to every role: the server decides from
            // the schedule module who may read it and who may change it.
            children: [
              {
                path: "/master-schedule",
                element: <MasterSchedulePage />,
              },
              {
                // The tables view is gone; the spreadsheet is the schedule.
                path: "/master-schedule/table",
                element: <Navigate to="/master-schedule" replace />,
              },
            ],
          },
          {
            // The factory floor: yarn goes up to knitting, comes down to
            // linking, and leaves through finishing. The three floor roles and
            // the production manager work it; management, the GM, the planners
            // and merchandising watch it. Which of the floor's screens each one
            // actually gets is the server's answer, role by role.
            element: (
              <ProtectedRoute
                allowedRoles={[
                  "super_admin",
                  "management_user",
                  "merchandising_user",
                  "gm_boss",
                  "production_user",
                  "knitting_user",
                  "linking_user",
                  "finishing_user",
                  "planning_user",
                ]}
              />
            ),
            children: [
              {
                path: "/production",
                element: <Navigate to="/production/flow" replace />,
              },
              // The master flowchart (IE-PF-SWT-001): every order, one order
              // box by box, one board per section, and the daily report.
              {
                path: "/production/flow",
                element: <ProductionFlowPage />,
              },
              {
                path: "/production/flow/order/:poId",
                element: <OrderFlowPage />,
              },
              ...(["planning", "knitting", "linking", "trimming", "washing", "attachment", "sewing", "pqc", "finishing", "shipment"] as const).map((section) => ({
                path: `/production/flow/${section}`,
                element: <SectionBoardPage key={section} section={section} />,
              })),
              {
                path: "/production/daily-report",
                element: <DailyProductionReportPage />,
              },
              // The IE department's knitting sheets ("All Summary"): the
              // floor types the day, the reports add the month up.
              { path: "/production/ie", element: <IeReportsPage /> },
              { path: "/production/ie/daily", element: <IeDailyPage /> },
              { path: "/production/ie/smv", element: <IeSmvPage /> },
              { path: "/production/ie/goals", element: <IeGoalsPage /> },
              { path: "/production/ie/setup", element: <IeSetupPage /> },
              // Not a floor: the two screens that cut across all of them. The
              // ledger says why a balance is what it is, and the hand-overs say
              // where work in progress actually is.
              {
                path: "/production/ledger",
                element: <StockLedgerPage />,
              },
              {
                path: "/production/transfers",
                element: <TransfersPage />,
              },
              // The three floors keep the same four records and differ only by
              // the stage they are filtered on, which is how the API serves
              // them — so they are the same four screens with the stage passed
              // in, rather than three sets of near-identical pages.
              {
                path: "/production/knitting",
                element: (
                  <FloorDashboardPage
                    stage="Knitting"
                    planningRoute="/production/knitting/planning"
                    requisitionRoute="/production/knitting/requisition"
                  />
                ),
              },
              {
                path: "/production/knitting/planning",
                element: <FloorPlanningPage stage="Knitting" />,
              },
              {
                path: "/production/knitting/requisition",
                element: <FloorRequisitionPage stage="Knitting" />,
              },
              {
                path: "/production/knitting/issuance",
                element: <FloorIssueLogPage stage="Knitting" />,
              },
              {
                // The daily sheet is the flowchart's now.
                path: "/production/knitting/daily",
                element: <Navigate to="/production/daily-report" replace />,
              },
              {
                path: "/production/linking",
                element: (
                  <FloorDashboardPage
                    stage="Linking"
                    requisitionRoute="/production/linking/requisition"
                  />
                ),
              },
              {
                path: "/production/linking/requisition",
                element: <FloorRequisitionPage stage="Linking" />,
              },
              {
                path: "/production/linking/issuance",
                element: <FloorIssueLogPage stage="Linking" />,
              },
              {
                path: "/production/finishing",
                element: <FloorDashboardPage stage="Finishing" />,
              },
              {
                path: "/production/finishing/issuance",
                element: <FloorIssueLogPage stage="Finishing" />,
              },
            ],
          },
          {
            element: (
              <ProtectedRoute
                allowedRoles={["super_admin", "management_user", "gm_boss", "planning_user"]}
              />
            ),
            children: [
              {
                path: "/management",
                element: <ManagementDashboardPage />,
              },
              {
                path: "/management/production-dashboard",
                element: <ProductionDashboardPage />,
              },
              {
                path: "/management/po-tracker",
                element: <PoTrackerPage />,
              },
              {
                path: "/management/order-booking-summary",
                element: <OrderBookingSummaryPage />,
              },
              {
                path: "/management/bwsl-disl-prod-summery",
                element: <ProductionSummaryPage />,
              },
              {
                path: "/management/month-wise-confirmed-qty",
                element: <MonthlyConfirmedPage />,
              },
              {
                path: "/management/booking-cfmd-balance",
                element: <BookingVariancePage />,
              },
            ],
          },
          {
            path: "/unauthorized",
            element: <UnauthorizedPage />,
          },
        ],
      },
    ],
  },
  {
    path: "*",
    element: <NotFoundPage />,
  },
], {
  basename,
})
