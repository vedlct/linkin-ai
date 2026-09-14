import { AlertTriangle, ArrowRight, CircleDollarSign, Gavel, Wallet } from "lucide-react"
import { Link } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetBudgetTotalsQuery,
  useGetBudgetsQuery,
  useGetPiApprovalQueueQuery,
  type BudgetHealth,
  type BudgetRow,
  type PiQueueRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { budgetCheckTone, healthTone, messageOf, money, shortDate, usd } from "./budget-format"

/**
 * What GM Boss opens first.
 *
 * The module answers one question — can this be paid for? — so the dashboard
 * answers it at three sizes: the money as a whole, the ceilings that are in
 * trouble, and the invoices waiting on a decision right now. Anything else
 * belongs on the screens those three link to.
 *
 * Every figure is the server's. Committed follows from approvals and spent from
 * payments, so nothing here is added up in the browser: a total that disagreed
 * with the ceiling it summarises would be worse than no total.
 */

const healthOrder: BudgetHealth[] = ["Exhausted", "Critical", "Warning", "Healthy", "Not Set"]

/** The ceilings worth looking at before anything else. */
const pressing: BudgetHealth[] = ["Exhausted", "Critical", "Warning"]

function Band({ label, count }: { label: BudgetHealth; count: number }) {
  const quiet = count === 0

  return (
    <Link
      to={`/budget/ceilings?health=${encodeURIComponent(label)}`}
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-2 rounded-2xl border bg-card p-4 transition hover:border-primary/40",
        quiet ? "border-dashed border-border/60" : "border-border/70"
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="truncate text-sm font-semibold">{label}</p>
        <span
          className={cn(
            "shrink-0 text-2xl font-semibold tabular-nums",
            quiet && "text-muted-foreground/50"
          )}
        >
          {count}
        </span>
      </div>
      <span
        className={cn(
          "inline-flex w-fit rounded-full px-2.5 py-1 text-[11px] font-semibold",
          healthTone[label]
        )}
      >
        {label === "Not Set" ? "no ceiling yet" : "ceilings"}
      </span>
    </Link>
  )
}

const queueColumns: DataTableColumn<PiQueueRow>[] = [
  {
    key: "pi_no",
    header: "Invoice",
    render: (row) => (
      <Link to={`/budget/approvals?pi=${row.id}`} className="font-medium hover:underline">
        {row.pi_no}
      </Link>
    ),
  },
  { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? "—" },
  { key: "style_no", header: "Style", render: (row) => row.style_no ?? "—" },
  {
    key: "amount",
    header: "Invoiced",
    className: "text-right",
    value: (row) => row.amount,
    render: (row) => (
      <span className="tabular-nums">{money(row.amount, row.currency)}</span>
    ),
  },
  {
    key: "amount_usd_today",
    header: "In USD today",
    className: "text-right",
    value: (row) => row.amount_usd_today ?? 0,
    render: (row) => <span className="tabular-nums">{usd(row.amount_usd_today)}</span>,
  },
  {
    key: "budget_check",
    header: "Against the ceiling",
    render: (row) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
          budgetCheckTone[row.budget_check] ?? budgetCheckTone["No budget set"]
        )}
      >
        {row.budget_check}
      </span>
    ),
  },
  {
    key: "days_waiting",
    header: "Waiting",
    className: "text-right",
    value: (row) => row.days_waiting ?? 0,
    render: (row) =>
      row.days_waiting === null ? (
        "—"
      ) : (
        <span
          className={cn("tabular-nums", row.days_waiting >= 7 && "font-semibold text-rose-600")}
        >
          {row.days_waiting}d
        </span>
      ),
  },
]

