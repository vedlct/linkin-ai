import { useMemo, useState } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { cn } from "@/lib/utils"
import { useGetPoTrackerQuery, type PoTrackerRow } from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import {
  dash,
  deliveryTone,
  messageOf,
  num,
  pcs,
  reportMoney,
  shortDate,
  text,
} from "./report-format"

/**
 * PO Detail Tracker — where every order has reached, in one table.
 *
 * The client's own complaint was that answering "where is this order?" meant
 * asking four departments. `vw_po_detail_tracker` answers it in one row: the
 * stage the order has reached, how much of it is confirmed, how much has
 * shipped, what is left, and whether the delivery date has passed.
 *
 * The delivery flag is the view's, not this screen's — it is computed from the
 * delivery date against today in the database, so the export, the API and the
 * screen cannot disagree about which orders are late.
 */

export function PoTrackerPage() {
  const [stage, setStage] = useState("All stages")
  const [search, setSearch] = useState("")

  const tracker = useGetPoTrackerQuery(undefined)
  const rows = useMemo(() => tracker.data ?? [], [tracker.data])

  const stages = useMemo(() => {
    const seen = new Map<string, string>()

    rows.forEach((row) => {
      const code = text(row, "stage_code")
      if (code) seen.set(code, text(row, "stage_name") || code)
    })

    return ["All stages", ...Array.from(seen.values())]
  }, [rows])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()

    return rows.filter((row) => {
      if (stage !== "All stages" && text(row, "stage_name") !== stage) return false
      if (!query) return true

      return [
        text(row, "po_number"),
        text(row, "buyer_name"),
        text(row, "style_no"),
        text(row, "style_name"),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [rows, search, stage])

  const totals = useMemo(
    () =>
      filtered.reduce<{
        confirmed: number
        shipped: number
        balance: number
        overdue: number
      }>(
        (sum, row) => ({
          confirmed: sum.confirmed + num(row, "confirmed_qty"),
          shipped: sum.shipped + num(row, "shipped_qty"),
          balance: sum.balance + num(row, "balance_qty"),
          overdue: sum.overdue + (text(row, "delivery_flag") === "Overdue" ? 1 : 0),
        }),
        { confirmed: 0, shipped: 0, balance: 0, overdue: 0 }
      ),
    [filtered]
  )

  const columns: DataTableColumn<PoTrackerRow>[] = [
    {
      key: "po_number",
      header: "PO",
      value: (row) => text(row, "po_number"),
      render: (row) => (
        <div>
          <p className="font-medium">{text(row, "po_number") || dash}</p>
          <p className="text-xs text-muted-foreground">{text(row, "buyer_name")}</p>
        </div>
      ),
    },
    {
      key: "style_no",
      header: "Style",
      value: (row) => text(row, "style_no"),
      render: (row) => (
        <div>
          <p>{text(row, "style_no") || dash}</p>
          <p className="text-xs text-muted-foreground">
            {[text(row, "season_code"), text(row, "gauge_code")].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    {
      key: "production_unit",
      header: "Unit",
      value: (row) => text(row, "production_unit"),
      render: (row) => text(row, "production_unit") || dash,
    },
    {
      key: "stage_name",
      header: "Stage",
      value: (row) => text(row, "stage_name"),
      render: (row) => (
        <div className="min-w-[9rem] space-y-1">
          <p className="text-xs font-medium">{text(row, "stage_name") || dash}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.min(100, Math.max(0, num(row, "progress_pct")))}%` }}
            />
          </div>
        </div>
      ),
    },
    {
      key: "confirmed_qty",
      header: "Confirmed",
      className: "text-right",
      value: (row) => num(row, "confirmed_qty"),
      render: (row) => <span className="tabular-nums">{pcs(num(row, "confirmed_qty"))}</span>,
    },
    {
      key: "shipped_qty",
      header: "Shipped",
      className: "text-right",
      value: (row) => num(row, "shipped_qty"),
      render: (row) => <span className="tabular-nums">{pcs(num(row, "shipped_qty"))}</span>,
    },
    {
      key: "balance_qty",
      header: "Balance",
      className: "text-right",
      value: (row) => num(row, "balance_qty"),
      render: (row) => (
        <span className="font-medium tabular-nums">{pcs(num(row, "balance_qty"))}</span>
      ),
    },
    {
      key: "order_value",
      header: "Value",
      className: "text-right",
      value: (row) => num(row, "order_value"),
      render: (row) => (
        <span className="tabular-nums">
          {reportMoney(num(row, "order_value"), text(row, "currency_code") || "USD")}
        </span>
      ),
    },
    {
      key: "delivery_date",
      header: "Delivery",
      value: (row) => text(row, "delivery_date"),
      render: (row) => {
        const flag = text(row, "delivery_flag") || "No Date"
        const days = row.days_to_delivery

        return (
          <div className="space-y-1">
            <p className="text-xs">{shortDate(text(row, "delivery_date") || null)}</p>
            <span
              className={cn(
                "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
                deliveryTone[flag] ?? deliveryTone["No Date"]
              )}
            >
              {flag}
              {days !== null && days !== undefined && flag !== "Shipped"
                ? ` · ${Math.abs(Number(days))}d`
                : ""}
            </span>
          </div>
        )
      },
    },
  ]

  if (tracker.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="PO detail tracker" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="PO detail tracker"
        description="Where every order has reached, across every department, without asking four of them."
        actions={
          <ReportExportButtons
            reportTitle="PO Detail Tracker"
            tables={[
              {
                title: "PO Detail Tracker",
                columns: [
                  "PO",
                  "Buyer",
                  "Style",
                  "Unit",
                  "Stage",
                  "Confirmed",
                  "Shipped",
                  "Balance",
                  "Value",
                  "Currency",
                  "Delivery",
                  "Flag",
                ],
                rows: filtered.map((row) => [
                  text(row, "po_number"),
                  text(row, "buyer_name"),
                  text(row, "style_no"),
                  text(row, "production_unit"),
                  text(row, "stage_name"),
                  num(row, "confirmed_qty"),
                  num(row, "shipped_qty"),
                  num(row, "balance_qty"),
                  num(row, "order_value"),
                  text(row, "currency_code"),
                  text(row, "delivery_date"),
                  text(row, "delivery_flag"),
                ]),
              },
            ]}
          />
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Orders" value={pcs(filtered.length)} />
        <MetricCard label="Confirmed" value={`${pcs(totals.confirmed)} pcs`} />
        <MetricCard label="Shipped" value={`${pcs(totals.shipped)} pcs`} tone="success" />
        <MetricCard
          label="Past their delivery date"
          value={pcs(totals.overdue)}
          tone={totals.overdue > 0 ? "danger" : "success"}
        />
      </div>

      <SearchFilterBar
        filters={stages}
        activeFilter={stage}
        onFilterChange={setStage}
        searchPlaceholder="Search by PO, buyer or style"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {tracker.error ? (
        <EmptyState
          title="The tracker could not be read"
          description={messageOf(tracker.error, "The server did not answer.")}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No order matches that"
          description="Try another stage, or clear the search."
        />
      ) : (
        <DataTable columns={columns} data={filtered} searchable={false} />
      )}
    </div>
  )
}
