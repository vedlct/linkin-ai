import {
  BarChart3,
  Boxes,
  Cable,
  CalendarDays,
  CheckCircle,
  ClipboardList,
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
  ShoppingBag,
  Truck,
  UserCog,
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
      { label: "Dashboard", to: "/merchandise/dashboard", icon: Gauge, comingSoon: true },
      { label: "PO List", to: "/merchandise", icon: List },
      { label: "Read a Buyer PO", to: "/merchandise/po-documents", icon: ScanText },
      { label: "Pre-booking", to: "/merchandise/pre-booking", icon: Layers3, comingSoon: true },
      { label: "Sourcing", to: "/merchandise/sourcing", icon: ShoppingBag, comingSoon: true },
      { label: "Supplier", to: "/merchandise/supplier", icon: ShoppingBag, comingSoon: true },
      {
        label: "Production",
        to: "/merchandise/production",
        comingSoon: true,
        icon: ClipboardList,
      },
      {
        label: "Inventory",
        to: "/merchandise/inventory",
        comingSoon: true,
        icon: Boxes,
        children: [
          { label: "Yarn", to: "/merchandise/inventory/yarn", icon: Cable, comingSoon: true },
          { label: "Store", to: "/merchandise/inventory/store", icon: Package, comingSoon: true },
        ],
      },
      { label: "Shipment", to: "/merchandise/shipment", icon: Truck, comingSoon: true },
      { label: "Report", to: "/merchandise/report", icon: BarChart3, comingSoon: true },
      { label: "Settings", to: "/merchandise/settings", icon: Settings, comingSoon: true },
    ],
  },
  {
    label: "Design",
    to: "/design/dashboard",
    comingSoon: true,
    icon: Palette,
    module: "design",
    allowedRoles: ["super_admin", "design_user"],
    children: [
      { label: "Dashboard", to: "/design/dashboard", icon: Gauge, comingSoon: true },
      {
        label: "Consumption Required",
        to: "/design/request-consumption",
        comingSoon: true,
        icon: ClipboardList,
      },
      {
        label: "Submitted PO List",
        to: "/design/submitted-po-list",
        comingSoon: true,
        icon: CheckCircle,
      },
      { label: "Reports", to: "/design/reports", icon: BarChart3, comingSoon: true },
      { label: "Settings", to: "/design/settings", icon: Settings, comingSoon: true },
    ],
  },
  {
    label: "Yarn",
    to: "/yarn/dashboard",
    comingSoon: true,
    icon: Cable,
    module: "yarn",
    allowedRoles: ["super_admin", "yarn_user"],
    children: [
      { label: "Dashboard", to: "/yarn/dashboard", icon: Gauge, comingSoon: true },
      { label: "PO List", to: "/yarn/po-list", icon: List, comingSoon: true },
      { label: "Inspection", to: "/yarn/inspection", icon: FileSearch, comingSoon: true },
      { label: "Swatch Card", to: "/yarn/swatch-card", icon: CheckCircle, comingSoon: true },
      { label: "Report", to: "/yarn/report", icon: BarChart3, comingSoon: true },
      { label: "Inventory", to: "/yarn/inventory", icon: Boxes, comingSoon: true },
      { label: "Requisition", to: "/yarn/requisition", icon: CheckCircle, comingSoon: true },
      { label: "Receive Yarn", to: "/yarn/receipt", icon: Truck, comingSoon: true },
    ],
  },
  {
    label: "Store",
    to: "/store",
    comingSoon: true,
    icon: Warehouse,
    module: "store",
    allowedRoles: ["super_admin", "store_user"],
    children: [
      { label: "Dashboard", to: "/store", icon: Gauge, comingSoon: true },
      { label: "PO List", to: "/store/po-list", icon: ClipboardList, comingSoon: true },
      {
        label: "Receive Accessories",
        to: "/store/receive-accessories",
        comingSoon: true,
        icon: Truck,
      },
      { label: "Inspection", to: "/store/inspection", icon: FileSearch, comingSoon: true },
      { label: "Inventory", to: "/store/inventory", icon: Boxes, comingSoon: true },
      { label: "Reports", to: "/store/reports", icon: Truck, comingSoon: true },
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
    ],
  },
  {
    label: "Management",
    to: "/management",
    comingSoon: true,
    icon: BarChart3,
    module: "reports",
    allowedRoles: ["super_admin", "management_user"],
    children: [
      { label: "Dashboard", to: "/management", icon: Gauge, comingSoon: true },
      { label: "PO Tracker", to: "/management/po-tracker", icon: ScanSearch, comingSoon: true },
      {
        label: "Booking + CFMD + Balance",
        to: "/management/booking-cfmd-balance",
        comingSoon: true,
        icon: Boxes,
      },
      {
        label: "Order Summary",
        to: "/management/order-booking-summary",
        comingSoon: true,
        icon: NotebookText,
      },
      {
        label: "BWSL&DISL Prod Summery",
        to: "/management/bwsl-disl-prod-summery",
        comingSoon: true,
        icon: Factory,
      },
      {
        label: "Month Wise Confirmed Qty",
        to: "/management/month-wise-confirmed-qty",
        comingSoon: true,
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







