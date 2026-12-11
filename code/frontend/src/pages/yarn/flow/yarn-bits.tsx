import { Link } from "react-router"

import { cn } from "@/lib/utils"

import { useGetYarnDeliveriesQuery, useGetYarnLinesQuery, useGetYarnPisQuery } from "./yarn-flow-api"

/** Tabs that say how much is behind each one. */
export function Segmented<K extends string>({ value, options, onChange }: { value: K; options: { key: K; label: string; count?: number }[]; onChange: (key: K) => void }) {
  return (
    <div role="tablist" className="flex w-fit flex-wrap gap-1 rounded-full bg-muted p-1 text-sm">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={value === o.key}
          onClick={() => onChange(o.key)}
          className={cn("rounded-full px-3.5 py-1.5", value === o.key ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >
          {o.label}
          {o.count !== undefined ? <span className="ml-1.5 tabular-nums opacity-70">{o.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

/**
 * Where the yarn controller's work is waiting: PIs to record, deliveries with
 * QC, QC reports to confirm, PI lines still to be delivered.
 */
export function YarnWork() {
  const pis = useGetYarnPisQuery({ door: "yarn" })
  const deliveries = useGetYarnDeliveriesQuery({ door: "yarn" })
  const lines = useGetYarnLinesQuery({ door: "yarn" })

  const items = [
    { to: "/yarn/pis", label: "PIs to record", count: (pis.data ?? []).filter((p) => p.state === "Handed over").length, hot: true },
    { to: "/yarn/inspection?tab=qc", label: "Deliveries with QC", count: (deliveries.data ?? []).filter((d) => d.stage === "Waiting for QC").length, hot: false },
    { to: "/yarn/inspection", label: "QC reports to confirm", count: (deliveries.data ?? []).filter((d) => d.stage === "To confirm").length, hot: true },
    { to: "/yarn/inventory?tab=due", label: "PI lines outstanding", count: (lines.data ?? []).filter((l) => l.recorded && l.outstanding > 0).length, hot: false },
  ]

  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {items.map((item) => (
        <Link
          key={item.label}
          to={item.to}
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition-colors hover:bg-muted",
            item.hot && item.count > 0 ? "border-violet-300 bg-violet-50 dark:border-violet-400/40 dark:bg-violet-400/10" : "border-border bg-card"
          )}
        >
          <span className="text-muted-foreground">{item.label}</span>
          <span className="text-lg font-semibold tabular-nums">{item.count}</span>
        </Link>
      ))}
    </div>
  )
}
