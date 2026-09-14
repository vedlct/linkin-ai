import { useMemo, useState } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetProductionSummaryQuery,
  type ProductionSummaryRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, monthLabel, num, pcs, pct, text } from "./report-format"

/**
 * BWSL / DISL Production Summary.
 *
 * The one report the client means to read across both companies — it is what
 * they call it. It is still scoped to the acting company by default and widened
 * only on the button below, because "across both companies" is a decision
 * somebody makes, not a boundary that quietly is not there.
 *
 * The view groups by company, so widening adds rows rather than inflating the
 * ones already shown. Before it did, BWSL's and DISL's output were summed into
 * a single figure that belonged to neither.
 */

export function ProductionSummaryPage() {
  const [both, setBoth] = useState(false)
  const [stage, setStage] = useState("All stages")

  const report = useGetProductionSummaryQuery(both ? { bothCompanies: true } : undefined)
  const all = useMemo(() => report.data ?? [], [report.data])

  const stages = useMemo(() => {
    const seen = new Set<string>()
    all.forEach((row) => {
      const value = text(row, "production_stage")
      if (value) seen.add(value)
    })

    return ["All stages", ...Array.from(seen)]
  }, [all])

  const rows = useMemo(
    () =>
      stage === "All stages"
        ? all
        : all.filter((row) => text(row, "production_stage") === stage),
    [all, stage]
  )

  const totals = useMemo(() => {
    const produced = rows.reduce((sum, row) => sum + num(row, "total_produced_qty"), 0)
    const rejected = rows.reduce((sum, row) => sum + num(row, "total_rejected_qty"), 0)
    const good = rows.reduce((sum, row) => sum + num(row, "total_good_qty"), 0)
    const hours = rows.reduce((sum, row) => sum + num(row, "total_machine_hours"), 0)

    return {
      produced,
      rejected,
      good,
      hours,
      // Recomputed from the two totals rather than averaging the per-row
      // percentages, which would weight a hundred-piece unit like a thousand.
      rejectPct: produced > 0 ? (rejected / produced) * 100 : 0,
    }
  }, [rows])

  const columns: DataTableColumn<ProductionSummaryRow>[] = [
    {
      key: "production_month",
      header: "Month",
      value: (row) => text(row, "production_month"),
      render: (row) => (
        <span className="font-medium">{monthLabel(text(row, "production_month"))}</span>
      ),
    },
    {
      key: "company_code",
      header: "Company",
      value: (row) => text(row, "company_code"),
      render: (row) => (
        <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold">
          {text(row, "company_code") || dash}
        </span>
      ),
    },
    {
      key: "unit_code",
      header: "Unit",
      value: (row) => text(row, "unit_code"),
      render: (row) => (
        <div>
          <p className="font-medium">{text(row, "unit_code") || dash}</p>
          <p className="text-xs text-muted-foreground">{text(row, "unit_name")}</p>
        </div>
      ),
    },
    {
      key: "production_stage",
      header: "Stage",
      value: (row) => text(row, "production_stage"),
      render: (row) => text(row, "production_stage") || dash,
    },
    {
      key: "orders_worked",
      header: "Orders",
      className: "text-right",
      value: (row) => num(row, "orders_worked"),
      render: (row) => <span className="tabular-nums">{pcs(num(row, "orders_worked"))}</span>,
    },
    {
      key: "total_produced_qty",
      header: "Produced",
      className: "text-right",
      value: (row) => num(row, "total_produced_qty"),
      render: (row) => (
        <span className="tabular-nums">{pcs(num(row, "total_produced_qty"))}</span>
      ),
    },
    {
      key: "total_good_qty",
      header: "Good",
      className: "text-right",
      value: (row) => num(row, "total_good_qty"),
      render: (row) => (
        <span className="font-medium tabular-nums">{pcs(num(row, "total_good_qty"))}</span>
      ),
    },
    {
      key: "reject_pct",
      header: "Rejected",
      className: "text-right",
      value: (row) => num(row, "reject_pct"),
      render: (row) => {
        const value = num(row, "reject_pct")

        return (
          <span
            className={cn(
              "tabular-nums",
              value >= 5
                ? "font-semibold text-rose-600"
                : value >= 2
                  ? "text-amber-600"
                  : "text-muted-foreground"
            )}
          >
            {pcs(num(row, "total_rejected_qty"))} · {pct(value)}
          </span>
        )
      },
    },
    {
      key: "output_per_machine_hour",
      header: "Per machine-hour",
      className: "text-right",
      value: (row) => num(row, "output_per_machine_hour"),
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">
          {num(row, "output_per_machine_hour").toFixed(2)}
        </span>
      ),
    },
  ]

  if (report.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="BWSL / DISL production summary" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="BWSL / DISL production summary"
        description="Output by unit, stage and month. One company by default; both only when you ask for both."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={both ? "default" : "outline"}
              size="sm"
              onClick={() => setBoth((current) => !current)}
            >
              {both ? "Both companies" : "This company only"}
            </Button>
            <ReportExportButtons
              reportTitle="BWSL DISL Production Summary"
              tables={[
                {
                  title: "Production Summary",
                  columns: [
                    "Month",
                    "Company",
                    "Unit",
                    "Stage",
                    "Orders",
                    "Produced",
                    "Rejected",
                    "Good",
                    "Reject %",
                    "Machine hours",
                    "Per machine-hour",
                  ],
                  rows: rows.map((row) => [
                    text(row, "production_month"),
                    text(row, "company_code"),
                    text(row, "unit_code"),
                    text(row, "production_stage"),
                    num(row, "orders_worked"),
                    num(row, "total_produced_qty"),
                    num(row, "total_rejected_qty"),
                    num(row, "total_good_qty"),
                    num(row, "reject_pct"),
                    num(row, "total_machine_hours"),
                    num(row, "output_per_machine_hour"),
                  ]),
                },
              ]}
            />
          </div>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Produced" value={`${pcs(totals.produced)} pcs`} />
        <MetricCard label="Good" value={`${pcs(totals.good)} pcs`} tone="success" />
        <MetricCard
          label="Rejected"
          value={`${pcs(totals.rejected)} · ${pct(totals.rejectPct)}`}
          tone={totals.rejectPct >= 5 ? "danger" : totals.rejectPct >= 2 ? "warning" : "default"}
        />
        <MetricCard label="Machine hours" value={pcs(totals.hours)} />
      </div>

      <SearchFilterBar
        filters={stages}
        activeFilter={stage}
        onFilterChange={setStage}
        compact
      />

      {report.error ? (
        <EmptyState
          title="The summary could not be read"
          description={messageOf(report.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been produced in that cut"
          description="A unit appears here once daily production is recorded against it."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchPlaceholder="Search by unit or stage" />
      )}
    </div>
  )
}
