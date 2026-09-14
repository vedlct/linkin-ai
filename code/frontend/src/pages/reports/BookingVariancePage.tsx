import { useMemo, useState } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetBookingVarianceQuery,
  type BookingVarianceRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, monthLabel, pcs, pct, shortDate } from "./report-format"

/**
 * Initial Booking vs Confirmed Balance.
 *
 * The variance the pre-booking module exists to produce. Three quantities sit
 * side by side and are never reconciled into one:
 *
 *   booking_qty            what was promised to the buyer
 *   declared_confirmed_qty what somebody said the buyer would confirm
 *   linked_order_qty       what the orders actually raised come to
 *
 * The gap between the last two is the whole report. Silently overwriting the
 * declared figure with the real one would make every row agree and the report
 * worthless, so the view keeps both and this screen shows both.
 *
 * "Only the rows that disagree" is a server-side filter, not a browser one —
 * that way the count on the card and the rows in the table are the same answer.
 */

export function BookingVariancePage() {
  const [gapsOnly, setGapsOnly] = useState(false)

  const report = useGetBookingVarianceQuery(gapsOnly ? { gapsOnly: true } : undefined)
  const rows = useMemo(() => report.data ?? [], [report.data])

  const totals = useMemo(
    () =>
      rows.reduce(
        (sum, row) => ({
          booked: sum.booked + Number(row.booking_qty ?? 0),
          declared: sum.declared + Number(row.declared_confirmed_qty ?? 0),
          linked: sum.linked + Number(row.linked_order_qty ?? 0),
          gaps: sum.gaps + (Math.abs(Number(row.reconciliation_gap ?? 0)) > 0.001 ? 1 : 0),
        }),
        { booked: 0, declared: 0, linked: 0, gaps: 0 }
      ),
    [rows]
  )

  const columns: DataTableColumn<BookingVarianceRow>[] = [
    {
      key: "booking_month",
      header: "Month",
      value: (row) => row.booking_month,
      render: (row) => (
        <div>
          <p className="font-medium">{monthLabel(row.booking_month)}</p>
          <p className="text-xs text-muted-foreground">{row.booking_no ?? dash}</p>
        </div>
      ),
    },
    { key: "buyer_name", header: "Buyer", render: (row) => row.buyer_name },
    {
      key: "gauge_code",
      header: "GG",
      render: (row) => row.gauge_code ?? dash,
    },
    {
      key: "season_code",
      header: "Season",
      render: (row) => row.season_code ?? dash,
    },
    {
      key: "booking_qty",
      header: "Promised",
      className: "text-right",
      value: (row) => row.booking_qty,
      render: (row) => <span className="tabular-nums">{pcs(row.booking_qty)}</span>,
    },
    {
      key: "declared_confirmed_qty",
      header: "Declared",
      className: "text-right",
      value: (row) => row.declared_confirmed_qty,
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">
          {pcs(row.declared_confirmed_qty)}
        </span>
      ),
    },
    {
      key: "linked_order_qty",
      header: "Ordered",
      className: "text-right",
      value: (row) => row.linked_order_qty,
      render: (row) => (
        <span className="font-medium tabular-nums">{pcs(row.linked_order_qty)}</span>
      ),
    },
    {
      key: "reconciliation_gap",
      header: "Gap",
      className: "text-right",
      value: (row) => Math.abs(Number(row.reconciliation_gap ?? 0)),
      render: (row) => {
        const gap = Number(row.reconciliation_gap ?? 0)

        if (Math.abs(gap) < 0.001) {
          return <span className="text-muted-foreground">{dash}</span>
        }

        return (
          <span
            className={cn(
              "font-semibold tabular-nums",
              gap > 0 ? "text-amber-600" : "text-sky-600"
            )}
            // A positive gap means somebody declared more than was ordered.
            title={
              gap > 0
                ? "More was declared than has been ordered."
                : "More has been ordered than was declared."
            }
          >
            {gap > 0 ? "+" : ""}
            {pcs(gap)}
          </span>
        )
      },
    },
    {
      key: "actual_balance_qty",
      header: "Open",
      className: "text-right",
      value: (row) => row.actual_balance_qty,
      render: (row) => <span className="tabular-nums">{pcs(row.actual_balance_qty)}</span>,
    },
    {
      key: "conversion_pct",
      header: "Converted",
      className: "text-right",
      value: (row) => row.conversion_pct,
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">{pct(row.conversion_pct)}</span>
      ),
    },
    {
      key: "inspection_date",
      header: "Inspection",
      value: (row) => row.inspection_date ?? "",
      render: (row) => shortDate(row.inspection_date),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusBadge value={row.status} />,
    },
  ]

  if (report.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Initial booking vs confirmed" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Initial booking vs confirmed"
        description="What was promised, what was declared, and what was actually ordered — kept apart so the difference can be seen."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={gapsOnly ? "default" : "outline"}
              size="sm"
              onClick={() => setGapsOnly((current) => !current)}
            >
              {gapsOnly ? "Showing only the gaps" : "Only the gaps"}
            </Button>
            <ReportExportButtons
              reportTitle="Initial Booking vs Confirmed Balance"
              tables={[
                {
                  title: "Initial Booking vs Confirmed Balance",
                  columns: [
                    "Company",
                    "Booking",
                    "Month",
                    "Buyer",
                    "Season",
                    "GG",
                    "Promised",
                    "Declared",
                    "Ordered",
                    "Gap",
                    "Open",
                    "Converted %",
                    "Status",
                    "Inspection",
                  ],
                  rows: rows.map((row) => [
                    row.company_code,
                    row.booking_no,
                    row.booking_month,
                    row.buyer_name,
                    row.season_code,
                    row.gauge_code,
                    row.booking_qty,
                    row.declared_confirmed_qty,
                    row.linked_order_qty,
                    row.reconciliation_gap,
                    row.actual_balance_qty,
                    row.conversion_pct,
                    row.status,
                    row.inspection_date,
                  ]),
                },
              ]}
            />
          </div>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Promised" value={`${pcs(totals.booked)} pcs`} />
        <MetricCard label="Declared" value={`${pcs(totals.declared)} pcs`} />
        <MetricCard label="Ordered" value={`${pcs(totals.linked)} pcs`} tone="success" />
        <MetricCard
          label="Bookings that disagree"
          value={pcs(totals.gaps)}
          tone={totals.gaps > 0 ? "warning" : "success"}
        />
      </div>

      {report.error ? (
        <EmptyState
          title="The report could not be read"
          description={messageOf(report.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={gapsOnly ? "Every booking reconciles" : "Nothing has been pre-booked"}
          description={
            gapsOnly
              ? "No booking's declared quantity differs from the orders raised against it."
              : "Record a pre-booking, and it appears here as orders are linked to it."
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by buyer, booking or season"
        />
      )}
    </div>
  )
}
