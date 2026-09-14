import type { SourcingFlag } from "@/services/linkin-api"

/**
 * Quantities, and how urgently they are wanted.
 *
 * Money has its own formatter on the budget module; this is the other half of
 * sourcing, where the figures are kilos and pieces. They are shown to three
 * decimals only when they have them: "5,225" reads as a quantity and
 * "5,225.000" reads as a machine.
 */

export function qty(value: number | null | undefined, uom?: string | null) {
  if (value === null || value === undefined) return "—"

  const shown = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 3,
  }).format(value)

  return uom ? `${shown} ${uom}` : shown
}

/** How a requirement's urgency is coloured. The bands are the server's. */
export const flagTone: Record<SourcingFlag, string> = {
  Covered: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "On Track": "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "Due Soon": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Overdue: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  "No Date": "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}
