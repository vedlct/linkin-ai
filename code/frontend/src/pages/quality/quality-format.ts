import type { Verdict } from "@/services/linkin-api"

/**
 * How a verdict and a severity read.
 *
 * Both come from the server and neither is decided here — an inspector records
 * findings, the database reaches the verdict. This file only says what the
 * answer looks like.
 */

export const verdictTone: Record<Verdict, string> = {
  Pending: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Passed: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Passed With Rework": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Failed: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  "On Hold": "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
}

export const severityTone: Record<string, string> = {
  Critical: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Major: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Minor: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}

/** A defect rate is read against the limit it was judged by, not on its own. */
export function rateTone(pct: number, limit: number | null) {
  const ceiling = limit ?? 2.5

  if (pct > ceiling) return "font-semibold text-rose-600"
  if (pct > ceiling * 0.6) return "text-amber-600"

  return "text-muted-foreground"
}

export const inspectionStages = [
  "Yarn Receipt",
  "Accessory Receipt",
  "In-Line",
  "End-Line",
  "Final",
  "Pre-Shipment",
] as const

/** What each kind of inspection is of, in words rather than a column name. */
export const subjectLabel: Record<string, string> = {
  yarn_batch: "Yarn lot",
  accessory_receipt: "Accessories receipt",
  production_output: "A day's output",
  shipment: "Shipment",
}
