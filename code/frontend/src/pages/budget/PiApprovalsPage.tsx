import { AlertTriangle, Check, Gavel, X } from "lucide-react"
import { useState } from "react"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useDecidePiMutation,
  useGetPiApprovalQuery,
  useGetPiApprovalQueueQuery,
  type PiQueueRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { budgetCheckTone, dash, messageOf, money, shortDate, usd } from "./budget-format"

/**
 * The gate.
 *
 * Two halves on purpose: the queue says what is waiting, and the panel beside
 * it says everything the decision turns on for one invoice — the lines, what it
 * comes to in USD at today's rate, what the ceiling has left, and what it would
 * have left afterwards.
 *
 * The arithmetic is the server's, and it is the same arithmetic the database
 * will do at the moment of the decision. The screen never works out whether an
 * invoice fits: a figure calculated here could differ from the one the
 * procedure checks against, and the one on screen is the one somebody would
 * believe.
 *
 * Approving is one click. Refusing asks for a reason first, because the
 * database will not record a rejection without one and because the merchandiser
 * has nothing to negotiate on without it.
 */

export function PiApprovalsPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("pi") ? Number(params.get("pi")) : null

  const queue = useGetPiApprovalQueueQuery(undefined)
  const invoice = useGetPiApprovalQuery(selectedId as number, { skip: selectedId === null })
  const [decide, deciding] = useDecidePiMutation()

  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState("")

  const select = (id: number | null) => {
    if (id === null) {
      params.delete("pi")
      setParams(params)
    } else {
      setParams({ pi: String(id) })
    }

    setRejecting(false)
    setReason("")
  }

  const columns: DataTableColumn<PiQueueRow>[] = [
    {
      key: "pi_no",
      header: "Invoice",
      render: (row) => (
        <button
          type="button"
          onClick={() => select(row.id)}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.pi_no}
        </button>
      ),
    },
    {
      key: "supplier",
      header: "Supplier",
      render: (row) => (
        <span>
          {row.supplier ?? dash}
          <span className="ml-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
            {row.supplier_origin}
          </span>
        </span>
      ),
    },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
    {
      key: "style_no",
      header: "Style",
      render: (row) => (
        <span className="whitespace-nowrap">
          {row.style_no ?? dash}
          <span className="ml-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
            {row.stage}
          </span>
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
      key: "amount_usd_today",
      header: "USD today",
      className: "text-right",
      value: (row) => row.amount_usd_today ?? 0,
      render: (row) => <span className="tabular-nums">{usd(row.amount_usd_today)}</span>,
    },
    {
      key: "budget_remaining",
      header: "Ceiling left",
      className: "text-right",
      value: (row) => row.budget_remaining ?? 0,
      render: (row) => <span className="tabular-nums">{usd(row.budget_remaining)}</span>,
    },
    {
      key: "budget_check",
      header: "Check",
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
          dash
        ) : (
          <span
            className={cn("tabular-nums", row.days_waiting >= 7 && "font-semibold text-rose-600")}
          >
            {row.days_waiting}d
          </span>
        ),
    },
  ]

  const submit = async (decision: "Approved" | "Rejected") => {
    if (selectedId === null) return

    if (decision === "Rejected" && reason.trim() === "") {
      toast.error("Say why the price is being refused.")
      return
    }

    const result = await decide({
      id: selectedId,
      decision,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    })

    if ("error" in result && result.error) {
      toast.error(
        messageOf(
          result.error,
          decision === "Approved" ? "The invoice was not approved." : "The refusal was not recorded."
        )
      )
      return
    }

    toast.success(
      decision === "Approved"
        ? "Approved. The amount is now committed against the ceiling."
        : "Refused. The merchandiser can raise a replacement."
    )

    select(null)
  }

  if (queue.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="PI Approvals" />
        <LoadingState />
      </div>
    )
  }

  const rows = queue.data ?? []
  const detail = invoice.data

  return (
    <div className="space-y-6">
      <PageHeader title="PI Approvals" />

      {queue.error ? (
        <EmptyState
          title="The queue could not be read"
          description={messageOf(queue.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing is waiting"
          description="A supplier invoice appears here the moment a merchandiser sends it for a decision. Until one is approved, no money can be committed against a ceiling."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by PO, invoice, supplier or reference"
          emptyMessage="No invoice matches that."
        />
      )}

      {selectedId !== null ? (
        <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              <Gavel className="size-4" />
              {detail?.pi_no ?? "Invoice"}
              {detail?.supplier_ref ? (
                <span className="normal-case text-muted-foreground/70">
                  supplier ref {detail.supplier_ref}
                </span>
              ) : null}
            </h2>
            <Button type="button" variant="ghost" size="sm" onClick={() => select(null)}>
              Close
            </Button>
          </div>

          {invoice.isLoading || !detail ? (
            <p className="text-sm text-muted-foreground">Reading…</p>
          ) : (
            <>
              <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Fact label="Supplier" value={`${detail.supplier ?? dash} · ${detail.supplier_origin}`} />
                <Fact label="Buyer / style" value={`${detail.buyer ?? dash} · ${detail.style_no ?? dash}`} />
                <Fact label="Invoice date" value={shortDate(detail.pi_date)} />
                <Fact label="Expected delivery" value={shortDate(detail.expected_delivery)} />
                <Fact label="Invoiced" value={money(detail.amount, detail.currency)} />
                <Fact
                  label="At today's rate"
                  value={
                    detail.rate_today === null
                      ? "no rate on file"
                      : `${usd(detail.amount_usd_today)} @ ${detail.rate_today}`
                  }
                />
                <Fact label="Ceiling left" value={usd(detail.budget_remaining)} />
                <Fact
                  label="Left after this"
                  value={usd(detail.budget_remaining_after)}
                  tone={
                    detail.budget_check === "Over budget"
                      ? "text-rose-600"
                      : detail.budget_check === "Within budget"
                        ? "text-emerald-600"
                        : undefined
                  }
                />
              </dl>

              {detail.budget_check !== "Within budget" ? (
                <p
                  className={cn(
                    "flex items-start gap-2 rounded-2xl px-4 py-3 text-sm",
                    budgetCheckTone[detail.budget_check] ?? budgetCheckTone["No budget set"]
                  )}
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {detail.budget_check === "Over budget"
                      ? "This invoice is above what the ceiling has left. The database will refuse the approval; raise the ceiling first, with a reason, or send the price back."
                      : detail.budget_check === "No exchange rate"
                        ? "There is no rate on file for this currency, so the invoice cannot be converted to USD. Enter the rate before deciding."
                        : "No ceiling has been set for this buyer, style and stage. An approval here is recorded as having had nothing to check against."}
                  </span>
                </p>
              ) : null}

              {detail.replaces ? (
                <p className="rounded-2xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
                  Raised to replace {detail.replaces.pi_no} at{" "}
                  {money(detail.replaces.amount, detail.replaces.currency)}, refused because:{" "}
                  {detail.replaces.rejection_reason ?? "no reason recorded"}.
                </p>
              ) : null}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="pb-2">Material</th>
                      <th className="pb-2">Colour</th>
                      <th className="pb-2 text-right">Quantity</th>
                      <th className="pb-2 text-right">Unit price</th>
                      <th className="pb-2 text-right">Line</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {detail.lines.map((line) => (
                      <tr key={line.id}>
                        <td className="py-2">{line.material ?? line.description ?? dash}</td>
                        <td className="py-2">{line.colour ?? dash}</td>
                        <td className="py-2 text-right tabular-nums">
                          {line.quantity.toLocaleString("en-US")} {line.uom ?? ""}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {money(line.unit_price, detail.currency)}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {money(line.line_amount, detail.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {detail.decisions.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Earlier decisions on this document
                  </h3>
                  {detail.decisions.map((decision) => (
                    <p key={decision.id} className="text-sm text-muted-foreground">
                      Attempt {decision.attempt_no}: {decision.decision} by{" "}
                      {decision.approved_by ?? dash} on {shortDate(decision.decision_date)} —{" "}
                      {usd(decision.amount_usd)} at {decision.fx_rate_used}
                      {decision.rejection_reason ? ` · ${decision.rejection_reason}` : ""}
                    </p>
                  ))}
                </div>
              ) : null}

              <div className="space-y-3 border-t border-border/60 pt-4">
                {rejecting ? (
                  <label className="block space-y-2">
                    <span className="text-sm font-medium">Why the price is refused</span>
                    <textarea
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      rows={3}
                      className="w-full rounded-xl border border-border/70 bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring"
                      placeholder="Above the last two rounds — negotiate and send a replacement."
                    />
                  </label>
                ) : null}

                <div className="flex flex-wrap justify-end gap-2">
                  {rejecting ? (
                    <>
                      <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
                        Back
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={deciding.isLoading}
                        onClick={() => submit("Rejected")}
                      >
                        <X />
                        Refuse the price
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={deciding.isLoading}
                        onClick={() => setRejecting(true)}
                      >
                        <X />
                        Refuse
                      </Button>
                      <Button
                        type="button"
                        disabled={deciding.isLoading}
                        onClick={() => submit("Approved")}
                      >
                        <Check />
                        Approve {usd(detail.amount_usd_today)}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      ) : null}
    </div>
  )
}

function Fact({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone?: string
}) {
  return (
    <div className="space-y-1">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={cn("text-sm font-medium tabular-nums", tone)}>{value}</dd>
    </div>
  )
}
