import {
  Banknote,
  BookOpen,
  FileText,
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
  Workflow,
  Scissors,
  Droplets,
  Paperclip,
  Target,
  Timer,
  PenLine,
} from "lucide-react"

import { userRoles, type AppModuleKey, type UserRole } from "@/types/auth"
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
  production_user: "Production Manager",
  knitting_user: "Knitting In-charge",
  linking_user: "Linking In-charge",
  finishing_user: "Finishing In-charge",
  sample_user: "Sample Room User",
  planning_user: "Planning User",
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
      "production_user",
      "knitting_user",
      "linking_user",
      "finishing_user",
      "sample_user",
      "planning_user",
    ],
    children: [{ label: "Overview", to: "/dashboard", icon: Gauge }],
  },
  {
    // The GM's workbook, which the factory runs on, as the spreadsheet. Everyone
    // reads it; the GM and the administrator keep it.
    label: "Master Schedule",
    to: "/master-schedule",
    icon: CalendarDays,
    module: "schedule",
    // Every role: the server decides from the schedule module who reads it —
    // except the yarn and design portals, which getNavigationForUser keeps it from.
    allowedRoles: [...userRoles],
  },
  {
    // The architecture gives the Sample module its own base route and its own
    // dashboard, and the database grants it to design as well as merchandising.
    label: "Sample",
    to: "/sample/dashboard",
    icon: Layers3,
    module: "sample",
    allowedRoles: ["super_admin", "merchandising_user", "design_user", "sample_user"],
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
      { label: "Consumption Sheets", to: "/merchandise/consumption", icon: ClipboardList },
      { label: "Yarn PI", to: "/merchandise/yarn-pi", icon: Cable },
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
      // Where the things everything else points at are set up. Buyers and
      // styles have a screen each, because "add a buyer" should be one item in
      // the menu rather than a tab on a page called master data; the tabbed
      // page stays for anyone who wants all four in front of them at once.
      //
      // Suppliers and materials are not here: they belong to sourcing, and are
      // under that section's Settings for the same reason the server checks the
      // sourcing module before it will add one.
      {
        // Buyers, styles and the rest of the lists an order is built from.
        label: "Master Data",
        to: "/settings",
        icon: Settings,
        children: [
          { label: "Buyers", to: "/settings/buyers", icon: Handshake },
          { label: "Styles", to: "/settings/styles", icon: Shirt },
          { label: "All Master Data", to: "/merchandise/masters", icon: Boxes },
          // Still scaffolding: a page of headings describing preferences that
          // do not exist yet. Greyed out rather than removed, because the
          // client's screens table names it.
          {
            label: "Preferences",
            to: "/merchandise/settings",
            icon: Cog,
            comingSoon: true,
          },
        ],
      },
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
      { label: "PO List", to: "/design/po-list", icon: List },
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
    to: "/yarn/pis",
    icon: Cable,
    module: "yarn",
    allowedRoles: ["super_admin", "yarn_user"],
    // The yarn controller's part of the yarn workflow, in the order the yarn
    // moves: the merchandiser's PI is recorded, the lot received, QC's result
    // confirmed, and the inventory read.
    children: [
      { label: "PI Handovers", to: "/yarn/pis", icon: FileText },
      { label: "Consumption Handovers", to: "/yarn/consumption", icon: FileText },
      { label: "Receive Yarn", to: "/yarn/receipt", icon: Truck },
      { label: "QC Confirmation", to: "/yarn/inspection", icon: ClipboardCheck },
      { label: "Yarn Inventory", to: "/yarn/inventory", icon: BookOpen },
      { label: "Swatch Card", to: "/yarn/swatch-card", icon: Palette },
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
      // The two masters sourcing owns, a screen each. See the note on the
      // merchandise section's Settings.
      {
        label: "Master Data",
        to: "/sourcing/settings",
        icon: Settings,
        children: [
          { label: "Suppliers", to: "/settings/suppliers", icon: ShoppingBag },
          { label: "Materials", to: "/settings/materials", icon: Package },
        ],
      },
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
    allowedRoles: [
      "super_admin",
      "merchandising_user",
      "management_user",
      "planning_user",
      "production_user",
    ],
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
      { label: "Yarn QC", to: "/quality/yarn", icon: Cable },
      { label: "Consumption QC", to: "/quality/consumption", icon: ClipboardCheck },
    ],
  },
  {
    // Yarn goes up to Knitting, comes down to Linking, and leaves through
    // Finishing. One module rather than three: the floors share a store and a
    // set of requisitions, and a factory that wants to give the knitting
    // incharge his own login can make that role on the Roles screen and hand
    // him the Knitting screens alone.
    label: "Production",
    to: "/production/flow",
    icon: Factory,
    module: "production",
    allowedRoles: [
      "super_admin",
      "management_user",
      "merchandising_user",
      "gm_boss",
      "production_user",
      "knitting_user",
      "linking_user",
      "finishing_user",
      "planning_user",
    ],
    children: [
      // The master flowchart, Phase 01 to 08B.
      { label: "Production Flow", to: "/production/flow", icon: Workflow },
      { label: "Daily Production Report", to: "/production/daily-report", icon: BarChart3 },
      // The IE department's knitting workbook ("All Summary").
      {
        label: "IE (Knitting)",
        to: "/production/ie",
        icon: Gauge,
        children: [
          { label: "IE Reports", to: "/production/ie", icon: BarChart3 },
          { label: "Daily Entry", to: "/production/ie/daily", icon: PenLine },
          { label: "Style SMV", to: "/production/ie/smv", icon: Timer },
          { label: "Efficiency Goals", to: "/production/ie/goals", icon: Target },
          { label: "Floors & Blocks", to: "/production/ie/setup", icon: Cog },
        ],
      },
      {
        label: "Enter Work",
        to: "/production/flow/knitting",
        icon: Workflow,
        children: [
          { label: "01 · Planning & Size Set", to: "/production/flow/planning", icon: CalendarDays },
          { label: "02 · Knitting", to: "/production/flow/knitting", icon: Factory },
          { label: "03 · Linking", to: "/production/flow/linking", icon: Cable },
          { label: "04 · Trimming & Mending", to: "/production/flow/trimming", icon: Scissors },
          { label: "05 · Washing", to: "/production/flow/washing", icon: Droplets },
          { label: "05B · Attachment", to: "/production/flow/attachment", icon: Paperclip },
          { label: "06 · Sewing", to: "/production/flow/sewing", icon: Shirt },
          { label: "07 · PQC & Pressing", to: "/production/flow/pqc", icon: ClipboardCheck },
          { label: "08A · Finishing & Packing", to: "/production/flow/finishing", icon: Package },
          { label: "08B · Final Inspection & Shipment", to: "/production/flow/shipment", icon: Ship },
        ],
      },
      {
        label: "Knitting",
        to: "/production/knitting",
        icon: Factory,
        children: [
          { label: "Planning", to: "/production/knitting/planning", icon: CalendarDays },
          { label: "Store Requisition", to: "/production/knitting/requisition", icon: ClipboardList },
          { label: "Issuance Log", to: "/production/knitting/issuance", icon: Truck },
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
    // The GM reads the production dashboard; the reports module already
    // grants gm_boss read access on the server.
    allowedRoles: ["super_admin", "management_user", "gm_boss", "planning_user"],
    children: [
      { label: "Dashboard", to: "/management", icon: Gauge },
      { label: "Production Dashboard", to: "/management/production-dashboard", icon: Factory },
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

/**
 * The yarn and design portals keep to their own work: the master schedule is
 * not in their menu and not where they land, whatever the schedule module says.
 */
const KEPT_OFF: Partial<Record<UserRole, AppModuleKey[]>> = {
  yarn_user: ["schedule"],
  design_user: ["schedule"],
  // The floors' own screens — knitting, linking, finishing, the planning
  // board — are the floors' work, not merchandising's.
  merchandising_user: ["production", "capacity"],
}

/** Single screens a role is kept off, though it keeps the rest of the section. */
const SCREENS_KEPT_OFF: Partial<Record<UserRole, string[]>> = {
}

/**
 * A role's own work first. A merchandiser opens on the orders, then the
 * schedule they feed, then the samples and the buying behind them.
 */
const FIRST: Partial<Record<UserRole, AppModuleKey[]>> = {
  merchandising_user: ["merchandise", "schedule", "sample", "sourcing"],
}

/**
 * Roles whose menu keeps its sections. The menu is flattened for a role that
 * works in one part of the system; one that works across several reads three
 * "Dashboard"s and two "Settings" in a row unless each sits under its heading.
 */
const GROUPED: UserRole[] = ["merchandising_user"]

export function getNavigationForUser(
  userRole: UserRole,
  permissions: AppModuleKey[] = [],
  screens?: string[]
) {
  const keptOff = KEPT_OFF[userRole] ?? []
  const offScreens = SCREENS_KEPT_OFF[userRole] ?? []
  const allowedItems = pruneToAllowedScreens(
    dashboardNavigation
      .filter((item) => permissions.includes(item.module) && !keptOff.includes(item.module))
      .map((item) =>
        offScreens.length && item.children
          ? { ...item, children: item.children.filter((child) => !offScreens.includes(child.to)) }
          : item
      ),
    screens
  )

  const first = FIRST[userRole] ?? []
  const rank = (item: NavigationItem) => {
    const at = first.indexOf(item.module)
    return at === -1 ? first.length : at
  }
  const ordered = first.length
    ? allowedItems.map((item, index) => ({ item, index })).sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index).map(({ item }) => item)
    : allowedItems

  if (isPrivilegedSidebarRole(userRole)) {
    return ordered
  }

  // The overview is the administrator's; a sectioned menu leaves it out as the
  // flattened one always has.
  if (GROUPED.includes(userRole)) {
    return ordered.filter((item) => item.module !== "dashboard")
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
  // A merchandiser starts on their own orders, where they can open them.
  if (userRole === "merchandising_user" && canOpenScreen("/merchandise", screens)) {
    return "/merchandise"
  }

  // Design starts on its own queue, not on the sample screens listed above it.
  if (userRole === "design_user" && permissions.includes("design") && canOpenScreen("/design/dashboard", screens)) {
    return "/design/dashboard"
  }

  return getNavigationForUser(userRole, permissions, screens)[0]?.to ?? "/login"
}







