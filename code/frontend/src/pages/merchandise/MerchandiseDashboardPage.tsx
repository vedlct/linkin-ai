import { AlertTriangle, CalendarCheck2, ClipboardList, HandHelping, Shirt } from "lucide-react"
import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import { cn } from "@/lib/utils"
import {
  useGetMerchandiseSummaryQuery,
  type MerchandisePipelineRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import type { PurchaseOrder } from "@/types/modules"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * Where every open order is standing, and what is about to be late.
 *
 * Every figure here is the database's. The screen this replaced counted the
 * orders the browser happened to be holding, which is the page it had been
 * handed rather than the book — so "Open POs" meant "open POs among the fifty
 * that were fetched", and nobody reading it could have known.
 *
 * The pipeline is grouped by the module that owns the stage rather than by
 * status, because a merchandiser's day is chasing orders sitting with somebody
 * else. "Design has four of mine" is the sentence; "four are SENT_TO_DESIGN"
 * is the same fact in a form nobody acts on.
 *
 * Nothing is padded. The old screen topped a short list up to three rows with
 * unrelated orders, so "PO Current Month" could show an order due next March.
 * An empty table is better than a true-looking one.
 */
export function MerchandiseDashboardPage() {
  const summary = useGetMerchandiseSummaryQuery(undefined)

  if (summary.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Merchandise Dashboard" />
        <LoadingState />
      </div>
    )
  }

  if (summary.error || !summary.data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Merchandise Dashboard" />
        <EmptyState
          title="The figures could not be read"
          description={messageOf(summary.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const figures = summary.data
  const busiest = Math.max(1, ...figures.pipeline.map((row) => row.orders))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Merchandise Dashboard"
        description="Every open order, where it is standing, and who has to move next."
      />

      <section className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <MetricCard
          label="Open orders"
          value={String(figures.open_orders)}
          icon={ClipboardList}
        />
        <MetricCard label="Styles in hand" value={String(figures.styles)} icon={Shirt} />
        <MetricCard
          label="With another department"
          value={String(figures.waiting_on_others)}
          icon={HandHelping}
          tone={figures.waiting_on_others > 0 ? "warning" : "default"}
        />
        <MetricCard
          label="Past their date"
          value={String(figures.past_their_date)}
          icon={AlertTriangle}
          tone={figures.past_their_date > 0 ? "danger" : "success"}
        />
        <MetricCard
          label="Due this month"
          value={String(figures.due_this_month)}
          icon={CalendarCheck2}
        />
        <MetricCard label="Still to ship" value={qty(figures.balance_qty)} />
      </section>

      <section className="rounded-[2rem] border border-border/70 bg-card p-6">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Where the open orders are standing</h2>
          <p className="text-xs text-muted-foreground">
            {qty(figures.confirmed_qty)} confirmed across {figures.open_orders} orders
          </p>
        </div>
        <p className="mb-5 text-sm leading-6 text-muted-foreground">
          Grouped by the department whose move it is. A marked row is an order
          merchandising raised and cannot advance on its own.
        </p>

        {figures.pipeline.length === 0 ? (
          <EmptyState
            title="Nothing is open"
            description="Every order on the book has finished."
          />
        ) : (
          <ul className="space-y-2">
            {figures.pipeline.map((row) => (
              <PipelineRow key={row.stage} row={row} busiest={busiest} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Not yet handed on</h2>
          <p className="text-sm text-muted-foreground">
            Drafted or created, and still sitting with merchandising.
          </p>
        </div>
        {figures.new_orders.length === 0 ? (
          <EmptyState
            title="Nothing is waiting here"
            description="Every order raised has been passed on to the next department."
          />
        ) : (
          <DataTable columns={orderColumns} data={figures.new_orders} searchable={false} compact />
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Due this month</h2>
          <p className="text-sm text-muted-foreground">
            Open orders whose CCD — or delivery date, where there is no CCD —
            falls in this month. Soonest first.
          </p>
        </div>
        {figures.due_this_month_orders.length === 0 ? (
          <EmptyState
            title="Nothing is due this month"
            description="Shown empty rather than filled out with orders due later, which is what this table used to do."
          />
        ) : (
          <DataTable
            columns={orderColumns}
            data={figures.due_this_month_orders}
            searchable={false}
            compact
          />
        )}
      </section>
    </div>
  )
}

function PipelineRow({ row, busiest }: { row: MerchandisePipelineRow; busiest: number }) {
  return (
    <li className="flex items-center gap-4 rounded-2xl bg-secondary/50 px-4 py-3">
      <div className="w-32 shrink-0">
        <p className="text-sm font-medium">{row.stage}</p>
        <p
          className={cn(
            "text-xs",
            row.waiting_on_somebody_else ? "text-amber-600" : "text-muted-foreground"
          )}
        >
          {row.waiting_on_somebody_else ? `with ${row.owner}` : "ours"}
        </p>
      </div>

      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-background">
        <div
          className={cn(
            "h-full rounded-full",
            row.waiting_on_somebody_else ? "bg-amber-400" : "bg-primary"
          )}
          style={{ width: `${Math.round((row.orders / busiest) * 100)}%` }}
        />
      </div>

      <div className="w-36 shrink-0 text-right">
        <p className="text-sm font-semibold tabular-nums">
          {row.orders} {row.orders === 1 ? "order" : "orders"}
        </p>
        <p className="text-xs tabular-nums text-muted-foreground">{qty(row.qty)}</p>
      </div>
    </li>
  )
}

const orderColumns: DataTableColumn<PurchaseOrder>[] = [
  {
    key: "poNumber",
    header: "Order",
    render: (row) => <span className="font-medium">{row.poNumber}</span>,
  },
  { key: "buyer", header: "Buyer" },
  {
    key: "style",
    header: "Style",
    render: (row) => row.styleNo || row.style || dash,
  },
  {
    key: "quantity",
    header: "Qty",
    className: "text-right",
    value: (row) => row.quantity,
    render: (row) => <span className="tabular-nums">{qty(row.quantity)}</span>,
  },
  {
    key: "deliveryDate",
    header: "Due",
    value: (row) => row.ccd || row.deliveryDate || "",
    render: (row) => {
      // The adapter hands back "" for a missing date, which ?? would keep.
      const due = row.ccd || row.deliveryDate
      const late = Boolean(due) && due < new Date().toISOString().slice(0, 10)

      return <span className={cn(late && "font-semibold text-rose-600")}>{shortDate(due)}</span>
    },
  },
  {
    key: "status",
    header: "Standing",
    render: (row) => <StatusBadge value={String(row.status)} />,
  },
]
