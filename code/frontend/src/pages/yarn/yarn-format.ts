import type { ApiError } from "@/lib/api"
import type { YarnOrderState, YarnRequestStatus } from "@/services/linkin-api"

/**
 * The few things every yarn screen says the same way.
 *
 * Yarn is counted in kilos to three decimals — a lot is "512.400 KG" and the
 * decimals are the difference between two cones — so quantities keep them when
 * they have them and drop them when they do not.
 */

export const dash = "—"

export function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

export function kg(value: number | string | null | undefined, uom?: string | null) {
  const parsed = typeof value === "string" ? Number(value) : value

  if (parsed === null || parsed === undefined || Number.isNaN(parsed)) return dash

  const shown = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(parsed)

  return uom ? `${shown} ${uom}` : shown
}

export function money(
  value: number | string | null | undefined,
  currency?: string | null
) {
  const parsed = typeof value === "string" ? Number(value) : value

  if (parsed === null || parsed === undefined || Number.isNaN(parsed)) return dash

  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency ?? "USD",
      maximumFractionDigits: 2,
    }).format(parsed)
  } catch {
    return `${currency ?? ""} ${parsed.toLocaleString("en-US")}`.trim()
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
 * How a check request reads.
 *
 * "Not Available" is amber rather than red: it is the ordinary answer that
 * starts a purchase, not a failure. What is red is an order nobody placed
 * against it, and that is the dashboard's job to say.
 */
export const requestTone: Record<YarnRequestStatus, string> = {
  Pending: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Checking: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  Available: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Not Available": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Ordered: "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  Receiving: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  Fulfilled: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

/** An order's standing. Overdue beats everything, because it is what bites. */
export const orderTone: Record<YarnOrderState, string> = {
  Draft: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Ordered: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "In Transit": "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  "Part Received": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Received: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Overdue: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

/** What has happened to a lot. */
export const batchTone: Record<string, string> = {
  Pending: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Received: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  Inspected: "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  Accepted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Partially Accepted": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}

/** Shade. The only one that opens the floor is Approved. */
export const shadeTone: Record<string, string> = {
  Approved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Pending: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Resubmit: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  "No Card": "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}

export const testTone: Record<string, string> = {
  Pass: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Conditional Pass": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Fail: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}

/** A view row's cell, read without casting the whole row. */
export function num(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  const parsed = typeof value === "string" ? Number(value) : (value as number)

  return parsed === null || parsed === undefined || Number.isNaN(parsed) ? 0 : parsed
}

export function text(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value)
}
