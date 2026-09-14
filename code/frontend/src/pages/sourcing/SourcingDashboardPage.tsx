import { ArrowRight, Boxes, FileText, PackageSearch, ShoppingCart } from "lucide-react"
import { Link } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetRequirementTotalsQuery,
  useGetRequirementsQuery,
  useGetSupplierPisQuery,
  type RequirementRow,
  type SourcingFlag,
  type SupplierPiRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate } from "../budget/budget-format"
import { flagTone, qty } from "./sourcing-format"

/**
 * Sourcing, at a glance.
 *
 * The module's work is a sequence — what is needed, what stock covers, what is
 * bought — so the dashboard is read in that order: how many lines are waiting
 * on a look in the store, how many still have to be bought, and which invoices
 * are sitting with GM Boss.
 *
 * Quantities are never totalled across materials. Kilos of yarn and pieces of
 * button added together is a number nobody can use, so what is counted here is
 * lines.
 */

const flagOrder: SourcingFlag[] = ["Overdue", "Due Soon", "On Track", "No Date", "Covered"]

function Band({ label, count }: { label: SourcingFlag; count: number }) {
  const quiet = count === 0

  return (
    <Link
      to="/sourcing/requirements"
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
          flagTone[label]
        )}
      >
        {label === "Covered" ? "nothing to buy" : "material lines"}
      </span>
    </Link>
  )
}

const toBuyColumns: DataTableColumn<RequirementRow>[] = [
  {
    key: "material",
    header: "Material",
    render: (row) => (
      <Link
        to={`/sourcing/requirements?requirement=${row.id}`}
        className="font-medium hover:underline"
      >
        {row.material ?? row.material_code ?? dash}
      </Link>
    ),
  },
  {
    key: "po_number",
    header: "For",
    render: (row) => row.po_number ?? (row.sample_round ? `Sample ${row.sample_round}` : dash),
  },
  { key: "style_no", header: "Style", render: (row) => row.style_no ?? dash },
  {
    key: "required_qty",
    header: "Needs",
    className: "text-right",
    value: (row) => row.required_qty,
    render: (row) => <span className="tabular-nums">{qty(row.required_qty, row.uom)}</span>,
  },
  {
    key: "stock_covered_qty",
    header: "From stock",
    className: "text-right",
    value: (row) => row.stock_covered_qty,
    render: (row) => <span className="tabular-nums">{qty(row.stock_covered_qty)}</span>,
  },
  {
    key: "uncovered_qty",
    header: "Still to buy",
    className: "text-right",
    value: (row) => row.uncovered_qty,
    render: (row) => (
      <span className="font-semibold tabular-nums">{qty(row.uncovered_qty)}</span>
    ),
  },
  {
    key: "required_by_date",
    header: "Needed by",
    value: (row) => row.required_by_date ?? "",
    render: (row) => shortDate(row.required_by_date),
  },
  {
    key: "sourcing_flag",
    header: "",
    sortable: false,
    render: (row) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
          flagTone[row.sourcing_flag]
        )}
      >
        {row.sourcing_flag}
      </span>
    ),
  },
]

const invoiceColumns: DataTableColumn<SupplierPiRow>[] = [
  {
    key: "pi_no",
    header: "Invoice",
    render: (row) => (
      <Link to={`/sourcing/invoices?pi=${row.id}`} className="font-medium hover:underline">
        {row.pi_no}
      </Link>
    ),
  },
  { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
  { key: "style_no", header: "Style", render: (row) => row.style_no ?? dash },
  {
    key: "amount",
    header: "Invoiced",
    className: "text-right",
    value: (row) => row.amount,
    render: (row) => <span className="tabular-nums">{money(row.amount, row.currency)}</span>,
  },
  { key: "budget_no", header: "Against", render: (row) => row.budget_no ?? "no ceiling" },
  { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
  {
    key: "pi_date",
    header: "Dated",
    value: (row) => row.pi_date ?? "",
    render: (row) => shortDate(row.pi_date),
  },
]

export function SourcingDashboardPage() {
  const totals = useGetRequirementTotalsQuery(undefined)
  const requirements = useGetRequirementsQuery({ outstandingOnly: true })
  const invoices = useGetSupplierPisQuery(undefined)

  if (totals.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Sourcing" />
        <LoadingState />
      </div>
    )
  }

  if (totals.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Sourcing" />
        <EmptyState
          title="Sourcing could not be read"
          description={messageOf(totals.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const figures = totals.data
  const toBuy = (requirements.data ?? [])
    .slice()
    .sort((a, b) => (a.required_by_date ?? "9999").localeCompare(b.required_by_date ?? "9999"))
    .slice(0, 8)

  const waiting = (invoices.data ?? []).filter((invoice) =>
    ["Submitted", "Pending Approval"].includes(invoice.status)
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sourcing"
        actions={
          <Button asChild variant="outline">
            <Link to="/sourcing/requirements">
              Requirements
              <ArrowRight />
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Material lines"
          value={String(figures?.requirement_count ?? 0)}
          icon={Boxes}
        />
        <MetricCard
          label="Store not yet checked"
          value={String(figures?.awaiting_stock_check ?? 0)}
          tone={(figures?.awaiting_stock_check ?? 0) > 0 ? "warning" : "default"}
          icon={PackageSearch}
        />
        <MetricCard
          label="Still to be bought"
          value={String(figures?.to_be_sourced ?? 0)}
          icon={ShoppingCart}
        />
        <MetricCard
          label="Covered by stock"
          value={String(figures?.covered_by_stock ?? 0)}
          tone="success"
          icon={Boxes}
        />
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          How urgently
        </h2>
        <div className="flex flex-wrap gap-3">
          {flagOrder.map((flag) => (
            <Band key={flag} label={flag} count={figures?.flags?.[flag] ?? 0} />
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <ShoppingCart className="size-4" />
            Waiting to be bought
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/sourcing/requirements">All requirements</Link>
          </Button>
        </div>

        {toBuy.length === 0 ? (
          <EmptyState
            title="Nothing is waiting to be bought"
            description="Every requirement worked out so far is either covered from stock or already ordered."
          />
        ) : (
          <DataTable
            columns={toBuyColumns}
            data={toBuy}
            emptyMessage="Nothing is waiting to be bought."
          />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <FileText className="size-4" />
            With GM Boss
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/sourcing/invoices">All invoices</Link>
          </Button>
        </div>

        {waiting.length === 0 ? (
          <EmptyState
            title="No invoice is waiting on a decision"
            description="An invoice sits here between being sent and being decided. Until one is approved, no money is committed against a ceiling."
          />
        ) : (
          <DataTable
            columns={invoiceColumns}
            data={waiting}
            emptyMessage="No invoice is waiting."
          />
        )}
      </section>
    </div>
  )
}
