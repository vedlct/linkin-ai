import { useMemo } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import {
  useGetOrderBookingSummaryQuery,
  type OrderSummaryRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, monthLabel, num, pcs, pct, reportMoney, text } from "./report-format"

/**
 * Order Booking Summary — two cuts of one question.
 *
 * Buyer-wise: who the order book belongs to, and how much of each buyer's is
 * still open. Month and stage: what was taken on in each month and where it has
 * got to. Both come from views, and both arrive in one response, so the second
 * half cannot be refreshed without the first and leave the page quoting two
 * different weeks at once.
 */

export function OrderBookingSummaryPage() {
  const summary = useGetOrderBookingSummaryQuery(undefined)

  const byBuyer = useMemo(() => summary.data?.by_buyer ?? [], [summary.data])
  const byMonth = useMemo(() => summary.data?.by_month ?? [], [summary.data])

  const totals = useMemo(
    () =>
      byBuyer.reduce<{
        orders: number
        confirmed: number
        shipped: number
        balance: number
        value: number
        overdue: number
      }>(
        (sum, row) => ({
          orders: sum.orders + num(row, "total_orders"),
          confirmed: sum.confirmed + num(row, "total_confirmed_qty"),
          shipped: sum.shipped + num(row, "total_shipped_qty"),
          balance: sum.balance + num(row, "total_balance_qty"),
          value: sum.value + num(row, "total_order_value"),
          overdue: sum.overdue + num(row, "overdue_orders"),
        }),
        { orders: 0, confirmed: 0, shipped: 0, balance: 0, value: 0, overdue: 0 }
      ),
    [byBuyer]
  )

  const buyerColumns: DataTableColumn<OrderSummaryRow>[] = [
    {
      key: "buyer_name",
      header: "Buyer",
      value: (row) => text(row, "buyer_name"),
      render: (row) => (
        <div>
          <p className="font-medium">{text(row, "buyer_name") || dash}</p>
          <p className="text-xs text-muted-foreground">{text(row, "buyer_code")}</p>
        </div>
      ),
    },
    {
      key: "total_orders",
      header: "Orders",
      className: "text-right",
      value: (row) => num(row, "total_orders"),
      render: (row) => <span className="tabular-nums">{pcs(num(row, "total_orders"))}</span>,
    },
    {
      key: "total_confirmed_qty",
      header: "Confirmed",
      className: "text-right",
      value: (row) => num(row, "total_confirmed_qty"),
      render: (row) => (
        <span className="tabular-nums">{pcs(num(row, "total_confirmed_qty"))}</span>
      ),
    },
    {
      key: "total_shipped_qty",
      header: "Shipped",
      className: "text-right",
      value: (row) => num(row, "total_shipped_qty"),
      render: (row) => (
        <span className="tabular-nums">{pcs(num(row, "total_shipped_qty"))}</span>
      ),
    },
    {
      key: "total_balance_qty",
      header: "Balance",
      className: "text-right",
      value: (row) => num(row, "total_balance_qty"),
      render: (row) => (
        <span className="font-medium tabular-nums">{pcs(num(row, "total_balance_qty"))}</span>
      ),
    },
    {
      key: "total_order_value",
      header: "Value",
      className: "text-right",
      value: (row) => num(row, "total_order_value"),
      render: (row) => (
        <span className="tabular-nums">{reportMoney(num(row, "total_order_value"))}</span>
      ),
    },
    {
      key: "avg_progress_pct",
      header: "Progress",
      className: "text-right",
      value: (row) => num(row, "avg_progress_pct"),
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">
          {pct(num(row, "avg_progress_pct"))}
        </span>
      ),
    },
    {
      key: "overdue_orders",
      header: "Late",
      className: "text-right",
      value: (row) => num(row, "overdue_orders"),
      render: (row) =>
        num(row, "overdue_orders") > 0 ? (
          <span className="font-semibold tabular-nums text-rose-600">
            {pcs(num(row, "overdue_orders"))}
          </span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
  ]

  const monthColumns: DataTableColumn<OrderSummaryRow>[] = [
    {
      key: "order_month",
      header: "Month",
      value: (row) => text(row, "order_month"),
      render: (row) => (
        <span className="font-medium">{monthLabel(text(row, "order_month"))}</span>
      ),
    },
    {
      key: "stage_name",
      header: "Stage",
      value: (row) => text(row, "stage_name"),
      render: (row) => text(row, "stage_name") || dash,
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
      key: "order_value",
      header: "Value",
      className: "text-right",
      value: (row) => num(row, "order_value"),
      render: (row) => (
        <span className="tabular-nums">{reportMoney(num(row, "order_value"))}</span>
      ),
    },
  ]

  if (summary.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Order booking summary" />
        <LoadingState />
      </div>
    )
  }

  if (summary.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Order booking summary" />
        <EmptyState
          title="The summary could not be read"
          description={messageOf(summary.error, "The server did not answer.")}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Order booking summary"
        description="The order book by buyer, and by the month it was taken on."
        actions={
          <ReportExportButtons
            reportTitle="Order Booking Summary"
            tables={[
              {
                title: "Buyer-wise",
                columns: [
                  "Buyer",
                  "Code",
                  "Orders",
                  "Confirmed",
                  "Shipped",
                  "Balance",
                  "Value",
                  "Progress %",
                  "Completed",
                  "Late",
                ],
                rows: byBuyer.map((row) => [
                  text(row, "buyer_name"),
                  text(row, "buyer_code"),
                  num(row, "total_orders"),
                  num(row, "total_confirmed_qty"),
                  num(row, "total_shipped_qty"),
                  num(row, "total_balance_qty"),
                  num(row, "total_order_value"),
                  num(row, "avg_progress_pct"),
                  num(row, "completed_orders"),
                  num(row, "overdue_orders"),
                ]),
              },
              {
                title: "Month and stage",
                columns: ["Month", "Stage", "Orders", "Confirmed", "Value"],
                rows: byMonth.map((row) => [
                  text(row, "order_month"),
                  text(row, "stage_name"),
                  num(row, "order_count"),
                  num(row, "confirmed_qty"),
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
        <MetricCard label="Still to ship" value={`${pcs(totals.balance)} pcs`} tone="warning" />
        <MetricCard label="Order value" value={reportMoney(totals.value)} />
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          By buyer
        </h2>
        {byBuyer.length === 0 ? (
          <EmptyState
            title="No orders yet"
            description="Buyer-wise figures appear once orders are confirmed."
          />
        ) : (
          <DataTable
            columns={buyerColumns}
            data={byBuyer}
            searchPlaceholder="Search by buyer"
          />
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          By month and stage
        </h2>
        {byMonth.length === 0 ? (
          <EmptyState
            title="No month has any orders yet"
            description="Each month's orders are grouped by the stage they have reached."
          />
        ) : (
          <DataTable columns={monthColumns} data={byMonth} searchable={false} />
        )}
      </section>
    </div>
  )
}
