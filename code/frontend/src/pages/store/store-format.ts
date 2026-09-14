import type { ApiError } from "@/lib/api"
import type { StoreReceiptStatus } from "@/services/linkin-api"

/**
 * The few things every store screen says the same way.
 *
 * Accessories are counted in pieces, metres and dozens, and a quantity here is
 * usually a round number — five thousand buttons, not 5,000.000. Decimals are
 * kept only where they exist.
 */

export const dash = "—"

export function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

export function qty(value: number | string | null | undefined, uom?: string | null) {
  const parsed = typeof value === "string" ? Number(value) : value

  if (parsed === null || parsed === undefined || Number.isNaN(parsed)) return dash

  const shown = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(parsed)

  return uom ? `${shown} ${uom}` : shown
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
 * Where a delivery stands.
 *
 * "Under Inspection" is amber rather than neutral: it means somebody started
 * and stopped, and a delivery half-checked is the one most likely to be
 * forgotten on a shelf.
 */
export const receiptTone: Record<StoreReceiptStatus, string> = {
  Received: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  "Under Inspection": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Accepted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Partially Accepted": "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  Rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}

/** What a floor's request stands at. */
export const requisitionTone: Record<string, string> = {
  Pending: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Approved: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "Partially Issued": "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  Issued: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

/** A verdict on one line. */
export const verdictTone: Record<string, string> = {
  Pending: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Received: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Inspected: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  Approved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Partially Approved": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}
