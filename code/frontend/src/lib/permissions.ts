import {
  Banknote,
  BarChart3,
  Boxes,
  Cable,
  CalendarDays,
  CheckCircle,
  ClipboardCheck,
  CircleDollarSign,
  ClipboardList,
  Cog,
  FileSignature,
  Gavel,
  Package,
  FileSearch,
  Gauge,
  Handshake,
  Layers3,
  NotebookText,
  Factory,
  Shirt,
  List,
  ScanText,
  Palette,
  ScanSearch,
  Settings,
  ShieldCheck,
  Ship,
  ShoppingBag,
  Truck,
  UserCog,
  Wallet,
  Warehouse,
} from "lucide-react"

import type { AppModuleKey, UserRole } from "@/types/auth"
import type { NavigationChildItem, NavigationItem } from "@/types/navigation"

export const roleLabels: Record<UserRole, string> = {
  super_admin: "Admin",
  merchandising_user: "Merchandising User",
  design_user: "Design User",
  yarn_user: "Yarn User",
  store_user: "Store User",
  management_user: "Management User",
  gm_boss: "GM Boss",
  commercial_user: "Commercial User",
  qc_user: "QC User",
  sourcing_user: "Sourcing User",
}

export const dashboardNavigation: NavigationItem[] = [
  {
    label: "Main Dashboard",
    to: "/dashboard",
    icon: Gauge,
    module: "dashboard",
    allowedRoles: [
      "super_admin",
      "merchandising_user",
      "design_user",
      "yarn_user",
      "store_user",
      "management_user",
    ],
    children: [{ label: "Overview", to: "/dashboard", icon: Gauge }],
  },
  {
    // The architecture gives the Sample module its own base route and its own
    // dashboard, and the database grants it to design as well as merchandising.
    label: "Sample",
    to: "/sample/dashboard",
    icon: Layers3,
    module: "sample",
    allowedRoles: ["super_admin", "merchandising_user", "design_user"],
    children: [
      { label: "Dashboard", to: "/sample/dashboard", icon: Gauge },
      { label: "Sample Rounds", to: "/sample/rounds", icon: Layers3 },
      { label: "Sample Cycle", to: "/sample/cycle", icon: ScanSearch },
      { label: "Status Board", to: "/sample/status-board", icon: ClipboardList },
    ],
  },
  {
    label: "Merchandise",
    to: "/merchandise",
    icon: Handshake,
    module: "merchandise",
    allowedRoles: ["super_admin", "merchandising_user"],
    children: [
      { label: "Dashboard", to: "/merchandise/dashboard", icon: Gauge },
      { label: "PO List", to: "/merchandise", icon: List },
      { label: "Read a Buyer PO", to: "/merchandise/po-documents", icon: ScanText },
      // Buyers, suppliers, styles and materials. Everything else points at
      // them, so nothing can be recorded until they exist.
      { label: "Master Data", to: "/merchandise/masters", icon: Boxes },
      { label: "Pre-booking", to: "/merchandise/pre-booking", icon: Layers3 },
      { label: "Sourcing", to: "/merchandise/sourcing", icon: ShoppingBag },
      { label: "Supplier", to: "/merchandise/supplier", icon: ShoppingBag },
      {
        label: "Production",
        to: "/merchandise/production",
        icon: ClipboardList,
      },
      {
        label: "Inventory",
        to: "/merchandise/inventory",
        icon: Boxes,
        children: [
          { label: "Yarn", to: "/merchandise/inventory/yarn", icon: Cable },
          { label: "Store", to: "/merchandise/inventory/store", icon: Package },
        ],
      },
      { label: "Shipment", to: "/merchandise/shipment", icon: Truck },
      { label: "Report", to: "/merchandise/report", icon: BarChart3 },
      // Still scaffolding: a page of headings describing settings that do not
      // exist yet. Greyed out rather than removed, because the client's screens
      // table names it and its absence would read as an oversight.
      { label: "Settings", to: "/merchandise/settings", icon: Settings, comingSoon: true },
    ],
  },
  {
    label: "Design",
    to: "/design/dashboard",
    icon: Palette,
    module: "design",
    allowedRoles: ["super_admin", "design_user"],
    children: [
      // All three read the same consumption sheets from the server, filtered to
      // whose move it is: everything, Design's queue, and the ones handed back
      // to merchandising.
      { label: "Dashboard", to: "/design/dashboard", icon: Gauge },
      {
        label: "Consumption Required",
        to: "/design/request-consumption",
        icon: ClipboardList,
      },
      {
        label: "Submitted PO List",
        to: "/design/submitted-po-list",
        icon: CheckCircle,
      },
      // These two are still scaffolding — a draft sheet and a page of headings.
      { label: "Reports", to: "/design/reports", icon: BarChart3, comingSoon: true },
      { label: "Settings", to: "/design/settings", icon: Settings, comingSoon: true },
    ],
  },
  {
    label: "Yarn",
    to: "/yarn/dashboard",
    icon: Cable,
    module: "yarn",
    allowedRoles: ["super_admin", "yarn_user"],
    // In the order the work happens: ask, buy, receive, inspect, get the shade
    // approved, and only then send it up.
    children: [
      { label: "Dashboard", to: "/yarn/dashboard", icon: Gauge },
      { label: "Requisition", to: "/yarn/requisition", icon: CheckCircle },
      { label: "PO List", to: "/yarn/po-list", icon: List },
      { label: "Receive Yarn", to: "/yarn/receipt", icon: Truck },
      { label: "Inspection", to: "/yarn/inspection", icon: FileSearch },
      { label: "Swatch Card", to: "/yarn/swatch-card", icon: CheckCircle },
      { label: "Report", to: "/yarn/report", icon: BarChart3 },
      { label: "Inventory", to: "/yarn/inventory", icon: Boxes },
      { label: "Issue to Floor", to: "/yarn/issue-to-knitting", icon: Truck },
    ],
  },
  {
    label: "Store",
    to: "/store",
    icon: Warehouse,
    module: "store",
    allowedRoles: ["super_admin", "store_user"],
    // In the order the work happens: what is expected, what arrived, whether it
    // is any good, what the floors want, what is left.
    children: [
      { label: "Dashboard", to: "/store", icon: Gauge },
      { label: "PO List", to: "/store/po-list", icon: ClipboardList },
      { label: "Receive Accessories", to: "/store/receive-accessories", icon: Truck },
      { label: "Inspection", to: "/store/inspection", icon: FileSearch },
      { label: "Floor Requests", to: "/store/requisitions", icon: ClipboardList },
      { label: "Inventory", to: "/store/inventory", icon: Boxes },
      { label: "Reports", to: "/store/reports", icon: Truck },
    ],
  },
  {
    // The document half of the gate: a Performa Invoice is raised, priced and
    // sent here. Merchandising and sourcing both hold the module; neither can
    // decide on what they send, which is the separation the whole control rests
    // on.
    label: "Sourcing",
    to: "/sourcing/dashboard",
    icon: ShoppingBag,
    module: "sourcing",
    allowedRoles: ["super_admin", "merchandising_user", "sourcing_user"],
    children: [
      { label: "Dashboard", to: "/sourcing/dashboard", icon: Gauge },
      // Q17 — the store is checked before anything is bought, so the
      // requirement comes before the invoice in the menu as well as in the work.
      { label: "Requirements", to: "/sourcing/requirements", icon: Boxes },
      { label: "Performa Invoices", to: "/sourcing/invoices", icon: FileSearch },
    ],
  },
  {
    // The control the client asked for in Rev 3: no money reaches a supplier
    // without GM Boss having approved the price against a ceiling. Management
    // holds the module read-only — the database grants it that way — so the
    // same screens show without the buttons doing anything.
    label: "Budget",
    to: "/budget/dashboard",
    icon: Wallet,
    module: "budget",
    allowedRoles: ["super_admin", "gm_boss", "management_user"],
    children: [
      { label: "Dashboard", to: "/budget/dashboard", icon: Gauge },
      { label: "Budgets", to: "/budget/ceilings", icon: Wallet },
      { label: "PI Approvals", to: "/budget/approvals", icon: Gavel },
      { label: "Decision Record", to: "/budget/decisions", icon: NotebookText },
      { label: "Exchange Rates", to: "/budget/exchange-rates", icon: CircleDollarSign },
    ],
  },
  {
    // After the price is approved: the money out and the goods in. A separate
    // module and a separate role from both the negotiation and the approval —
    // the person who releases a payment is neither of the other two.
    label: "Commercial",
    to: "/commercial/dashboard",
    icon: Banknote,
    module: "commercial",
    allowedRoles: ["super_admin", "commercial_user"],
    children: [
      { label: "Dashboard", to: "/commercial/dashboard", icon: Gauge },
      { label: "Payments", to: "/commercial/payments", icon: Banknote },
      { label: "Letters of Credit", to: "/commercial/letters-of-credit", icon: FileSignature },
      { label: "Goods Receipts", to: "/commercial/goods-receipts", icon: Truck },
      // The selling half: documents out, proceeds back.
      { label: "Exports", to: "/commercial/exports", icon: Ship },
    ],
  },
  {
    // Machine minutes by gauge and month. A machine serves one gauge and
    // cannot be re-pointed, so the plan is per gauge — free machines at 12
    // gauge are no help to an order that needs 7.
    label: "Capacity",
    to: "/capacity/planning",
    icon: Cog,
    module: "capacity",
    allowedRoles: ["super_admin", "merchandising_user", "management_user"],
    children: [{ label: "Planning Board", to: "/capacity/planning", icon: CalendarDays }],
  },
  {
    // One inspection register rather than an inspection screen inside each
    // department — which is what lets the defect trend be read across the
    // factory. Q32: QC holds a login of its own.
    label: "Quality",
    to: "/quality/dashboard",
    icon: ShieldCheck,
    module: "quality",
    allowedRoles: ["super_admin", "qc_user"],
    children: [
      { label: "Inspections", to: "/quality/dashboard", icon: ClipboardCheck },
      { label: "Defect Analysis", to: "/quality/defects", icon: BarChart3 },
    ],
  },
  {
    // Yarn goes up to Knitting, comes down to Linking, and leaves through
    // Finishing. One module rather than three: the floors share a store and a
    // set of requisitions, and a factory that wants to give the knitting
    // incharge his own login can make that role on the Roles screen and hand
    // him the Knitting screens alone.
    label: "Production",
    to: "/production/knitting",
    icon: Factory,
    module: "production",
    allowedRoles: ["super_admin", "management_user", "merchandising_user", "gm_boss"],
    children: [
      {
        label: "Knitting",
        to: "/production/knitting",
        icon: Factory,
        children: [
          { label: "Planning", to: "/production/knitting/planning", icon: CalendarDays },
          { label: "Store Requisition", to: "/production/knitting/requisition", icon: ClipboardList },
          { label: "Issuance Log", to: "/production/knitting/issuance", icon: Truck },
          { label: "Daily Progress", to: "/production/knitting/daily", icon: BarChart3 },
        ],
      },
      {
        label: "Linking",
        to: "/production/linking",
        icon: Cable,
        children: [
          { label: "Store Requisition", to: "/production/linking/requisition", icon: ClipboardList },
          { label: "Store Issue Log", to: "/production/linking/issuance", icon: Truck },
        ],
      },
      {
        label: "Finishing",
        to: "/production/finishing",
        icon: Shirt,
        children: [
          { label: "Store Issue Log", to: "/production/finishing/issuance", icon: Truck },
        ],
      },
      // The two that cut across the floors rather than belonging to one.
      { label: "Floor Hand-overs", to: "/production/transfers", icon: Truck },
      { label: "Stock Ledger", to: "/production/ledger", icon: BarChart3 },
    ],
  },
  {
    label: "Management",
    to: "/management",
    icon: BarChart3,
    module: "reports",
    allowedRoles: ["super_admin", "management_user"],
    children: [
      { label: "Dashboard", to: "/management", icon: Gauge },
      { label: "PO Tracker", to: "/management/po-tracker", icon: ScanSearch },
      {
        label: "Booking + CFMD + Balance",
        to: "/management/booking-cfmd-balance",
        icon: Boxes,
      },
      {
        label: "Order Summary",
        to: "/management/order-booking-summary",
        icon: NotebookText,
      },
      {
        label: "BWSL&DISL Prod Summery",
        to: "/management/bwsl-disl-prod-summery",
        icon: Factory,
      },
      {
        label: "Month Wise Confirmed Qty",
        to: "/management/month-wise-confirmed-qty",
        icon: CalendarDays,
      },
    ],
  },
  {
    // Last in the menu, and behind its own module: the people who can add and
    // remove accounts are not the people who use the system every day.
    label: "Administration",
    to: "/admin/users",
    icon: ShieldCheck,
    module: "admin",
    allowedRoles: ["super_admin"],
    children: [
      { label: "People", to: "/admin/users", icon: UserCog },
      { label: "Roles & Permissions", to: "/admin/roles", icon: ShieldCheck },
    ],
  },
]

