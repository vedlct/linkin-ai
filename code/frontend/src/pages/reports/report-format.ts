import type { ApiError } from "@/lib/api"

/**
 * The management reports' shared vocabulary.
 *
 * Every one of these screens reads a database view straight through, so the
 * figure here is the figure in the Excel export and the figure quoted in the
 * meeting. Nothing in this file recomputes a total — it only decides how one is
 * written down.
 */

export const dash = "—"

export function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

/** A piece count. Whole numbers: nobody ships a third of a sweater. */
export function pcs(value: number | string | null | undefined) {
  const parsed = typeof value === "string" ? Number(value) : value

  if (parsed === null || parsed === undefined || Number.isNaN(parsed)) return dash

  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(parsed)
}

/** A percentage, to one place — enough to tell 92.4 from 92.6. */
export function pct(value: number | string | null | undefined) {
  const parsed = typeof value === "string" ? Number(value) : value

  if (parsed === null || parsed === undefined || Number.isNaN(parsed)) return dash

  return `${parsed.toFixed(1)}%`
}

export function reportMoney(
  value: number | string | null | undefined,
  currency?: string | null
) {
  const parsed = typeof value === "string" ? Number(value) : value

  if (parsed === null || parsed === undefined || Number.isNaN(parsed)) return dash

  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency ?? "USD",
      maximumFractionDigits: 0,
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
 * A month column.
 *
 * The views hand back `2026-03` for a month bucket and a full date for a
 * booking month; both are read as "Mar 2026" in the same column, because the
 * day of a booking month is never the point.
 */
export function monthLabel(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return dash

  const text = String(value)
  const parsed = new Date(/^\d{4}-\d{2}$/.test(text) ? `${text}-01` : text)

  return Number.isNaN(parsed.getTime())
    ? text
    : parsed.toLocaleDateString("en-GB", { month: "short", year: "numeric" })
}

/**
 * How a delivery date reads against today.
 *
 * The bands are the view's — it computes `delivery_flag` — so this only says
 * what each one looks like.
 */
export const deliveryTone: Record<string, string> = {
  Shipped: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "On Track": "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "Due Soon": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Overdue: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  "No Date": "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}

/** Rows come off a view as loose records; this reads one cell without casting. */
export function cell(row: Record<string, unknown>, key: string) {
  const value = row[key]
  return value === null || value === undefined ? null : value
}

export function num(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  const parsed = typeof value === "string" ? Number(value) : (value as number)

  return parsed === null || parsed === undefined || Number.isNaN(parsed) ? 0 : parsed
}

export function text(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value)
}
