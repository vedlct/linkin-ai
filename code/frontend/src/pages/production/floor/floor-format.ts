import type { ProductionStage } from "@/services/linkin-api"

/**
 * What the three floors share.
 *
 * Knitting, linking and finishing keep the same four records and differ only by
 * the stage they are filtered on — which is how the API is built, so it is how
 * the screens are built too. Everything here is the small amount that varies:
 * what the floor is called, and what it calls a day's output.
 */

export const floorLabel: Record<ProductionStage, string> = {
  Knitting: "Knitting",
  Linking: "Linking",
  Finishing: "Finishing",
  Packing: "Packing",
}

/** The unit a floor counts in. Knitting makes panels; the rest make garments. */
export const floorUnit: Record<ProductionStage, string> = {
  Knitting: "pcs",
  Linking: "pcs",
  Finishing: "pcs",
  Packing: "pcs",
}

export const planStatusTone: Record<string, string> = {
  Planned: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  "In Progress": "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  Completed: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "On Hold": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

/**
 * How far along a plan is, as a colour.
 *
 * The figure itself is the database's — produced against planned, kept by a
 * trigger from the shifts recorded — so this only says how it reads.
 */
export function completionTone(pct: number) {
  if (pct >= 100) return "text-emerald-600"
  if (pct >= 75) return "text-sky-600"
  if (pct > 0) return "text-orange-600"
  return "text-muted-foreground"
}

export const shifts = ["A", "B", "C", "General"] as const