export function hasRoleAccess(userRole: UserRole, allowedRoles?: UserRole[]) {
  if (!allowedRoles || allowedRoles.length === 0) {
    return true
  }

  return allowedRoles.includes(userRole)
}

function flattenNavigationChildren(
  parentItem: NavigationItem,
  children: NavigationChildItem[]
): NavigationItem[] {
  // The parent's own children are dropped: each child becomes an item in its
  // own right, and carrying the list along would nest the menu inside itself.
  const baseItem: Omit<NavigationItem, "children"> = { ...parentItem }

  delete (baseItem as Partial<NavigationItem>).children

  return children.map((child) => ({
    ...baseItem,
    label: child.label,
    to: child.to,
    icon: child.icon ?? parentItem.icon,
    // Carried deliberately: this flag decides whether a screen can be opened at
    // all. Dropping it here left every section child looking ready to anyone
    // but the administrator — the one role whose menu is not flattened, and so
    // the one place the mistake never showed.
    comingSoon: child.comingSoon ?? parentItem.comingSoon,
    ...(child.children?.length ? { children: child.children } : {}),
  }))
}

export function hasModuleAccess(
  permissions: AppModuleKey[] | undefined,
  moduleKey: AppModuleKey
) {
  return permissions?.includes(moduleKey) ?? false
}

