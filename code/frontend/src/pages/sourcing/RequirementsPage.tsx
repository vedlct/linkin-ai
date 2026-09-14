import { Boxes, Calculator, PackageCheck } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useAllocateRequirementStockMutation,
  useCalculateRequirementsMutation,
  useGetMerchandiseOrdersQuery,
  useGetRequirementQuery,
  useGetRequirementStockQuery,
  useGetRequirementsQuery,
  useMarkRequirementStockCheckedMutation,
  type RequirementDetail,
  type RequirementRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate } from "../budget/budget-format"
import { flagTone, qty } from "./sourcing-format"

/**
 * What an order needs, and what the store already has.
 *
 * The client's answer to Q17 is the whole shape of this screen: stock is looked
 * at before anything is bought, and only the shortfall goes to a supplier. So a
 * requirement is never shown as one number — it is shown as four, in the order
 * they are settled: what the style consumes, what stock covers, what has been
 * ordered, and what is still uncovered. The last is the only one a Performa
 * Invoice is raised for.
 *
 * None of the four is worked out here. The required figure comes from the
 * consumption sheet through the database, the covered figure from the
 * allocations, the ordered figure from the invoice lines, and the remaining two
 * are generated columns. A screen that recalculated any of them would
 * eventually disagree with the ledger, and the screen is what people believe.
 */

type CalculateForm = {
  po_id: string
  required_by_date: string
}

export function RequirementsPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("requirement") ? Number(params.get("requirement")) : null

  const requirements = useGetRequirementsQuery(undefined)
  const orders = useGetMerchandiseOrdersQuery(undefined)
  const detail = useGetRequirementQuery(selectedId as number, { skip: selectedId === null })

  const [calculate, calculating] = useCalculateRequirementsMutation()
  const [markChecked, marking] = useMarkRequirementStockCheckedMutation()

  const [calculateOpen, setCalculateOpen] = useState(false)
  const form = useForm<CalculateForm>({ defaultValues: { po_id: "", required_by_date: "" } })

  const orderOptions = useMemo(
    () =>
      (orders.data ?? []).map((order) => ({
        label: [order.poNumber, order.buyer, order.style].filter(Boolean).join(" · "),
        value: order.id,
      })),
    [orders.data]
  )

  const fields: ModalFormField[] = [
    {
      name: "po_id",
      label: "Order",
      type: "select",
      required: true,
      options: orderOptions,
      hint: "Worked out from the order's confirmed quantity and the style's current consumption sheet.",
    },
    {
      name: "required_by_date",
      label: "Needed by",
      type: "date",
      hint: "When the material has to be in the store. A requirement with no date cannot be chased.",
    },
  ]

  const columns: DataTableColumn<RequirementRow>[] = [
    {
      key: "material",
      header: "Material",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ requirement: String(row.id) })}
          className={cn(
            "text-left font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.material ?? row.material_code ?? dash}
          {row.colour ? (
            <span className="ml-1.5 text-xs text-muted-foreground">{row.colour}</span>
          ) : null}
        </button>
      ),
    },
    {
      key: "po_number",
      header: "For",
      render: (row) => (
        <span className="whitespace-nowrap">
          {row.po_number ?? (row.sample_round ? `Sample round ${row.sample_round}` : dash)}
          <span className="ml-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
            {row.stage}
          </span>
        </span>
      ),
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
      render: (row) => (
        <span
          className={cn(
            "tabular-nums",
            row.stock_covered_qty > 0 ? "text-emerald-600" : "text-muted-foreground"
          )}
        >
          {qty(row.stock_covered_qty)}
        </span>
      ),
    },
    {
      key: "ordered_qty",
      header: "Ordered",
      className: "text-right",
      value: (row) => row.ordered_qty,
      render: (row) => <span className="tabular-nums">{qty(row.ordered_qty)}</span>,
    },
    {
      key: "uncovered_qty",
      header: "Still to buy",
      className: "text-right",
      value: (row) => row.uncovered_qty,
      render: (row) => (
        <span
          className={cn(
            "tabular-nums",
            row.uncovered_qty > 0 ? "font-semibold" : "text-muted-foreground"
          )}
        >
          {qty(row.uncovered_qty)}
        </span>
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
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusBadge value={row.status} />,
    },
  ]

  if (requirements.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Requirements" />
        <LoadingState />
      </div>
    )
  }

  const rows = requirements.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Requirements"
        actions={
          <Button
            type="button"
            onClick={() => {
              form.reset({ po_id: "", required_by_date: "" })
              setCalculateOpen(true)
            }}
          >
            <Calculator />
            Work out a requirement
          </Button>
        }
      />

      {requirements.error ? (
        <EmptyState
          title="The requirements could not be read"
          description={messageOf(requirements.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been worked out yet"
          description="Pick a confirmed order and the system multiplies its quantity by the style's consumption sheet — one line per material, each with its own stock position."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by material, style or order"
          emptyMessage="No requirement matches that."
        />
      )}

      {selectedId !== null && detail.data ? (
        <RequirementPanel
          requirement={detail.data}
          busy={marking.isLoading}
          onClose={() => {
            params.delete("requirement")
            setParams(params)
          }}
          onMarkChecked={async () => {
            const result = await markChecked(selectedId)

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "That could not be recorded."))
              return
            }

            toast.success("Recorded — the store has nothing to offer against this.")
          }}
        />
      ) : null}

      <RecordFormModal
        open={calculateOpen}
        title="Work out a requirement"
        description="One line per material on the style's current consumption sheet. It can only be done once per order — a second run would double every figure behind it."
        fields={fields}
        register={form.register}
        busy={calculating.isLoading}
        submitLabel="Work it out"
        maxWidthClassName="max-w-xl"
        onClose={() => setCalculateOpen(false)}
        onReset={() => form.reset({ po_id: "", required_by_date: "" })}
        onSubmit={form.handleSubmit(async (values) => {
          const result = await calculate({
            sourcing_stage: "BULK",
            po_id: Number(values.po_id),
            ...(values.required_by_date ? { required_by_date: values.required_by_date } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The requirement could not be worked out."))
            return
          }

          const raised = "data" in result ? (result.data?.length ?? 0) : 0

          toast.success(
            raised === 1 ? "One material to source." : `${raised} materials to source.`
          )

          setCalculateOpen(false)
        })}
      />
    </div>
  )
}

