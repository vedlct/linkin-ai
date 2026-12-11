import { ArrowRight, ClipboardList, Factory, PackageCheck, Truck } from "lucide-react"
import { useMemo } from "react"
import { Link } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { OrdersWaitingForMe } from "@/components/shared/orders-waiting-for-me"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetProductionPlansQuery,
  useGetProductionProgressQuery,
  useGetFloorRequisitionsQuery,
  type ProductionPlanRow,
  type ProductionStage,
  type FloorRequisitionRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../../budget/budget-format"
import { qty } from "../../sourcing/sourcing-format"
import { completionTone, floorLabel, planStatusTone } from "./floor-format"

/**
 * One floor, at a glance.
 *
 * Three questions, in the order somebody walking onto the floor asks them: what
 * is on the board, what did we make yesterday and today, and what are we still
 * waiting on the store for. A line short of thread stops whether or not the
 * board looks healthy, which is why the open requisitions sit on the same
 * screen as the plan.
 *
 * Every figure is the server's. The produced total against a plan is kept by
 * the database from the shifts recorded, so nothing is re-added here.
 */

const planColumns: DataTableColumn<ProductionPlanRow>[] = [
  { key: "po_number", header: "Order", render: (row) => row.po_number ?? `#${row.po_id}` },
  {
    key: "planned_qty",
    header: "Planned",
    className: "text-right",
    value: (row) => row.planned_qty,
    render: (row) => <span className="tabular-nums">{qty(row.planned_qty)}</span>,
  },
  {
    key: "produced_qty",
    header: "Made",
    className: "text-right",
    value: (row) => row.produced_qty,
    render: (row) => <span className="tabular-nums">{qty(row.produced_qty)}</span>,
  },
  {
    key: "completion_pct",
    header: "Done",
    className: "text-right",
    value: (row) => row.completion_pct,
    render: (row) => (
      <span className={cn("font-medium tabular-nums", completionTone(row.completion_pct))}>
        {row.completion_pct.toFixed(0)}%
      </span>
    ),
  },
  {
    key: "planned_end_date",
    header: "Due",
    value: (row) => row.planned_end_date ?? "",
    render: (row) => shortDate(row.planned_end_date),
  },
  {
    key: "status",
    header: "Status",
    render: (row) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
          planStatusTone[row.status] ?? planStatusTone.Planned
        )}
      >
        {row.status}
      </span>
    ),
  },
]

const requisitionColumns: DataTableColumn<FloorRequisitionRow>[] = [
  { key: "requisition_no", header: "Requisition" },
  { key: "po_number", header: "Order", render: (row) => row.po_number ?? `#${row.po_id}` },
  {
    key: "required_by_date",
    header: "Needed by",
    value: (row) => row.required_by_date ?? "",
    render: (row) => {
      const late =
        row.required_by_date !== null &&
        row.required_by_date < new Date().toISOString().slice(0, 10)

      return (
        <span className={cn("whitespace-nowrap", late && "font-semibold text-rose-600")}>
          {shortDate(row.required_by_date)}
        </span>
      )
    },
  },
  { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
  {
    key: "remarks",
    header: "What was asked for",
    sortable: false,
    render: (row) => <span className="text-muted-foreground">{row.remarks ?? dash}</span>,
  },
]

export function FloorDashboardPage({
  stage,
  planningRoute,
  requisitionRoute,
}: {
  stage: ProductionStage
  /** Knitting plans on a board of its own; the other floors do not yet. */
  planningRoute?: string
  requisitionRoute?: string
}) {
  const plans = useGetProductionPlansQuery({ stage })
  const progress = useGetProductionProgressQuery({ stage })
  const requisitions = useGetFloorRequisitionsQuery({ stage })

  const planRows = useMemo(() => plans.data ?? [], [plans.data])
  const progressRows = useMemo(() => progress.data ?? [], [progress.data])

  const today = new Date().toISOString().slice(0, 10)

  const totals = useMemo(() => {
    const running = planRows.filter((plan) =>
      ["Planned", "In Progress"].includes(plan.status)
    )

    const madeToday = progressRows
      .filter((row) => row.production_date === today)
      .reduce((total, row) => total + row.good_qty, 0)

    return {
      onTheBoard: running.length,
      planned: running.reduce((total, plan) => total + plan.planned_qty, 0),
      made: running.reduce((total, plan) => total + plan.produced_qty, 0),
      madeToday,
    }
  }, [planRows, progressRows, today])

  const open = useMemo(
    () => (requisitions.data ?? []).filter((row) => row.status !== "Issued"),
    [requisitions.data]
  )

  if (plans.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={floorLabel[stage]} />
        <LoadingState />
      </div>
    )
  }

  if (plans.error) {
    return (
      <div className="space-y-6">
        <PageHeader title={floorLabel[stage]} />
        <EmptyState
          title="The floor could not be read"
          description={messageOf(plans.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const outstanding = Math.max(totals.planned - totals.made, 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title={floorLabel[stage]}
        actions={
          planningRoute ? (
            <Button asChild variant="outline">
              <Link to={planningRoute}>
                Planning board
                <ArrowRight />
              </Link>
            </Button>
          ) : undefined
        }
      />

      {/* The orders this floor moves on next: taken on, finished, handed to the next floor. */}
      <OrdersWaitingForMe />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Orders on the floor" value={String(totals.onTheBoard)} icon={Factory} />
        <MetricCard label="Planned" value={qty(totals.planned)} />
        <MetricCard label="Made" value={qty(totals.made)} tone="success" icon={PackageCheck} />
        <MetricCard
          label="Still to make"
          value={qty(outstanding)}
          tone={outstanding > 0 ? "warning" : "success"}
        />
      </div>

      {totals.madeToday > 0 ? (
        <p className="rounded-2xl bg-secondary/60 px-4 py-3 text-sm">
          <span className="font-semibold tabular-nums">{qty(totals.madeToday)}</span> good today,
          across {progressRows.filter((row) => row.production_date === today).length} shift sheets.
        </p>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Factory className="size-4" />
            On the board
          </h2>
          {planningRoute ? (
            <Button asChild variant="ghost" size="sm">
              <Link to={planningRoute}>All plans</Link>
            </Button>
          ) : null}
        </div>

        {planRows.length === 0 ? (
          <EmptyState
            title={`Nothing is planned on ${floorLabel[stage].toLowerCase()}`}
            description="An order reaches a floor by being planned onto it. What gets made is then recorded against that plan, shift by shift."
          />
        ) : (
          <DataTable
            columns={planColumns}
            data={planRows.slice(0, 8)}
            emptyMessage="Nothing is on the board."
          />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <ClipboardList className="size-4" />
            Waiting on the store
          </h2>
          {requisitionRoute ? (
            <Button asChild variant="ghost" size="sm">
              <Link to={requisitionRoute}>All requisitions</Link>
            </Button>
          ) : null}
        </div>

        {open.length === 0 ? (
          <EmptyState
            title="Nothing is outstanding with the store"
            description="Every requisition this floor raised has been issued against. A line short of materials stops whether or not the board looks healthy — this is where that shows."
          />
        ) : (
          <DataTable
            columns={requisitionColumns}
            data={open}
            emptyMessage="Nothing is outstanding."
          />
        )}
      </section>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Truck className="size-3.5" />
        What the store actually issued is on this floor's issuance log.
      </p>
    </div>
  )
}
