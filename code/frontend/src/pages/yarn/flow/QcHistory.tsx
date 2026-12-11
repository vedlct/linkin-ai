import { cn } from "@/lib/utils"

import { chip, day, kg, qcTone, type Delivery } from "./yarn-flow-api"

/** A delivery's QC revisions, oldest first — append-only, nothing overwritten. */
export function QcHistory({ delivery }: { delivery: Delivery }) {
  return (
    <details className="border-t border-border px-4 py-2 text-sm">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
        QC revision history ({delivery.qc.length})
      </summary>
      <ul className="mt-2 space-y-1.5 pb-1">
        {delivery.qc.map((q) => {
          const rows = Object.values(q.rows)
          const accepted = rows.reduce((t, r) => t + r.accepted, 0)
          const rejected = rows.reduce((t, r) => t + r.rejected, 0)
          return (
            <li key={q.rev} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold tabular-nums">rev {q.rev}</span>
              <span className={cn(chip, qcTone[q.status])}>{q.status}</span>
              <span className="text-muted-foreground tabular-nums">
                accepted {kg(accepted)} · rejected {kg(rejected)} KG · {day(q.date)}
                {q.inspected_by ? ` · ${q.inspected_by}` : ""}
                {q.remarks ? ` · ${q.remarks}` : ""}
              </span>
              <span className="text-xs text-muted-foreground">
                {q.confirmed_at ? `confirmed ${day(q.confirmed_at)}${q.confirmed_by ? ` by ${q.confirmed_by}` : ""}` : "not confirmed"}
              </span>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
