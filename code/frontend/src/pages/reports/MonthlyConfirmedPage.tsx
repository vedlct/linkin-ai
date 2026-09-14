import { useMemo, useState } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import {
  useGetMonthlyConfirmedQtyQuery,
  type MonthlyConfirmedRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, monthLabel, num, pcs, reportMoney, text } from "./report-format"

/**
 * Month-wise Confirmed Quantity.
 *
 * How much each buyer confirmed in each month, and how much of it has shipped.
 * The view groups by company as well as month and buyer — before it did, BWSL's
 * and DISL's figures were added into one row, which is a wrong number rather
 * than merely one shown to the wrong person.
 *
 * The year filter is a real filter, sent to the server, not a hidden slice of a
 * page that was already fetched: a report that quietly drops rows is worse than
 * one that is slow.
 */

export function MonthlyConfirmedPage() {
  const [year, setYear] = useState<string>("All years")

  const report = useGetMonthlyConfirmedQtyQuery(
    year === "All years" ? undefined : { year: Number(year) }
  )

  const rows = useMemo(() => report.data ?? [], [report.data])

  const years = useMemo(() => {
    const seen = new Set<string>()
    rows.forEach((row) => {
      const value = text(row, "booking_year")
      if (value) seen.add(value)
    })

    // The filtered response only carries its own year, so the chosen one is
    // kept in the list — otherwise picking 2025 would remove 2025 from the bar.
    if (year !== "All years") seen.add(year)

    return ["All years", ...Array.from(seen).sort().reverse()]
  }, [rows, year])

  const totals = useMemo(
    () =>
      rows.reduce<{
        orders: number
        confirmed: number
        shipped: number
        value: number
      }>(
        (sum, row) => ({
          orders: sum.orders + num(row, "order_count"),
          confirmed: sum.confirmed + num(row, "confirmed_qty"),
          shipped: sum.shipped + num(row, "shipped_qty"),
          value: sum.value + num(row, "order_value"),
        }),
        { orders: 0, confirmed: 0, shipped: 0, value: 0 }
      ),
    [rows]
  )

  const columns: DataTableColumn<MonthlyConfirmedRow>[] = [
    {
      key: "booking_month",
      header: "Month",
      value: (row) => text(row, "booking_month"),
      render: (row) => (
        <span className="font-medium">{monthLabel(text(row, "booking_month"))}</span>
      ),
    },
    {
      key: "buyer_name",
      header: "Buyer",
      value: (row) => text(row, "buyer_name"),
      render: (row) => text(row, "buyer_name") || dash,
    },
    {
      key: "season_code",
      header: "Season",
      value: (row) => text(row, "season_code"),
      render: (row) => text(row, "season_code") || dash,
    },
    {
      key: "order_count",
      header: "Orders",
      className: "text-right",
      value: (row) => num(row, "order_count"),
      render: (row) => <span className="tabular-nums">{pcs(num(row, "order_count"))}</span>,
    },
    {
      key: "confirmed_qty",
      header: "Confirmed",
      className: "text-right",
      value: (row) => num(row, "confirmed_qty"),
      render: (row) => (
        <span className="font-medium tabular-nums">{pcs(num(row, "confirmed_qty"))}</span>
      ),
    },
    {
      key: "shipped_qty",
      header: "Shipped",
      className: "text-right",
      value: (row) => num(row, "shipped_qty"),
      render: (row) => <span className="tabular-nums">{pcs(num(row, "shipped_qty"))}</span>,
    },
    {
      key: "balance",
      header: "Balance",
      className: "text-right",
      sortable: false,
      value: (row) => num(row, "confirmed_qty") - num(row, "shipped_qty"),
      render: (row) => (
        <span className="tabular-nums">
          {pcs(num(row, "confirmed_qty") - num(row, "shipped_qty"))}
        </span>
      ),
    },
    {
      key: "order_value",
      header: "Value",
      className: "text-right",
      value: (row) => num(row, "order_value"),
      render: (row) => (
        <span className="tabular-nums">{reportMoney(num(row, "order_value"))}</span>
      ),
    },
  ]

  if (report.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Month-wise confirmed quantity" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Month-wise confirmed quantity"
        description="What each buyer confirmed in each month, and how much of it has gone out."
        actions={
          <ReportExportButtons
            reportTitle="Month-wise Confirmed Quantity"
            tables={[
              {
                title: "Month-wise Confirmed Quantity",
                columns: [
                  "Month",
                  "Buyer",
                  "Season",
                  "Orders",
                  "Confirmed",
                  "Shipped",
                  "Balance",
                  "Value",
                ],
                rows: rows.map((row) => [
                  text(row, "booking_month"),
                  text(row, "buyer_name"),
                  text(row, "season_code"),
                  num(row, "order_count"),
                  num(row, "confirmed_qty"),
                  num(row, "shipped_qty"),
                  num(row, "confirmed_qty") - num(row, "shipped_qty"),
                  num(row, "order_value"),
                ]),
              },
            ]}
          />
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Orders" value={pcs(totals.orders)} />
        <MetricCard label="Confirmed" value={`${pcs(totals.confirmed)} pcs`} />
        <MetricCard label="Shipped" value={`${pcs(totals.shipped)} pcs`} tone="success" />
        <MetricCard label="Value" value={reportMoney(totals.value)} />
      </div>

      <SearchFilterBar filters={years} activeFilter={year} onFilterChange={setYear} compact />

      {report.error ? (
        <EmptyState
          title="The report could not be read"
          description={messageOf(report.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing was confirmed in that period"
          description="A month appears here once an order in it is confirmed."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchPlaceholder="Search by buyer or month" />
      )}
    </div>
  )
}
