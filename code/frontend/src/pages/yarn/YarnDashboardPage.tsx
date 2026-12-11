import {
  AlertTriangle,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  Cable,
  FileSearch,
  Package,
  Send,
  Truck,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { useMemo } from "react"
import { Link } from "react-router"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { OrdersWaitingForMe } from "@/components/shared/orders-waiting-for-me"
import { PageHeader } from "@/components/shared/page-header"
import { cn } from "@/lib/utils"
import {
  useGetYarnBatchesQuery,
  useGetYarnDashboardQuery,
  useGetYarnInventoryQuery,
  useGetYarnOrdersQuery,
  useGetYarnRequestsQuery,
} from "@/services/linkin-api"

import { batchTone, kg, messageOf, requestTone, shortDate } from "./yarn-format"

/**
 * What the yarn module opens on.
 *
 * Eight figures across the top — what is asked for, what is short, what is in
 * the store and what came in this week — beside the yarn types the store holds
 * most of. Under them, the latest requests and the latest lots at the gate, so
 * the day's work is on the first screen. A figure that stops a floor (a lot not
 * inspected, a request nobody has answered) is coloured to say so.
 */

type Tile = { label: string; value: string; icon: LucideIcon; tone: string; to: string; alarming?: boolean }

const TONES = {
  orange: "bg-orange-100 text-orange-600 dark:bg-orange-400/15 dark:text-orange-300",
  amber: "bg-amber-100 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300",
  rose: "bg-rose-100 text-rose-600 dark:bg-rose-400/15 dark:text-rose-300",
  emerald: "bg-emerald-100 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300",
  sky: "bg-sky-100 text-sky-600 dark:bg-sky-400/15 dark:text-sky-300",
  violet: "bg-violet-100 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300",
}

/** The first day of "this week" — the last seven days — fixed when the page loads. */
const WEEK_AGO = new Date(new Date().setDate(new Date().getDate() - 7)).toISOString().slice(0, 10)

const num = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function YarnDashboardPage() {
  const dashboard = useGetYarnDashboardQuery(undefined)
  const requests = useGetYarnRequestsQuery(undefined)
  const batches = useGetYarnBatchesQuery(undefined)
  const orders = useGetYarnOrdersQuery(undefined)
  const inventory = useGetYarnInventoryQuery({ inStockOnly: true })

  const figures = dashboard.data
  const stock = useMemo(() => inventory.data ?? [], [inventory.data])

  // The yarn types the store holds most of, by what is free to issue.
  const byType = useMemo(() => {
    const totals = new Map<string, number>()
    for (const row of stock) {
      const name = String(row.material_name ?? row.composition ?? "Yarn")
      totals.set(name, (totals.get(name) ?? 0) + num(row.qty_available))
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
  }, [stock])

  if (dashboard.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Yarn Control Dashboard" />
        <LoadingState />
      </div>
    )
  }

  if (dashboard.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Yarn Control Dashboard" />
        <EmptyState title="The figures could not be read" description={messageOf(dashboard.error, "The server did not answer.")} />
      </div>
    )
  }

  const allRequests = requests.data ?? []
  const allBatches = batches.data ?? []
  const available = stock.reduce((sum, row) => sum + num(row.qty_available), 0)
  const lowTypes = new Set(stock.filter((row) => row.stock_status === "Low").map((row) => String(row.material_name))).size
  const pendingKg = allRequests.filter((row) => row.status === "Pending" || row.status === "Checking").reduce((sum, row) => sum + row.required_qty, 0)
  const weekly = allBatches
    .filter((row) => row.delivery_date && row.delivery_date.slice(0, 10) >= WEEK_AGO)
    .reduce((sum, row) => sum + row.quantity, 0)
  const inspected = allBatches.reduce((sum, row) => sum + row.accepted_qty + row.rejected_qty, 0)
  const types = new Set([
    ...stock.map((row) => String(row.material_name ?? "")),
    ...(orders.data ?? []).map((row) => row.yarn_type),
  ].filter(Boolean)).size

  const tiles: Tile[] = [
    { label: "Yarn Types", value: String(types).padStart(2, "0"), icon: Cable, tone: TONES.orange, to: "/yarn/inventory" },
    { label: "Pending Requisition", value: `${kg(pendingKg)} kg`, icon: ClipboardList, tone: TONES.amber, to: "/yarn/requisition", alarming: pendingKg > 0 },
    { label: "Low Stock Types", value: String(lowTypes).padStart(2, "0"), icon: AlertTriangle, tone: TONES.rose, to: "/yarn/inventory", alarming: lowTypes > 0 },
    { label: "Weekly Received", value: `${kg(weekly)} kg`, icon: Truck, tone: TONES.emerald, to: "/yarn/receipt" },
    { label: "Inspection Done", value: `${kg(inspected)} kg`, icon: ClipboardCheck, tone: TONES.orange, to: "/yarn/inspection" },
    {
      label: "Pending Checks",
      value: String(figures?.batches_awaiting_inspection ?? 0).padStart(2, "0"),
      icon: FileSearch,
      tone: TONES.amber,
      to: "/yarn/inspection",
      alarming: (figures?.batches_awaiting_inspection ?? 0) > 0,
    },
    { label: "Active Orders", value: String(figures?.live_orders ?? 0).padStart(2, "0"), icon: Send, tone: TONES.orange, to: "/yarn/po-list" },
    { label: "Available Stock", value: `${kg(available)} kg`, icon: Boxes, tone: TONES.emerald, to: "/yarn/inventory" },
  ]

  return (
    <div className="space-y-8">
      <PageHeader title="Yarn Control Dashboard" description="From “can we cover this order?” to “it is on the machine”." />
      <OrdersWaitingForMe />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_30rem]">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {tiles.map((tile) => {
            const Icon = tile.icon
            return (
              <Link
                key={tile.label}
                to={tile.to}
                className={cn(
                  "flex min-h-28 flex-col justify-between rounded-2xl border bg-card p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  tile.alarming ? "border-amber-300 dark:border-amber-400/40" : "border-border"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{tile.label}</span>
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", tile.tone)}>
                    <Icon className="size-4" />
                  </span>
                </div>
                <span className="text-2xl font-bold tracking-tight tabular-nums">{tile.value}</span>
              </Link>
            )
          })}
        </div>

        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Top 10 Qty with Yarn Types</h2>
              <p className="text-xs text-muted-foreground">Ranked by stock free to issue</p>
            </div>
            <div className="rounded-xl bg-orange-100 px-3 py-1.5 text-right dark:bg-orange-400/15">
              <p className="text-[10px] font-semibold tracking-wide text-orange-700 uppercase dark:text-orange-300">Total</p>
              <p className="text-sm font-bold text-orange-700 tabular-nums dark:text-orange-200">{kg(available)} kg</p>
            </div>
          </div>
          {byType.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nothing in the yarn store yet.</p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">#</th>
                    <th className="px-3 py-2 text-left font-semibold">Yarn Type</th>
                    <th className="px-3 py-2 text-right font-semibold">Count (kg)</th>
                  </tr>
                </thead>
                <tbody>
                  {byType.map(([name, qty], index) => (
                    <tr key={name} className="border-t border-border">
                      <td className="px-3 py-2 text-muted-foreground tabular-nums">{index + 1}</td>
                      <td className="px-3 py-2">{name}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{kg(qty)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <Recent title="Recent Yarn Check Requests" to="/yarn/requisition" empty="No yarn has been asked for yet.">
        {allRequests.length > 0 ? (
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                {["PO Number", "Buyer", "Yarn", "Color", "Qty (kg)", "Needed by", "Status"].map((head) => (
                  <th key={head} className={cn("px-4 py-3 text-left font-semibold", head === "Qty (kg)" && "text-right")}>
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allRequests.slice(0, 6).map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-4 py-3 font-medium">{row.po_number ?? "—"}</td>
                  <td className="px-4 py-3">{row.buyer ?? "—"}</td>
                  <td className="max-w-[18rem] truncate px-4 py-3" title={row.yarn_composition}>
                    {row.material ?? row.yarn_composition}
                  </td>
                  <td className="px-4 py-3">{row.colour ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{kg(row.required_qty)}</td>
                  <td className="px-4 py-3">{shortDate(row.required_by_date)}</td>
                  <td className="px-4 py-3">
                    <span className={cn("inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold", requestTone[row.status])}>{row.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Recent>

      <Recent title="Recent Delivery Batches" to="/yarn/receipt" empty="No lot has arrived yet.">
        {allBatches.length > 0 ? (
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                {["Batch No", "PO", "Supplier", "Qty (kg)", "Delivery Date", "Inspection"].map((head) => (
                  <th key={head} className={cn("px-4 py-3 text-left font-semibold", head === "Qty (kg)" && "text-right")}>
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allBatches.slice(0, 6).map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-4 py-3 font-medium">{row.batch_number}</td>
                  <td className="px-4 py-3">{row.po_number ?? "—"}</td>
                  <td className="px-4 py-3">{row.supplier ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{kg(row.quantity)}</td>
                  <td className="px-4 py-3">{shortDate(row.delivery_date)}</td>
                  <td className="px-4 py-3">
                    <span className={cn("inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold", batchTone[row.inspection_status])}>
                      {row.inspection_status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Recent>

      {(figures?.overdue_orders ?? 0) > 0 || (figures?.swatches_rejected ?? 0) > 0 ? (
        <div className="flex flex-wrap gap-3 text-sm">
          {(figures?.overdue_orders ?? 0) > 0 ? (
            <Link to="/yarn/po-list" className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-200">
              <Package className="size-4" /> {figures?.overdue_orders} yarn order(s) late
            </Link>
          ) : null}
          {(figures?.swatches_rejected ?? 0) > 0 ? (
            <Link to="/yarn/swatch-card" className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-200">
              <AlertTriangle className="size-4" /> {figures?.swatches_rejected} shade(s) rejected
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function Recent({ title, to, empty, children }: { title: string; to: string; empty: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Link to={to} className="rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold hover:bg-muted">
          View All
        </Link>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
        {children ?? <p className="p-6 text-center text-sm text-muted-foreground">{empty}</p>}
      </div>
    </section>
  )
}