const ceilingColumns: DataTableColumn<BudgetRow>[] = [
  {
    key: "budget_no",
    header: "Budget",
    render: (row) => (
      <Link to={`/budget/ceilings?budget=${row.id}`} className="font-medium hover:underline">
        {row.budget_no ?? `#${row.id}`}
      </Link>
    ),
  },
  { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? "—" },
  {
    key: "style_no",
    header: "Style",
    render: (row) => (
      <span>
        {row.style_no ?? "—"}
        <span className="ml-1 text-[11px] uppercase tracking-wide text-muted-foreground">
          {row.budget_type}
        </span>
      </span>
    ),
  },
  {
    key: "allocated",
    header: "Ceiling",
    className: "text-right",
    value: (row) => row.allocated,
    render: (row) => <span className="tabular-nums">{usd(row.allocated)}</span>,
  },
  {
    key: "remaining",
    header: "Left",
    className: "text-right",
    value: (row) => row.remaining,
    render: (row) => (
      <span className={cn("tabular-nums", row.remaining <= 0 && "font-semibold text-rose-600")}>
        {usd(row.remaining)}
      </span>
    ),
  },
  {
    key: "health",
    header: "Health",
    render: (row) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
          healthTone[row.health]
        )}
      >
        {row.utilisation_pct.toFixed(0)}% · {row.health}
      </span>
    ),
  },
  {
    key: "allocated_at",
    header: "Set",
    value: (row) => row.allocated_at ?? "",
    render: (row) => shortDate(row.allocated_at),
  },
]

export function BudgetDashboardPage() {
  const totals = useGetBudgetTotalsQuery(undefined)
  const queue = useGetPiApprovalQueueQuery(undefined)
  const budgets = useGetBudgetsQuery(undefined)

  if (totals.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Budget" />
        <LoadingState />
      </div>
    )
  }

  if (totals.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Budget" />
        <EmptyState
          title="The budget could not be read"
          description={messageOf(totals.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const figures = totals.data
  const waiting = queue.data ?? []
  const inTrouble = (budgets.data ?? [])
    .filter((budget) => pressing.includes(budget.health))
    .sort((a, b) => b.utilisation_pct - a.utilisation_pct)
    .slice(0, 8)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget"
        actions={
          <Button asChild variant="outline">
            <Link to="/budget/approvals">
              {waiting.length > 0 ? `${waiting.length} waiting` : "Approvals"}
              <ArrowRight />
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Allocated"
          value={usd(figures?.allocated)}
          icon={Wallet}
        />
        <MetricCard
          label="Committed — approved, not yet paid"
          value={usd(figures?.committed)}
          tone="warning"
          icon={CircleDollarSign}
        />
        <MetricCard label="Spent" value={usd(figures?.spent)} icon={CircleDollarSign} />
        <MetricCard
          label="Remaining"
          value={usd(figures?.remaining)}
          tone={(figures?.remaining ?? 0) <= 0 ? "danger" : "success"}
          icon={Wallet}
        />
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Ceilings by health
        </h2>
        <div className="flex flex-wrap gap-3">
          {healthOrder.map((band) => (
            <Band key={band} label={band} count={figures?.health?.[band] ?? 0} />
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Gavel className="size-4" />
            Waiting on a decision
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/budget/approvals">Open the queue</Link>
          </Button>
        </div>

        {waiting.length === 0 ? (
          <EmptyState
            title="Nothing is waiting"
            description="Every supplier invoice raised so far has been decided. New ones appear here the moment a merchandiser sends them."
          />
        ) : (
          <DataTable
            columns={queueColumns}
            data={waiting.slice(0, 8)}
            emptyMessage="Nothing is waiting on a decision."
          />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <AlertTriangle className="size-4" />
            Ceilings under pressure
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/budget/ceilings">All budgets</Link>
          </Button>
        </div>

        {inTrouble.length === 0 ? (
          <EmptyState
            title="No ceiling is close to its limit"
            description="A budget appears here once three quarters of it is committed or spent."
          />
        ) : (
          <DataTable
            columns={ceilingColumns}
            data={inTrouble}
            emptyMessage="No ceiling is close to its limit."
          />
        )}
      </section>
    </div>
  )
}
