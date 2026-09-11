import { createBrowserRouter, Navigate } from "react-router"

import { RolesPage } from "@/pages/admin/RolesPage"
import { UsersPage } from "@/pages/admin/UsersPage"
import { AuthLayout } from "@/layouts/AuthLayout"
import { DashboardLayout } from "@/layouts/DashboardLayout"
import { FinishingStoreIssueLogPage } from "@/pages/finishing/FinishingStoreIssueLogPage"
import { KnittingDailyProgressPage } from "@/pages/knitting/KnittingDailyProgressPage"
import { KnittingIssuanceLogPage } from "@/pages/knitting/KnittingIssuanceLogPage"
import { KnittingPlanningPage } from "@/pages/knitting/KnittingPlanningPage"
import { KnittingRequisitionPage } from "@/pages/knitting/KnittingRequisitionPage"
import { LinkingStoreIssueLogPage } from "@/pages/linking/LinkingStoreIssueLogPage"
import { LinkingStoreRequisitionPage } from "@/pages/linking/LinkingStoreRequisitionPage"
import { FinishingPage } from "@/pages/production/FinishingPage"
import { KnittingPage } from "@/pages/production/KnittingPage"
import { LinkingPage } from "@/pages/production/LinkingPage"
import { ChangePasswordPage } from "@/pages/auth/ChangePasswordPage"
import { ForgotPasswordPage } from "@/pages/auth/ForgotPasswordPage"
import { LoginPage } from "@/pages/auth/LoginPage"
import { ResetPasswordPage } from "@/pages/auth/ResetPasswordPage"
import { NotFoundPage } from "@/pages/common/NotFoundPage"
import { UnauthorizedPage } from "@/pages/common/UnauthorizedPage"
import { ExecutiveDashboardPage } from "@/pages/dashboard/ExecutiveDashboardPage"
import {
  DesignDashboardPage,
  DesignReportsPage,
  DesignSettingsPage,
  DesignSubmittedPoListPage,
  DesignStylePoPage,
} from "@/pages/design/DesignModulePages"
import { MerchandiseListPage } from "@/pages/merchandise/MerchandiseListPage"
import { PoDocumentsPage } from "@/pages/merchandise/PoDocumentsPage"
import { PoReviewPage } from "@/pages/merchandise/PoReviewPage"
import { MerchandisePreBookingPage } from "@/pages/merchandise/MerchandisePreBookingPage"
import { SampleCyclePage } from "@/pages/sample/SampleCyclePage"
import { SampleDashboardPage } from "@/pages/sample/SampleDashboardPage"
import { SampleRoundsPage } from "@/pages/sample/SampleRoundsPage"
import { SampleStatusReportPage } from "@/pages/sample/SampleStatusReportPage"
import { MerchandiseMasterExcelPage } from "@/pages/merchandise/MerchandiseMasterExcelPage"
import { MerchandiseProductionPage } from "@/pages/merchandise/MerchandiseProductionPage"
import { MerchandiseSourcingPage } from "@/pages/merchandise/MerchandiseSourcingPage"
import { MerchandiseSupplierPage } from "@/pages/merchandise/MerchandiseSupplierPage"
import {
  MerchandiseDashboardPage,
  MerchandiseInventoryPage,
  MerchandiseStoreInventoryPage,
  MerchandiseSettingsPage,
  MerchandiseShipmentPage,
} from "@/pages/merchandise/MerchandiseModulePages"
import { UserProfilePage } from "@/pages/profile/UserProfilePage"
import { BwslDislProdSummeryPage } from "@/pages/reports/BwslDislProdSummeryPage"
import {
  ManagementPoDetailTrackerPage,
  MerchandiseManagementReportPage,
} from "@/pages/reports/ManagementPoDetailTrackerPage"
import { MonthlyConfirmedQtyPage } from "@/pages/reports/MonthlyConfirmedQtyPage"
import { InitialBookingCfmdBalancePage } from "@/pages/reports/InitialBookingCfmdBalancePage"
import { OrderSummaryPage } from "@/pages/reports/OrderSummaryPage"
import { ReportsPage } from "@/pages/reports/ReportsPage"
import { DefaultRedirect } from "@/routes/default-redirect"
import { ProtectedRoute } from "@/routes/protected-route"
import { StoreControlPage } from "@/pages/store/StoreControlPage"
import {
  StoreAccessoriesInspectionReportPage,
  StoreAccessoriesReceivingReportPage,
  StoreInspectionPage,
  StoreInventoryPage,
  StoreReportsPage,
} from "@/pages/store/StoreModulePages"
import { StorePoListPage } from "@/pages/store/StorePoListPage"
import { StoreReceiveAccessoriesPage } from "@/pages/store/StoreReceiveAccessoriesPage"
import { YarnControlPage } from "@/pages/yarn/YarnControlPage"
import { YarnCheckRequestsPage } from "@/pages/yarn/YarnCheckRequestsPage"
import { YarnSupplierOrderPage } from "@/pages/yarn/YarnSupplierOrderPage"
import { YarnDeliveryLogPage } from "@/pages/yarn/YarnDeliveryLogPage"
import { YarnBatchInspectionPage } from "@/pages/yarn/YarnBatchInspectionPage"
import { YarnIssueToKnittingPage } from "@/pages/yarn/YarnIssueToKnittingPage"
import { YarnPoListPage, YarnSwatchCardPage } from "@/pages/yarn/YarnAdditionalPages"
import {
  YarnSwatchPhysicalTestReportPage,
  YarnTestReportPage,
} from "@/pages/yarn/YarnReportPages"
import { YarnInventoryPage } from "@/pages/yarn/YarnModulePages"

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
                // Reading a buyer's purchase order. Declared before the review
                // route so "po-documents" is not read as a document id.
                path: "/merchandise/po-documents",
                element: <PoDocumentsPage />,
              },
              {
                path: "/merchandise/po-documents/:id",
                element: <PoReviewPage />,
              },
              {
                path: "/merchandise/pre-booking",
                element: <MerchandisePreBookingPage />,
              },
              {
                path: "/pre-booking",
                element: <Navigate to="/merchandise/pre-booking" replace />,
              },
              {
                path: "/merchandise/sourcing",
                element: <MerchandiseSourcingPage />,
              },
              {
                path: "/merchandise/supplier",
                element: <MerchandiseSupplierPage />,
              },
              {
                path: "/merchandise/production",
                element: <MerchandiseProductionPage />,
              },
              {
                path: "/merchandise/inventory",
                element: <Navigate to="/merchandise/inventory/yarn" replace />,
              },
              {
                path: "/merchandise/inventory/yarn",
                element: <MerchandiseInventoryPage />,
              },
              {
                path: "/merchandise/inventory/store",
                element: <MerchandiseStoreInventoryPage />,
              },
              {
                path: "/merchandise/shipment",
                element: <MerchandiseShipmentPage />,
              },
              {
                path: "/merchandise/report",
                element: <MerchandiseManagementReportPage />,
              },
              {
                path: "/merchandise/settings",
                element: <MerchandiseSettingsPage />,
              },
              {
                path: "/merchandise/master-excel",
                element: <MerchandiseMasterExcelPage />,
              },
            ],
          },
          {
            // A module of its own, at its own base route, open to the two roles
            // the database grants it: merchandising raises the samples, design
            // develops them. Both write.
            element: (
              <ProtectedRoute
                allowedRoles={["super_admin", "merchandising_user", "design_user"]}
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
              {
                path: "/design/dashboard",
                element: <DesignDashboardPage />,
              },
              {
                path: "/design/request-consumption",
                element: <DesignStylePoPage />,
              },
              {
                path: "/design/submitted-po-list",
                element: <DesignSubmittedPoListPage />,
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
              {
                path: "/yarn",
                element: <Navigate to="/yarn/dashboard" replace />,
              },
              {
                path: "/yarn/dashboard",
                element: <YarnControlPage />,
              },
              {
                path: "/yarn/po-list",
                element: <YarnPoListPage />,
              },
              {
                path: "/yarn/requisition",
                element: <YarnCheckRequestsPage />,
              },
              {
                path: "/yarn/receipt",
                element: <YarnDeliveryLogPage />,
              },
              {
                path: "/yarn/inspection",
                element: <YarnBatchInspectionPage />,
              },
              {
                path: "/yarn/report",
                element: <YarnTestReportPage />,
              },
              {
                path: "/yarn/report/swatch-physical",
                element: <YarnSwatchPhysicalTestReportPage />,
              },
              {
                path: "/yarn/inventory",
                element: <YarnInventoryPage />,
              },
              {
                path: "/yarn/swatch-card",
                element: <YarnSwatchCardPage />,
              },
              {
                path: "/yarn/check-requests",
                element: <Navigate to="/yarn/requisition" replace />,
              },
              {
                path: "/yarn/supplier-orders",
                element: <YarnSupplierOrderPage />,
              },
              {
                path: "/yarn/delivery-log",
                element: <Navigate to="/yarn/receipt" replace />,
              },
              {
                path: "/yarn/batch-inspection",
                element: <Navigate to="/yarn/inspection" replace />,
              },
              {
                path: "/yarn/issue-to-knitting",
                element: <YarnIssueToKnittingPage />,
              },
            ],
          },
          {
            element: <ProtectedRoute allowedRoles={["super_admin", "store_user"]} />,
            children: [
              {
                path: "/store",
                element: <StoreControlPage />,
              },
              {
                path: "/store/po-list",
                element: <StorePoListPage />,
              },
              {
                path: "/store/receive-accessories",
                element: <StoreReceiveAccessoriesPage />,
              },
              {
                path: "/store/requisitions",
                element: <Navigate to="/store/po-list" replace />,
              },
              {
                path: "/store/issue-log",
                element: <Navigate to="/store/po-list" replace />,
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
                path: "/store/inspection",
                element: <StoreInspectionPage />,
              },
              {
                path: "/store/inventory",
                element: <StoreInventoryPage />,
              },
              {
                path: "/store/floor-delivery",
                element: <Navigate to="/store/po-list" replace />,
              },
              {
                path: "/store/reports",
                element: <StoreReportsPage />,
              },
              {
                path: "/store/reports/accessories-inspection",
                element: <StoreAccessoriesInspectionReportPage />,
              },
              {
                path: "/store/reports/accessories-receiving",
                element: <StoreAccessoriesReceivingReportPage />,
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
            ],
          },
          {
            // The factory floor: yarn goes up to knitting, comes down to
            // linking, and leaves through finishing. Nobody works on it yet —
            // the client has no floor roles — so it is opened to the people who
            // watch it, and a floor role they add gets what they give it.
            element: (
              <ProtectedRoute
                allowedRoles={[
                  "super_admin",
                  "management_user",
                  "merchandising_user",
                  "gm_boss",
                ]}
              />
            ),
            children: [
              {
                path: "/production",
                element: <Navigate to="/production/knitting" replace />,
              },
              {
                path: "/production/knitting",
                element: <KnittingPage />,
              },
              {
                path: "/production/knitting/planning",
                element: <KnittingPlanningPage />,
              },
              {
                path: "/production/knitting/requisition",
                element: <KnittingRequisitionPage />,
              },
              {
                path: "/production/knitting/issuance",
                element: <KnittingIssuanceLogPage />,
              },
              {
                path: "/production/knitting/daily",
                element: <KnittingDailyProgressPage />,
              },
              {
                path: "/production/linking",
                element: <LinkingPage />,
              },
              {
                path: "/production/linking/requisition",
                element: <LinkingStoreRequisitionPage />,
              },
              {
                path: "/production/linking/issuance",
                element: <LinkingStoreIssueLogPage />,
              },
              {
                path: "/production/finishing",
                element: <FinishingPage />,
              },
              {
                path: "/production/finishing/issuance",
                element: <FinishingStoreIssueLogPage />,
              },
            ],
          },
          {
            element: <ProtectedRoute allowedRoles={["super_admin", "management_user"]} />,
            children: [
              {
                path: "/management",
                element: <ReportsPage />,
              },
              {
                path: "/management/po-tracker",
                element: <ManagementPoDetailTrackerPage />,
              },
              {
                path: "/management/order-booking-summary",
                element: <OrderSummaryPage />,
              },
              {
                path: "/management/bwsl-disl-prod-summery",
                element: <BwslDislProdSummeryPage />,
              },
              {
                path: "/management/month-wise-confirmed-qty",
                element: <MonthlyConfirmedQtyPage />,
              },
              {
                path: "/management/booking-cfmd-balance",
                element: <InitialBookingCfmdBalancePage />,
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
