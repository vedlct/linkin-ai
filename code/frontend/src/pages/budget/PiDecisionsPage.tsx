import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { cn } from "@/lib/utils"
import { useGetPiDecisionsQuery, type PiDecisionRow } from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate, usd } from "./budget-format"

/**
 * Every decision, and what it rested on.
 *
 * A decision cannot be altered or deleted — the database refuses both — so this
 * is a record rather than a list of things to manage. Each row carries the rate
 * that was applied and the ceiling's balance before and after, which is what
 * lets an approval from last season be re-read without depending on today's
 * rate or today's budget.
 */

type DecisionRecord = PiDecisionRow & {
  pi_id: number
  pi_no: string | null
  supplier: string | null
  budget_no: string | null
}

const columns: DataTableColumn<DecisionRecord>[] = [
  {
    key: "decision_date",
    header: "Decided",
    value: (row) => row.decision_date ?? "",
    render: (row) => shortDate(row.decision_date),
  },
  { key: "pi_no", header: "Invoice", render: (row) => row.pi_no ?? dash },
  { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
  { key: "budget_no", header: "Budget", render: (row) => row.budget_no ?? "no ceiling" },
  {
    key: "decision",
    header: "Decision",
    render: (row) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
          row.decision === "Approved"
            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
            : "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
        )}
      >
        {row.decision}
        {row.attempt_no > 1 ? ` · attempt ${row.attempt_no}` : ""}
      </span>
    ),
  },
  {
    key: "amount",
    header: "Invoiced",
    className: "text-right",
    value: (row) => row.amount,
    render: (row) => <span className="tabular-nums">{money(row.amount, row.currency)}</span>,
  },
  {
    key: "fx_rate_used",
    header: "Rate applied",
    className: "text-right",
    value: (row) => row.fx_rate_used,
    render: (row) => <span className="tabular-nums">{row.fx_rate_used}</span>,
  },
  {
    key: "amount_usd",
    header: "USD",
    className: "text-right",
    value: (row) => row.amount_usd,
    render: (row) => <span className="tabular-nums">{usd(row.amount_usd)}</span>,
  },
  {
    key: "budget_remaining_before",
    header: "Ceiling before",
    className: "text-right",
    value: (row) => row.budget_remaining_before ?? 0,
    render: (row) => <span className="tabular-nums">{usd(row.budget_remaining_before)}</span>,
  },
  {
    key: "budget_remaining_after",
    header: "After",
    className: "text-right",
    value: (row) => row.budget_remaining_after ?? 0,
    render: (row) => <span className="tabular-nums">{usd(row.budget_remaining_after)}</span>,
  },
  { key: "approved_by", header: "By", render: (row) => row.approved_by ?? dash },
  {
    key: "rejection_reason",
    header: "Reason",
    sortable: false,
    render: (row) => (
      <span className="text-muted-foreground">
        {row.rejection_reason ?? row.remarks ?? dash}
      </span>
    ),
  },
]

export function PiDecisionsPage() {
  const decisions = useGetPiDecisionsQuery(undefined)

  if (decisions.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Decision Record" />
        <LoadingState />
      </div>
    )
  }

  if (decisions.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Decision Record" />
        <EmptyState
          title="The record could not be read"
          description={messageOf(decisions.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const rows = decisions.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader title="Decision Record" />

      {rows.length === 0 ? (
        <EmptyState
          title="Nothing has been decided yet"
          description="Every approval and refusal is kept here for good, with the rate applied and the ceiling's balance before and after."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by invoice, supplier or budget"
          emptyMessage="No decision matches that."
        />
      )}
    </div>
  )
}
