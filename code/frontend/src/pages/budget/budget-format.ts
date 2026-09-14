import type { ApiError } from "@/lib/api"
import type { BudgetHealth } from "@/services/linkin-api"

/**
 * The few things every budget screen needs to say the same way.
 *
 * Money in this module is always USD — the client's answer to Q9 — so there is
 * one formatter rather than a currency argument nobody would ever vary. The one
 * exception is a supplier invoice, which is stated in whatever the supplier
 * invoices in and converted only at the moment of a decision; that is what
 * `money` with an explicit code is for.
 */

export const dash = "—"

export function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

/**
 * A figure a ceiling is read against.
 *
 * No decimals: a budget is talked about in thousands, and "USD 48,000" is read
 * at a glance where "USD 48,000.00" has to be counted. The cents are kept on
 * an invoice, where they are the difference between two quotations.
 */
export function usd(value: number | null | undefined) {
  if (value === null || value === undefined) return dash

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value)
}

export function money(value: number | null | undefined, currency: string | null | undefined) {
  if (value === null || value === undefined) return dash

  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency ?? "USD",
      maximumFractionDigits: 2,
    }).format(value)
  } catch {
    // A currency code the browser does not know is still a number worth showing.
    return `${currency ?? ""} ${value.toLocaleString("en-US")}`.trim()
  }
}

export function shortDate(value: string | null | undefined) {
  if (!value) return dash

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) return value

  return parsed
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
    .replace(/ /g, "-")
}

/**
 * How a ceiling's health is coloured.
 *
 * The bands are the server's — allocated, remaining and utilisation decide them
 * — so this only says what each one looks like.
 */
export const healthTone: Record<BudgetHealth, string> = {
  Healthy: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Warning: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Critical: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  Exhausted: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  "Not Set": "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}

/** What the gate makes of an invoice, in the same three colours. */
export const budgetCheckTone: Record<string, string> = {
  "Within budget": "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Over budget": "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  "No budget set": "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  "No exchange rate": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
}