/**
 * One requirement, opened: the calculation read back, the stock that can cover
 * it, and what has been bought against it.
 */
function RequirementPanel({
  requirement,
  busy,
  onClose,
  onMarkChecked,
}: {
  requirement: RequirementDetail
  busy: boolean
  onClose: () => void
  onMarkChecked: () => void
}) {
  const outstanding = requirement.required_qty - requirement.stock_covered_qty

  return (
    <section className="space-y-5 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <Boxes className="size-4" />
          {requirement.material ?? dash}
          <StatusBadge value={requirement.status} />
        </h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>

      {/* The calculation, read back rather than taken on trust. */}
      <p className="rounded-2xl bg-secondary/60 px-4 py-3 text-sm">
        <span className="tabular-nums">{qty(requirement.order_qty)}</span> garments ×{" "}
        <span className="tabular-nums">{requirement.gross_per_unit}</span> per garment
        {requirement.consumption_version
          ? ` (consumption version ${requirement.consumption_version}, wastage included)`
          : ""}{" "}
        = <span className="font-semibold tabular-nums">{qty(requirement.required_qty, requirement.uom)}</span>
      </p>

      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Covered from stock" value={qty(requirement.stock_covered_qty, requirement.uom)} />
        <Fact label="Shortfall to buy" value={qty(requirement.shortfall_qty, requirement.uom)} />
        <Fact label="Ordered so far" value={qty(requirement.ordered_qty, requirement.uom)} />
        <Fact
          label="Still uncovered"
          value={qty(requirement.uncovered_qty, requirement.uom)}
          tone={requirement.uncovered_qty > 0 ? "text-rose-600" : "text-emerald-600"}
        />
      </dl>

      {outstanding > 0.001 ? (
        <StockCoverage requirement={requirement} outstanding={outstanding} onNothingAvailable={onMarkChecked} busy={busy} />
      ) : (
        <p className="flex items-center gap-2 rounded-2xl bg-emerald-100 px-4 py-3 text-sm text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
          <PackageCheck className="size-4 shrink-0" />
          Stock covers this requirement in full. Nothing needs buying.
        </p>
      )}

      {requirement.allocations.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Where the covered figure came from
          </h3>
          {requirement.allocations.map((allocation) => (
            <p key={allocation.id} className="text-sm text-muted-foreground">
              {qty(allocation.quantity, requirement.uom)} from lot {allocation.lot_no ?? dash} at{" "}
              {allocation.location ?? dash} — held by {allocation.allocated_by ?? dash} on{" "}
              {shortDate(allocation.allocated_at)}
            </p>
          ))}
        </div>
      ) : null}

      {requirement.invoice_lines.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Bought against it
          </h3>
          {requirement.invoice_lines.map((line) => (
            <p key={`${line.pi_id}-${line.quantity}`} className="text-sm text-muted-foreground">
              {qty(line.quantity, requirement.uom)} on {line.pi_no ?? dash} from{" "}
              {line.supplier ?? dash} at {money(line.unit_price, line.currency)} —{" "}
              {line.status ?? dash}
              {line.received_qty > 0 ? `, ${qty(line.received_qty)} received` : ""}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  )
}

/**
 * The lots that could cover what is left.
 *
 * Oldest first, because yarn does not improve with keeping. Claiming a lot
 * holds it against every other order, so the quantities offered are what is
 * available rather than what is on hand — the difference is what somebody else
 * has already claimed.
 */
function StockCoverage({
  requirement,
  outstanding,
  onNothingAvailable,
  busy,
}: {
  requirement: RequirementDetail
  outstanding: number
  onNothingAvailable: () => void
  busy: boolean
}) {
  const stock = useGetRequirementStockQuery(requirement.id)
  const [allocate, allocating] = useAllocateRequirementStockMutation()
  const [claims, setClaims] = useState<Record<number, string>>({})

  const lots = stock.data?.lots ?? []

  const claimed = Object.values(claims).reduce(
    (total, value) => total + (Number(value) || 0),
    0
  )

  const submit = async () => {
    const allocations = Object.entries(claims)
      .map(([stockItemId, value]) => ({
        stock_item_id: Number(stockItemId),
        quantity: Number(value) || 0,
      }))
      .filter((row) => row.quantity > 0)

    if (allocations.length === 0) {
      toast.error("Say how much of which lot is being held.")
      return
    }

    const result = await allocate({ id: requirement.id, allocations })

    if ("error" in result && result.error) {
      toast.error(messageOf(result.error, "The stock was not claimed."))
      return
    }

    toast.success("Held. Only the rest goes to a supplier.")
    setClaims({})
  }

  if (stock.isLoading) {
    return <p className="text-sm text-muted-foreground">Looking in the store…</p>
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          In the store
        </h3>
        <p className="text-xs text-muted-foreground">
          {qty(outstanding, requirement.uom)} still to cover
        </p>
      </div>

      {lots.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-border/70 px-4 py-3">
          <p className="text-sm text-muted-foreground">
            No lot of this material has anything available. All of it has to be bought.
          </p>
          {requirement.status === "Draft" ? (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onNothingAvailable}>
              Record that the store was checked
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="pb-2">Lot</th>
                  <th className="pb-2">Where</th>
                  <th className="pb-2">Received</th>
                  <th className="pb-2 text-right">On hand</th>
                  <th className="pb-2 text-right">Available</th>
                  <th className="pb-2 text-right">Hold</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {lots.map((lot) => (
                  <tr key={lot.stock_item_id}>
                    <td className="py-2 font-medium">{lot.lot_no}</td>
                    <td className="py-2">{lot.location ?? dash}</td>
                    <td className="py-2">{shortDate(lot.first_received_at)}</td>
                    <td className="py-2 text-right tabular-nums">{qty(lot.qty_on_hand)}</td>
                    <td className="py-2 text-right tabular-nums">{qty(lot.qty_available)}</td>
                    <td className="py-2 text-right">
                      <input
                        type="number"
                        step="any"
                        min={0}
                        max={Math.min(lot.qty_available, outstanding)}
                        value={claims[lot.stock_item_id] ?? ""}
                        onChange={(event) =>
                          setClaims((current) => ({
                            ...current,
                            [lot.stock_item_id]: event.target.value,
                          }))
                        }
                        className="h-9 w-28 rounded-xl border border-border/70 bg-background px-3 text-right text-sm tabular-nums outline-none focus-visible:border-ring"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            {claimed > outstanding + 0.001 ? (
              <p className="text-sm text-rose-600">
                {qty(claimed)} is more than the {qty(outstanding)} still needed.
              </p>
            ) : null}
            <Button
              type="button"
              disabled={allocating.isLoading || claimed <= 0 || claimed > outstanding + 0.001}
              onClick={submit}
            >
              Hold {claimed > 0 ? qty(claimed, requirement.uom) : "stock"}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

function Fact({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={cn("text-sm font-medium tabular-nums", tone)}>{value}</dd>
    </div>
  )
}
