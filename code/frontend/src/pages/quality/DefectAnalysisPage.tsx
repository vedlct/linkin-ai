import { TrendingDown } from "lucide-react"
import { useMemo } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { cn } from "@/lib/utils"
import {
  useGetDefectAnalysisQuery,
  useGetQualityTotalsQuery,
  type DefectAnalysisRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"
import { severityTone } from "./quality-format"

/**
 * Which faults keep happening, and whose they are.
 *
 * Grouped by the floor a fault is attributed to rather than the floor that
 * found it. A dropped stitch found at finishing was caused at knitting, and a
 * report that cannot say so sends the wrong floor away to improve — which is
 * why the register records the responsible stage separately from the
 * inspection's own.
 *
 * Ordered by quantity, because the question this screen answers is "what should
 * we fix first", and the answer is whatever there is most of.
 */

const columns: DataTableColumn<DefectAnalysisRow>[] = [
  {
    key: "name",
    header: "Fault",
    render: (row) => (
      <span>
        {row.name ?? dash}
        <span className="ml-1.5 text-[11px] text-muted-foreground">{row.code}</span>
      </span>
    ),
  },
  { key: "category", header: "Category", render: (row) => row.category ?? dash },
  {
    key: "severity",
    header: "Severity",
    render: (row) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
          severityTone[row.severity]
        )}
      >
        {row.severity}
      </span>
    ),
  },
  {
    key: "responsible_stage",
    header: "Attributed to",
    render: (row) =>
      row.responsible_stage ?? <span className="text-muted-foreground">not attributed</span>,
  },
  {
    key: "quantity",
    header: "Pieces",
    className: "text-right",
    value: (row) => row.quantity,
    render: (row) => <span className="font-medium tabular-nums">{qty(row.quantity)}</span>,
  },
  {
    key: "occurrences",
    header: "Times found",
    className: "text-right",
    value: (row) => row.occurrences,
    render: (row) => <span className="tabular-nums">{row.occurrences}</span>,
  },
]

export function DefectAnalysisPage() {
  const analysis = useGetDefectAnalysisQuery(undefined)
  const totals = useGetQualityTotalsQuery(undefined)

  const rows = useMemo(() => analysis.data ?? [], [analysis.data])

  const worstFloor = useMemo(() => {
    const byFloor = new Map<string, number>()

    for (const row of rows) {
      if (!row.responsible_stage) continue
      byFloor.set(row.responsible_stage, (byFloor.get(row.responsible_stage) ?? 0) + row.quantity)
    }

    return [...byFloor.entries()].sort((a, b) => b[1] - a[1])[0]
  }, [rows])

  const critical = useMemo(
    () => rows.filter((row) => row.severity === "Critical").reduce((t, row) => t + row.quantity, 0),
    [rows]
  )

  if (analysis.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Defect Analysis" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Defect Analysis" />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Overall defect rate"
          value={`${(totals.data?.defect_rate_pct ?? 0).toFixed(2)}%`}
          tone={(totals.data?.defect_rate_pct ?? 0) > 2.5 ? "danger" : "success"}
          icon={TrendingDown}
        />
        <MetricCard label="Distinct faults" value={String(rows.length)} />
        <MetricCard
          label="Critical pieces"
          value={qty(critical)}
          tone={critical > 0 ? "danger" : "success"}
        />
        <MetricCard
          label="Most faults attributed to"
          value={worstFloor ? `${worstFloor[0]} · ${qty(worstFloor[1])}` : "—"}
          tone="warning"
        />
      </div>

      {analysis.error ? (
        <EmptyState
          title="The analysis could not be read"
          description={messageOf(analysis.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No faults have been recorded"
          description="Findings recorded on the inspection register appear here, grouped by fault and by the floor each is attributed to."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by fault, category or floor"
          emptyMessage="No fault matches that."
        />
      )}
    </div>
  )
}
