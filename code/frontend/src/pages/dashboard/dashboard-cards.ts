import type { UserRole } from "@/types/auth"
import type { DashboardMetrics } from "@/services/linkin-api"

/**
 * Which of the company's figures each role's front page shows.
 *
 * The numbers all come from one view in the database, and the whole set is
 * handed to every dashboard. What differs by role is which four or five of them
 * are worth a card — and that is a question about the screen, not about the
 * data, which is why the answer lives here rather than in the API.
 *
 * A yarn officer does not need the letters of credit expiring this week, and a
 * commercial officer does not need the months of knitting capacity that have
 * been overbooked. Showing everybody everything is the same as showing nobody
 * anything.
 */

export type DashboardCard = {
  key: keyof DashboardMetrics
  label: string
  /**
   * How to colour it.
   *
   * "count" is neutral. "backlog" turns amber above zero — something is
   * waiting. "alarm" turns red above zero and green at zero — nothing should be
   * sitting in it at all. "quantity" is a running total, formatted with
   * thousands separators.
   */
  kind?: "count" | "backlog" | "alarm" | "quantity"
}

const merchandise: DashboardCard[] = [
  { key: "active_orders", label: "Open orders" },
  { key: "overdue_orders", label: "Past their date", kind: "alarm" },
  { key: "orders_awaiting_review", label: "Buyer sheets to read", kind: "backlog" },
  { key: "total_confirmed_qty", label: "Confirmed", kind: "quantity" },
]

const design: DashboardCard[] = [
  { key: "active_orders", label: "Open orders" },
  { key: "orders_awaiting_review", label: "Buyer sheets to read", kind: "backlog" },
  { key: "samples_with_buyer", label: "Samples with the buyer", kind: "count" },
]

const yarn: DashboardCard[] = [
  { key: "requirements_uncovered", label: "Not yet covered", kind: "alarm" },
  { key: "low_stock_items", label: "Below reorder level", kind: "backlog" },
  { key: "active_orders", label: "Open orders" },
]

const store: DashboardCard[] = [
  { key: "low_stock_items", label: "Below reorder level", kind: "alarm" },
  { key: "requirements_uncovered", label: "Not yet covered", kind: "backlog" },
  { key: "active_orders", label: "Open orders" },
]

const gmBoss: DashboardCard[] = [
  { key: "pis_awaiting_approval", label: "Invoices to decide", kind: "backlog" },
  { key: "budgets_exhausted", label: "Budgets exhausted", kind: "alarm" },
  { key: "budget_remaining_usd", label: "Budget left (USD)", kind: "quantity" },
  { key: "active_orders", label: "Open orders" },
]

const commercial: DashboardCard[] = [
  { key: "payments_pending", label: "Payments to make", kind: "backlog" },
  { key: "lcs_expiring_soon", label: "Credits expiring", kind: "alarm" },
  { key: "active_orders", label: "Open orders" },
]

const quality: DashboardCard[] = [
  { key: "active_orders", label: "Open orders" },
  { key: "low_stock_items", label: "Below reorder level", kind: "count" },
  { key: "samples_with_buyer", label: "Samples with the buyer", kind: "count" },
]

const sourcing: DashboardCard[] = [
  { key: "requirements_uncovered", label: "Not yet covered", kind: "alarm" },
  { key: "pis_awaiting_approval", label: "Invoices awaiting a decision", kind: "backlog" },
  { key: "budgets_exhausted", label: "Budgets exhausted", kind: "alarm" },
  { key: "active_orders", label: "Open orders" },
]

// The floors are judged on what is moving through them and what is late; the
// stock line is the one that stops a floor, so it is on all three.
const production: DashboardCard[] = [
  { key: "active_orders", label: "Open orders" },
  { key: "overdue_orders", label: "Past their date", kind: "alarm" },
  { key: "low_stock_items", label: "Below reorder level", kind: "backlog" },
  { key: "total_confirmed_qty", label: "Confirmed", kind: "quantity" },
]

const sample: DashboardCard[] = [
  { key: "samples_with_buyer", label: "Samples with the buyer", kind: "backlog" },
  { key: "orders_awaiting_review", label: "Buyer sheets to read", kind: "backlog" },
  { key: "active_orders", label: "Open orders" },
]

// A planner's question is whether the machines can take what has been promised.
const planning: DashboardCard[] = [
  { key: "capacity_months_overbooked", label: "Months overbooked", kind: "alarm" },
  { key: "active_orders", label: "Open orders" },
  { key: "total_confirmed_qty", label: "Confirmed", kind: "quantity" },
  { key: "overdue_orders", label: "Past their date", kind: "alarm" },
]

/** Management and the administrator see the lot. */
const everything: DashboardCard[] = [
  { key: "active_orders", label: "Open orders" },
  { key: "overdue_orders", label: "Past their date", kind: "alarm" },
  { key: "total_confirmed_qty", label: "Confirmed", kind: "quantity" },
  { key: "orders_awaiting_review", label: "Buyer sheets to read", kind: "backlog" },
  { key: "samples_with_buyer", label: "Samples with the buyer" },
  { key: "pis_awaiting_approval", label: "Invoices to decide", kind: "backlog" },
  { key: "budgets_exhausted", label: "Budgets exhausted", kind: "alarm" },
  { key: "requirements_uncovered", label: "Not yet covered", kind: "alarm" },
  { key: "payments_pending", label: "Payments to make", kind: "backlog" },
  { key: "lcs_expiring_soon", label: "Credits expiring", kind: "alarm" },
  { key: "capacity_months_overbooked", label: "Months overbooked", kind: "alarm" },
  { key: "low_stock_items", label: "Below reorder level", kind: "backlog" },
]

const byRole: Record<UserRole, DashboardCard[]> = {
  super_admin: everything,
  management_user: everything,
  merchandising_user: merchandise,
  design_user: design,
  yarn_user: yarn,
  store_user: store,
  gm_boss: gmBoss,
  commercial_user: commercial,
  qc_user: quality,
  sourcing_user: sourcing,
  production_user: production,
  knitting_user: production,
  linking_user: production,
  finishing_user: production,
  sample_user: sample,
  planning_user: planning,
}

export function cardsForRole(role: UserRole): DashboardCard[] {
  return byRole[role] ?? merchandise
}

export function toneFor(card: DashboardCard, value: number) {
  switch (card.kind) {
    case "alarm":
      return value > 0 ? "danger" : "success"
    case "backlog":
      return value > 0 ? "warning" : "default"
    default:
      return "default"
  }
}

export function formatFigure(card: DashboardCard, value: number) {
  if (card.kind === "quantity") {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value)
  }

  // Padded to two digits, which is how the rest of this interface writes a
  // small count and what keeps a row of cards from jumping about.
  return String(value).padStart(2, "0")
}