export function isPrivilegedSidebarRole(userRole: UserRole) {
  return userRole === "super_admin"
}

/**
 * Whether a menu item is one this person may open.
 *
 * `screens` is the list of routes the server hands back with the session. It is
 * undefined on a session stored before screen permissions existed, and on that
 * one the module decides — which is exactly how the system behaved then, so an
 * old session shows the old menu rather than an empty one.
 */
function canOpenScreen(route: string, screens?: string[]) {
  return screens === undefined || screens.includes(route)
}

/**
 * Drop the children this person is kept off, and the parents left with none.
 *
 * A section whose every item has been taken away is not an empty section — it
 * is a section that should not be in the menu at all.
 */
function pruneToAllowedScreens(
  items: NavigationItem[],
  screens?: string[]
): NavigationItem[] {
  if (screens === undefined) {
    return items
  }

  const pruneChildren = (children: NavigationChildItem[]): NavigationChildItem[] =>
    children
      .map((child) => {
        const grandchildren = child.children?.length
          ? pruneChildren(child.children)
          : undefined

        return {
          ...child,
          ...(grandchildren ? { children: grandchildren } : {}),
        }
      })
      .filter(
        (child) =>
          canOpenScreen(child.to, screens) || Boolean(child.children?.length)
      )

  return items
    .map((item) => {
      const children = item.children?.length ? pruneChildren(item.children) : undefined

      return {
        ...item,
        ...(children ? { children } : {}),
      }
    })
    .filter((item) =>
      item.children ? item.children.length > 0 : canOpenScreen(item.to, screens)
    )
}

export function getNavigationForUser(
  userRole: UserRole,
  permissions: AppModuleKey[] = [],
  screens?: string[]
) {
  const allowedItems = pruneToAllowedScreens(
    dashboardNavigation.filter((item) => permissions.includes(item.module)),
    screens
  )

  if (isPrivilegedSidebarRole(userRole)) {
    return allowedItems
  }

  return allowedItems.flatMap((item) => {
    if (item.module === "dashboard") {
      return []
    }

    if (!item.children?.length) {
      return [
        {
          ...item,
        },
      ]
    }

    return flattenNavigationChildren(item, item.children)
  })
}

export function getDefaultRoute(
  userRole: UserRole,
  permissions: AppModuleKey[] | undefined = [],
  screens?: string[]
) {
  return getNavigationForUser(userRole, permissions, screens)[0]?.to ?? "/login"
}







