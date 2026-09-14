import { History, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import {
  useCreateBudgetMutation,
  useGetBudgetQuery,
  useGetBudgetsQuery,
  useGetReferenceDataQuery,
  useReviseBudgetMutation,
  type BudgetHealth,
  type BudgetRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { healthTone, messageOf, shortDate, usd } from "./budget-format"

/**
 * The ceilings themselves.
 *
 * Allocating one is a small form; moving one is a smaller one with a reason
 * box, and the reason is the point. The client's answer to Q11 was that GM Boss
 * may change a ceiling whenever they like — so the control is not a lock on the
 * figure, it is the record beside it. This screen exists to make that record
 * legible: every budget carries its revisions, oldest at the bottom, each with
 * what it was, what it became and why.
 *
 * A ceiling cannot be cut below what is already committed and spent. That is
 * refused by the procedure rather than hidden from the form, because a
 * disabled field explains nothing and a refusal that names the figure does.
 */

type AllocateForm = {
  buyer_id: string
  style_id: string
  budget_type: string
  allocated_amount: string
  valid_from: string
  valid_to: string
  remarks: string
}

type ReviseForm = {
  allocated_amount: string
  reason: string
}

const emptyAllocate: AllocateForm = {
  buyer_id: "",
  style_id: "",
  budget_type: "BULK",
  allocated_amount: "",
  valid_from: "",
  valid_to: "",
  remarks: "",
}

export function BudgetCeilingsPage() {
  /**
   * Management holds budget read-only — it is looked at, not set.
   * Offering a button the server refuses teaches that from an error message
   * rather than from the screen.
   *
   * This decides what to draw, never what is allowed. The server decides that
   * on every request, from the same grant.
   */
  const { canWrite } = useAuth()

  const [params, setParams] = useSearchParams()
  const health = (params.get("health") as BudgetHealth | null) ?? undefined
  const openBudgetId = params.get("budget") ? Number(params.get("budget")) : null

  const budgets = useGetBudgetsQuery(health ? { health } : undefined)
  const reference = useGetReferenceDataQuery("buyers,styles,seasons")
  const [allocate, allocating] = useCreateBudgetMutation()
  const [revise, revising] = useReviseBudgetMutation()

  const [allocateOpen, setAllocateOpen] = useState(false)
  const [revisingId, setRevisingId] = useState<number | null>(null)

  const allocateForm = useForm<AllocateForm>({ defaultValues: emptyAllocate })
  const reviseForm = useForm<ReviseForm>({ defaultValues: { allocated_amount: "", reason: "" } })

  const detail = useGetBudgetQuery(openBudgetId as number, { skip: openBudgetId === null })

  const buyers = useMemo(() => reference.data?.buyers ?? [], [reference.data])
  const styles = useMemo(() => reference.data?.styles ?? [], [reference.data])

  const allocateFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "buyer_id",
        label: "Buyer",
        type: "select",
        required: true,
        section: "What the ceiling covers",
        options: buyers.map((buyer) => ({
          label: buyer.name ?? buyer.label ?? String(buyer.id),
          value: String(buyer.id),
        })),
      },
      {
        name: "style_id",
        label: "Style",
        type: "select",
        required: true,
        section: "What the ceiling covers",
        hint: "Budgets are held per style, so two styles for one buyer never share a limit.",
        options: styles.map((style) => ({
          label: [style.code, style.name].filter(Boolean).join(" · "),
          value: String(style.id),
        })),
      },
      {
        name: "budget_type",
        label: "Stage",
        type: "select",
        required: true,
        section: "What the ceiling covers",
        hint: "Sample money and bulk money are tracked apart — the same style holds one of each.",
        options: [
          { label: "Bulk production", value: "BULK" },
          { label: "Sampling", value: "SAMPLE" },
        ],
      },
      {
        name: "allocated_amount",
        label: "Ceiling (USD)",
        type: "number",
        required: true,
        section: "The limit",
        hint: "Every budget is accounted for in USD, whatever the supplier invoices in.",
      },
      { name: "valid_from", label: "Valid from", type: "date", section: "The limit" },
      { name: "valid_to", label: "Valid to", type: "date", section: "The limit" },
      { name: "remarks", label: "Note", type: "textarea", section: "The limit" },
    ],
    [buyers, styles]
  )

  const reviseFields: ModalFormField[] = [
    { name: "allocated_amount", label: "New ceiling (USD)", type: "number", required: true },
    {
      name: "reason",
      label: "Why it is moving",
      type: "textarea",
      required: true,
      hint: "Kept with the budget for good. Somebody costing this style next season will have only this to go on.",
    },
  ]

  const columns: DataTableColumn<BudgetRow>[] = [
    {
      key: "budget_no",
      header: "Budget",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ budget: String(row.id) })}
          className="font-medium hover:underline"
        >
          {row.budget_no ?? `#${row.id}`}
        </button>
      ),
    },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? "—" },
    {
      key: "style_no",
      header: "Style",
      render: (row) => (
        <span className="whitespace-nowrap">
          {row.style_no ?? "—"}
          <span className="ml-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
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
      key: "committed",
      header: "Committed",
      className: "text-right",
      value: (row) => row.committed,
      render: (row) => <span className="tabular-nums">{usd(row.committed)}</span>,
    },
    {
      key: "spent",
      header: "Spent",
      className: "text-right",
      value: (row) => row.spent,
      render: (row) => <span className="tabular-nums">{usd(row.spent)}</span>,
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
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setRevisingId(row.id)
            reviseForm.reset({ allocated_amount: String(row.allocated), reason: "" })
          }}
        >
          Revise
        </Button>
      ),
    },
  ]

  if (budgets.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Budgets" />
        <LoadingState />
      </div>
    )
  }

  const rows = budgets.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budgets"
        actions={
          <>
            {health ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  params.delete("health")
                  setParams(params)
                }}
              >
                Clear {health}
              </Button>
            ) : null}
            {canWrite("budget") ? (
              <Button
                type="button"
                onClick={() => {
                  allocateForm.reset(emptyAllocate)
                  setAllocateOpen(true)
                }}
              >
                <Plus />
                Allocate a ceiling
              </Button>
            ) : null}
          </>
        }
      />

      {budgets.error ? (
        <EmptyState
          title="The budgets could not be read"
          description={messageOf(budgets.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No ceiling has been set"
          description="Until a style has one, a supplier invoice against it is approved without anything to check it against. Allocate the first."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by budget, buyer or style"
          emptyMessage="No budget matches that."
        />
      )}

      {openBudgetId !== null ? (
        <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              <History className="size-4" />
              {detail.data?.budget_no ?? "Budget"} — how the ceiling moved
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                params.delete("budget")
                setParams(params)
              }}
            >
              Close
            </Button>
          </div>

          {detail.isLoading ? (
            <p className="text-sm text-muted-foreground">Reading…</p>
          ) : (detail.data?.revisions.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">
              The ceiling has not moved since it was set at {usd(detail.data?.allocated)}.
            </p>
          ) : (
            <ol className="space-y-3">
              {detail.data?.revisions.map((revision) => (
                <li
                  key={revision.id}
                  className="rounded-2xl border border-border/60 p-4 text-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium tabular-nums">
                      {usd(revision.previous_amount)} → {usd(revision.new_amount)}
                      <span
                        className={cn(
                          "ml-2 text-xs font-semibold",
                          revision.delta >= 0 ? "text-emerald-600" : "text-rose-600"
                        )}
                      >
                        {revision.delta >= 0 ? "+" : ""}
                        {usd(revision.delta)}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {revision.revised_by ?? "—"} · {shortDate(revision.revised_at)}
                    </p>
                  </div>
                  <p className="mt-2 leading-6 text-muted-foreground">{revision.reason}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}

      <RecordFormModal
        open={allocateOpen}
        title="Allocate a ceiling"
        description="One ceiling per buyer, style and stage. A second for the same three is a revision of the first, not a new budget."
        fields={allocateFields}
        register={allocateForm.register}
        busy={allocating.isLoading}
        submitLabel="Allocate"
        onClose={() => setAllocateOpen(false)}
        onReset={() => allocateForm.reset(emptyAllocate)}
        onSubmit={allocateForm.handleSubmit(async (values) => {
          const result = await allocate({
            buyer_id: Number(values.buyer_id),
            style_id: Number(values.style_id),
            budget_type: values.budget_type === "SAMPLE" ? "SAMPLE" : "BULK",
            allocated_amount: Number(values.allocated_amount),
            ...(values.valid_from ? { valid_from: values.valid_from } : {}),
            ...(values.valid_to ? { valid_to: values.valid_to } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The ceiling could not be allocated."))
            return
          }

          toast.success("Ceiling allocated.")
          setAllocateOpen(false)
          allocateForm.reset(emptyAllocate)
        })}
      />

      <RecordFormModal
        open={revisingId !== null}
        title="Move the ceiling"
        description="The reason is kept with the budget for good, and is what the change will be read by afterwards."
        fields={reviseFields}
        register={reviseForm.register}
        busy={revising.isLoading}
        submitLabel="Revise"
        maxWidthClassName="max-w-xl"
        onClose={() => setRevisingId(null)}
        onReset={() => reviseForm.reset({ allocated_amount: "", reason: "" })}
        onSubmit={reviseForm.handleSubmit(async (values) => {
          if (revisingId === null) return

          const result = await revise({
            id: revisingId,
            allocated_amount: Number(values.allocated_amount),
            reason: values.reason,
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The ceiling was not moved."))
            return
          }

          toast.success("Ceiling revised.")
          setRevisingId(null)
        })}
      />
    </div>
  )
}
