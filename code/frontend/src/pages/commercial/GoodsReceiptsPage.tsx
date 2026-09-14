import { PackageCheck, Plus, Truck } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetGoodsReceiptQuery,
  useGetGoodsReceiptsQuery,
  useGetReferenceDataQuery,
  useGetSupplierPiQuery,
  useGetSupplierPisQuery,
  useReceiveGoodsMutation,
  type GoodsReceiptRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * Goods arriving against an invoice.
 *
 * Several deliveries against one invoice is normal (Q22), so each is its own
 * document and the invoice's pending quantity follows them. Booking one is the
 * point where the paperwork becomes stock — but only the accepted quantity
 * goes. Rejected material is in the building and it is not stock, and counting
 * it as stock is how a store is short at the moment it matters.
 *
 * The form opens from an invoice and reads its lines, so the pending quantity
 * on each is on screen while somebody types what actually turned up.
 */

type ReceiptHeaderForm = {
  pi_id: string
  location_id: string
  challan_no: string
  invoice_no: string
  bl_awb_no: string
  receive_date: string
}

type DeliveryLine = {
  pi_line_id: number
  material: string
  uom: string | null
  pending: number
  lot_no: string
  received: string
  accepted: string
  rejected: string
}

export function GoodsReceiptsPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("receipt") ? Number(params.get("receipt")) : null

  const receipts = useGetGoodsReceiptsQuery(undefined)
  const detail = useGetGoodsReceiptQuery(selectedId as number, { skip: selectedId === null })
  const invoices = useGetSupplierPisQuery(undefined)
  const reference = useGetReferenceDataQuery("stock_locations")

  const [receive, receiving] = useReceiveGoodsMutation()

  const [formOpen, setFormOpen] = useState(false)
  const header = useForm<ReceiptHeaderForm>({
    defaultValues: {
      pi_id: "",
      location_id: "",
      challan_no: "",
      invoice_no: "",
      bl_awb_no: "",
      receive_date: new Date().toISOString().slice(0, 10),
    },
  })

  // useWatch rather than header.watch(): the latter returns a fresh function
  // each render, which stops this component being memoized at all.
  const chosenPiId = useWatch({ control: header.control, name: "pi_id" })
  const chosenInvoice = useGetSupplierPiQuery(Number(chosenPiId), { skip: !chosenPiId })

  const [lines, setLines] = useState<DeliveryLine[]>([])
  const [isFinal, setIsFinal] = useState(false)

  const locations = useMemo(() => reference.data?.stock_locations ?? [], [reference.data])

  // Only invoices that have been paid for or approved can receive goods, and
  // only those with something still pending are worth offering.
  const receivable = useMemo(
    () =>
      (invoices.data ?? []).filter((invoice) =>
        ["Approved", "Payment In Progress", "Paid", "Received"].includes(invoice.status)
      ),
    [invoices.data]
  )

  const columns: DataTableColumn<GoodsReceiptRow>[] = [
    {
      key: "receipt_no",
      header: "Receipt",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ receipt: String(row.id) })}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.receipt_no}
        </button>
      ),
    },
    {
      key: "pi_no",
      header: "Invoice",
      render: (row) => (
        <span className="whitespace-nowrap">
          {row.pi_no ?? dash}
          <span className="ml-1.5 text-[11px] text-muted-foreground">
            delivery {row.delivery_no}
          </span>
        </span>
      ),
    },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    { key: "challan_no", header: "Challan", render: (row) => row.challan_no ?? dash },
    { key: "location", header: "Into", render: (row) => row.location ?? dash },
    {
      key: "receive_date",
      header: "Received",
      value: (row) => row.receive_date ?? "",
      render: (row) => shortDate(row.receive_date),
    },
    { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
    {
      key: "is_final_delivery",
      header: "",
      sortable: false,
      render: (row) =>
        row.is_final_delivery ? (
          <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            closes the invoice
          </span>
        ) : null,
    },
  ]

  const startReceipt = () => {
    header.reset({
      pi_id: "",
      location_id: "",
      challan_no: "",
      invoice_no: "",
      bl_awb_no: "",
      receive_date: new Date().toISOString().slice(0, 10),
    })
    setLines([])
    setIsFinal(false)
    setFormOpen(true)
  }

  // The chosen invoice's lines, with what is still pending on each. Derived
  // from the query rather than copied into state on a change, so it cannot
  // lag behind what the invoice actually says.
  const invoiceLines: DeliveryLine[] = useMemo(() => {
    if (!chosenInvoice.data) return []

    return chosenInvoice.data.lines.map((line) => {
      const existing = lines.find((row) => row.pi_line_id === line.id)

      return {
        pi_line_id: line.id,
        material: line.material ?? line.description ?? "—",
        uom: line.uom,
        pending: line.pending_qty,
        lot_no: existing?.lot_no ?? "",
        received: existing?.received ?? "",
        accepted: existing?.accepted ?? "",
        rejected: existing?.rejected ?? "",
      }
    })
  }, [chosenInvoice.data, lines])

  const edit = (piLineId: number, change: Partial<DeliveryLine>) =>
    setLines((current) => {
      const base = invoiceLines.find((row) => row.pi_line_id === piLineId)

      if (!base) return current

      const existing = current.find((row) => row.pi_line_id === piLineId)

      return existing
        ? current.map((row) => (row.pi_line_id === piLineId ? { ...row, ...change } : row))
        : [...current, { ...base, ...change }]
    })

  const submit = async () => {
    const payload = invoiceLines
      .map((line) => {
        const typed = lines.find((row) => row.pi_line_id === line.pi_line_id)

        if (!typed || !typed.received) return null

        const received = Number(typed.received)
        const rejected = Number(typed.rejected) || 0

        return {
          pi_line_id: line.pi_line_id,
          ...(typed.lot_no ? { lot_no: typed.lot_no } : {}),
          received_qty: received,
          // Left blank, everything that arrived is accepted — which is the
          // ordinary case, and typing the same number twice is how mistakes
          // get made.
          accepted_qty: typed.accepted ? Number(typed.accepted) : received - rejected,
          rejected_qty: rejected,
        }
      })
      .filter((line): line is NonNullable<typeof line> => line !== null)

    if (payload.length === 0) {
      toast.error("Say what arrived against at least one line.")
      return
    }

    const values = header.getValues()

    const result = await receive({
      pi_id: Number(values.pi_id),
      location_id: Number(values.location_id),
      ...(values.challan_no ? { challan_no: values.challan_no } : {}),
      ...(values.invoice_no ? { invoice_no: values.invoice_no } : {}),
      ...(values.bl_awb_no ? { bl_awb_no: values.bl_awb_no } : {}),
      ...(values.receive_date ? { receive_date: values.receive_date } : {}),
      is_final_delivery: isFinal,
      lines: payload,
    })

    if ("error" in result && result.error) {
      toast.error(messageOf(result.error, "The delivery was not booked."))
      return
    }

    toast.success("Booked. The accepted quantity is in the store.")
    setFormOpen(false)

    if ("data" in result && result.data) {
      setParams({ receipt: String(result.data.id) })
    }
  }

  if (receipts.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Goods Receipts" />
        <LoadingState />
      </div>
    )
  }

  const rows = receipts.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Goods Receipts"
        actions={
          <Button type="button" onClick={startReceipt}>
            <Plus />
            Book a delivery
          </Button>
        }
      />

      {receipts.error ? (
        <EmptyState
          title="The receipts could not be read"
          description={messageOf(receipts.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been received"
          description="A delivery against an approved invoice is booked here. Only the accepted quantity reaches the store."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by receipt, invoice or challan"
          emptyMessage="No receipt matches that."
        />
      )}

      {selectedId !== null && detail.data ? (
        <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              <Truck className="size-4" />
              {detail.data.receipt_no} · {detail.data.pi_no ?? dash}
              <StatusBadge value={detail.data.status} />
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                params.delete("receipt")
                setParams(params)
              }}
            >
              Close
            </Button>
          </div>

          <p className="text-sm text-muted-foreground">
            {detail.data.supplier ?? dash} · challan {detail.data.challan_no ?? dash} · into{" "}
            {detail.data.location ?? dash} on {shortDate(detail.data.receive_date)}
          </p>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="pb-2">Material</th>
                  <th className="pb-2">Lot</th>
                  <th className="pb-2 text-right">Arrived</th>
                  <th className="pb-2 text-right">Accepted</th>
                  <th className="pb-2 text-right">Rejected</th>
                  <th className="pb-2">In the ledger</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {detail.data.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="py-2">{line.material ?? dash}</td>
                    <td className="py-2">{line.lot_no ?? dash}</td>
                    <td className="py-2 text-right tabular-nums">
                      {qty(line.received_qty, line.uom)}
                    </td>
                    <td className="py-2 text-right tabular-nums text-emerald-600">
                      {qty(line.accepted_qty)}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {line.rejected_qty > 0 ? (
                        <span className="text-rose-600">{qty(line.rejected_qty)}</span>
                      ) : (
                        dash
                      )}
                    </td>
                    <td className="py-2">
                      {line.stock_item_id ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600">
                          <PackageCheck className="size-3.5" />
                          lot #{line.stock_item_id}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">nothing accepted</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {formOpen ? (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/45 p-4">
          <div className="w-full max-w-4xl space-y-5 rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl">
            <div>
              <h3 className="text-lg font-semibold">Book a delivery</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Several deliveries against one invoice is normal. Only the accepted quantity
                reaches the store.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Invoice">
                <select
                  {...header.register("pi_id")}
                  className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus-visible:border-ring"
                >
                  <option value="">Choose…</option>
                  {receivable.map((invoice) => (
                    <option key={invoice.id} value={invoice.id}>
                      {invoice.pi_no} · {invoice.supplier}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Into which store">
                <select
                  {...header.register("location_id")}
                  className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus-visible:border-ring"
                >
                  <option value="">Choose…</option>
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Challan number">
                <Input {...header.register("challan_no")} />
              </Field>
              <Field label="Supplier invoice number">
                <Input {...header.register("invoice_no")} />
              </Field>
              <Field label="BL / AWB">
                <Input {...header.register("bl_awb_no")} />
              </Field>
              <Field label="Received on">
                <Input type="date" {...header.register("receive_date")} />
              </Field>
            </div>

            {invoiceLines.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
                Choose an invoice and its lines appear here, with what is still pending on each.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="pb-2">Material</th>
                      <th className="pb-2 text-right">Pending</th>
                      <th className="pb-2">Lot</th>
                      <th className="pb-2 text-right">Arrived</th>
                      <th className="pb-2 text-right">Rejected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {invoiceLines.map((line) => (
                      <tr key={line.pi_line_id}>
                        <td className="py-2">{line.material}</td>
                        <td className="py-2 text-right tabular-nums text-muted-foreground">
                          {qty(line.pending, line.uom)}
                        </td>
                        <td className="py-2">
                          <input
                            value={line.lot_no}
                            onChange={(event) =>
                              edit(line.pi_line_id, { lot_no: event.target.value })
                            }
                            placeholder="—"
                            className="h-9 w-28 rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus-visible:border-ring"
                          />
                        </td>
                        <td className="py-2 text-right">
                          <input
                            type="number"
                            step="any"
                            value={line.received}
                            onChange={(event) =>
                              edit(line.pi_line_id, { received: event.target.value })
                            }
                            className="h-9 w-28 rounded-xl border border-border/70 bg-background px-3 text-right text-sm tabular-nums outline-none focus-visible:border-ring"
                          />
                        </td>
                        <td className="py-2 text-right">
                          <input
                            type="number"
                            step="any"
                            value={line.rejected}
                            onChange={(event) =>
                              edit(line.pi_line_id, { rejected: event.target.value })
                            }
                            className="h-9 w-28 rounded-xl border border-border/70 bg-background px-3 text-right text-sm tabular-nums outline-none focus-visible:border-ring"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isFinal}
                onChange={(event) => setIsFinal(event.target.checked)}
                className="size-4 rounded border-border/70"
              />
              This is the last delivery against the invoice
            </label>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="button" disabled={receiving.isLoading} onClick={submit}>
                Book it
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="space-y-1">
      <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus-visible:border-ring"
    />
  )
}
