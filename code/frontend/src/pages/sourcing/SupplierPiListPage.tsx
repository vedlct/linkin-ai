import { FileText, Plus, Send, Trash2 } from "lucide-react"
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
  useCreateSupplierPiMutation,
  useGetReferenceDataQuery,
  useGetSupplierPiQuery,
  useGetSupplierPisQuery,
  useRaiseReplacementPiMutation,
  useReplaceSupplierPiLinesMutation,
  useSubmitSupplierPiMutation,
  type ReferenceOption,
  type SupplierPiDetail,
  type SupplierPiLinePayload,
  type SupplierPiRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate, usd } from "../budget/budget-format"

/**
 * Performa Invoices — the document, not the decision.
 *
 * A quotation is one of several prices being compared; a PI is the price a
 * supplier has committed to, and it is what goes to GM Boss. So this screen
 * does three things and stops: raise one, price its lines, send it.
 *
 * Sending it is the point of no return, and the screen says so. From that
 * moment the document is read-only — GM Boss must decide on what was sent, not
 * on what it became afterwards — and a refused one is never edited either: the
 * replacement is a new document pointing back at it, so the negotiation reads
 * as one thread rather than as a price that quietly changed.
 */

type PiForm = {
  supplier_id: string
  buyer_id: string
  style_id: string
  sourcing_stage: string
  currency_code: string
  total_amount: string
  supplier_pi_ref: string
  pi_date: string
  expected_delivery: string
  payment_terms: string
  delivery_terms: string
  remarks: string
}

const emptyPi: PiForm = {
  supplier_id: "",
  buyer_id: "",
  style_id: "",
  sourcing_stage: "BULK",
  currency_code: "USD",
  total_amount: "",
  supplier_pi_ref: "",
  pi_date: new Date().toISOString().slice(0, 10),
  expected_delivery: "",
  payment_terms: "",
  delivery_terms: "",
  remarks: "",
}

type DraftLine = {
  material_id: string
  quantity: string
  unit_price: string
  description: string
}

const emptyLine: DraftLine = { material_id: "", quantity: "", unit_price: "", description: "" }

export function SupplierPiListPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("pi") ? Number(params.get("pi")) : null

  const invoices = useGetSupplierPisQuery(undefined)
  const reference = useGetReferenceDataQuery("suppliers,buyers,styles,materials")
  const detail = useGetSupplierPiQuery(selectedId as number, { skip: selectedId === null })

  const [create, creating] = useCreateSupplierPiMutation()
  const [replaceLines, replacingLines] = useReplaceSupplierPiLinesMutation()
  const [submitPi, submitting] = useSubmitSupplierPiMutation()
  const [raiseReplacement, raising] = useRaiseReplacementPiMutation()

  const [formOpen, setFormOpen] = useState(false)
  const [replacementOf, setReplacementOf] = useState<number | null>(null)

  const form = useForm<PiForm>({ defaultValues: emptyPi })
  const replacementForm = useForm<{ total_amount: string; supplier_pi_ref: string }>({
    defaultValues: { total_amount: "", supplier_pi_ref: "" },
  })

  const suppliers = useMemo(() => reference.data?.suppliers ?? [], [reference.data])
  const buyers = useMemo(() => reference.data?.buyers ?? [], [reference.data])
  const styles = useMemo(() => reference.data?.styles ?? [], [reference.data])
  const materials = useMemo(() => reference.data?.materials ?? [], [reference.data])

  const fields: ModalFormField[] = useMemo(
    () => [
      {
        name: "supplier_id",
        label: "Supplier",
        type: "select",
        required: true,
        section: "Who and what",
        options: suppliers.map((supplier) => ({
          label: supplier.name ?? String(supplier.id),
          value: String(supplier.id),
        })),
      },
      {
        name: "buyer_id",
        label: "Buyer",
        type: "select",
        section: "Who and what",
        hint: "The buyer and style decide which ceiling this invoice is checked against.",
        options: buyers.map((buyer) => ({
          label: buyer.name ?? String(buyer.id),
          value: String(buyer.id),
        })),
      },
      {
        name: "style_id",
        label: "Style",
        type: "select",
        section: "Who and what",
        options: styles.map((style) => ({
          label: [style.code, style.name].filter(Boolean).join(" · "),
          value: String(style.id),
        })),
      },
      {
        name: "sourcing_stage",
        label: "Stage",
        type: "select",
        section: "Who and what",
        options: [
          { label: "Bulk production", value: "BULK" },
          { label: "Sampling", value: "SAMPLE" },
        ],
      },
      {
        name: "currency_code",
        label: "Currency",
        required: true,
        section: "The price",
        hint: "As the supplier invoices. It is converted to USD at the rate in force when it is decided.",
      },
      { name: "total_amount", label: "Invoice total", type: "number", required: true, section: "The price" },
      {
        name: "supplier_pi_ref",
        label: "Supplier's own reference",
        section: "The price",
      },
      { name: "pi_date", label: "Invoice date", type: "date", section: "Dates" },
      { name: "expected_delivery", label: "Expected delivery", type: "date", section: "Dates" },
      { name: "payment_terms", label: "Payment terms", section: "Terms" },
      { name: "delivery_terms", label: "Delivery terms", section: "Terms" },
      { name: "remarks", label: "Note", type: "textarea", section: "Terms" },
    ],
    [buyers, styles, suppliers]
  )

  const columns: DataTableColumn<SupplierPiRow>[] = [
    {
      key: "pi_no",
      header: "Invoice",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ pi: String(row.id) })}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.pi_no}
        </button>
      ),
    },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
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
      key: "amount_usd",
      header: "USD at approval",
      className: "text-right",
      value: (row) => row.amount_usd ?? 0,
      render: (row) =>
        row.amount_usd === null ? (
          <span className="text-muted-foreground">not yet decided</span>
        ) : (
          <span className="tabular-nums">{usd(row.amount_usd)}</span>
        ),
    },
    { key: "budget_no", header: "Against", render: (row) => row.budget_no ?? "no ceiling" },
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusBadge value={row.status} />,
    },
    {
      key: "pi_date",
      header: "Dated",
      value: (row) => row.pi_date ?? "",
      render: (row) => shortDate(row.pi_date),
    },
  ]

  const saveLines = async (payload: SupplierPiLinePayload[]) => {
    if (selectedId === null) return

    if (payload.length === 0) {
      toast.error("A line needs a material, a quantity and a price.")
      return
    }

    const result = await replaceLines({ id: selectedId, lines: payload })

    if ("error" in result && result.error) {
      toast.error(messageOf(result.error, "The lines were not saved."))
      return
    }

    toast.success("Lines saved.")
  }

  const send = async () => {
    if (selectedId === null) return

    const result = await submitPi(selectedId)

    if ("error" in result && result.error) {
      toast.error(messageOf(result.error, "The invoice was not sent."))
      return
    }

    toast.success("Sent for a decision. It can no longer be changed.")
  }

  if (invoices.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Performa Invoices" />
        <LoadingState />
      </div>
    )
  }

  const rows = invoices.data ?? []
  const open = detail.data

  return (
    <div className="space-y-6">
      <PageHeader
        title="Performa Invoices"
        actions={
          <Button
            type="button"
            onClick={() => {
              form.reset(emptyPi)
              setFormOpen(true)
            }}
          >
            <Plus />
            Raise an invoice
          </Button>
        }
      />

      {invoices.error ? (
        <EmptyState
          title="The invoices could not be read"
          description={messageOf(invoices.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No invoice has been raised"
          description="A Performa Invoice is the supplier's committed price. Raise one, price its lines, and send it for a decision."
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
              <FileText className="size-4" />
              {open?.pi_no ?? "Invoice"}
              {open ? <StatusBadge value={open.status} /> : null}
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                params.delete("pi")
                setParams(params)
              }}
            >
              Close
            </Button>
          </div>

          {detail.isLoading || !open ? (
            <p className="text-sm text-muted-foreground">Reading…</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {open.supplier ?? dash} · {money(open.amount, open.currency)} ·{" "}
                {open.budget_no ? `against ${open.budget_no}` : "no ceiling set for this scope"}
                {open.budget_remaining !== null
                  ? `, ${usd(open.budget_remaining)} left`
                  : ""}
              </p>

              {open.rejection_reason ? (
                <p className="rounded-2xl bg-rose-100 px-4 py-3 text-sm text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                  Refused: {open.rejection_reason}
                </p>
              ) : null}

              {open.replaces ? (
                <p className="rounded-2xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
                  Replaces {open.replaces.pi_no} at{" "}
                  {money(open.replaces.amount, open.replaces.currency)} —{" "}
                  {open.replaces.rejection_reason ?? "no reason recorded"}.
                </p>
              ) : null}

              {open.status === "Draft" ? (
                // Keyed by the invoice, so opening another document starts its
                // editor fresh rather than carrying the last one’s lines in.
                <DraftLines
                  key={open.id}
                  invoice={open}
                  materials={materials}
                  saving={replacingLines.isLoading}
                  sending={submitting.isLoading}
                  onSave={saveLines}
                  onSend={send}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-sm">
                    <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="pb-2">Material</th>
                        <th className="pb-2 text-right">Quantity</th>
                        <th className="pb-2 text-right">Unit price</th>
                        <th className="pb-2 text-right">Line</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {open.lines.map((line) => (
                        <tr key={line.id}>
                          <td className="py-2">{line.material ?? line.description ?? dash}</td>
                          <td className="py-2 text-right tabular-nums">
                            {line.quantity.toLocaleString("en-US")} {line.uom ?? ""}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {money(line.unit_price, open.currency)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {money(line.line_amount, open.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {open.status === "Rejected" ? (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    onClick={() => {
                      replacementForm.reset({
                        total_amount: String(open.amount),
                        supplier_pi_ref: "",
                      })
                      setReplacementOf(open.id)
                    }}
                  >
                    Raise a replacement
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      <RecordFormModal
        open={formOpen}
        title="Raise a Performa Invoice"
        description="The supplier's committed price. It stays a draft until you send it, and cannot be changed after that."
        fields={fields}
        register={form.register}
        busy={creating.isLoading}
        submitLabel="Raise"
        onClose={() => setFormOpen(false)}
        onReset={() => form.reset(emptyPi)}
        onSubmit={form.handleSubmit(async (values) => {
          const result = await create({
            supplier_id: Number(values.supplier_id),
            currency_code: values.currency_code.trim().toUpperCase(),
            total_amount: Number(values.total_amount),
            sourcing_stage: values.sourcing_stage === "SAMPLE" ? "SAMPLE" : "BULK",
            ...(values.buyer_id ? { buyer_id: Number(values.buyer_id) } : {}),
            ...(values.style_id ? { style_id: Number(values.style_id) } : {}),
            ...(values.supplier_pi_ref ? { supplier_pi_ref: values.supplier_pi_ref } : {}),
            ...(values.pi_date ? { pi_date: values.pi_date } : {}),
            ...(values.expected_delivery ? { expected_delivery: values.expected_delivery } : {}),
            ...(values.payment_terms ? { payment_terms: values.payment_terms } : {}),
            ...(values.delivery_terms ? { delivery_terms: values.delivery_terms } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The invoice was not raised."))
            return
          }

          toast.success("Raised. Price its lines, then send it.")
          setFormOpen(false)
          form.reset(emptyPi)

          if ("data" in result && result.data) {
            setParams({ pi: String(result.data.id) })
          }
        })}
      />

      <RecordFormModal
        open={replacementOf !== null}
        title="Raise a replacement"
        description="The refused invoice stays on the record. This one carries its scope and lines, points back at it, and starts again as a draft."
        fields={[
          { name: "total_amount", label: "Renegotiated total", type: "number", required: true },
          { name: "supplier_pi_ref", label: "Supplier's own reference" },
        ]}
        register={replacementForm.register}
        busy={raising.isLoading}
        submitLabel="Raise the replacement"
        maxWidthClassName="max-w-xl"
        onClose={() => setReplacementOf(null)}
        onReset={() => replacementForm.reset({ total_amount: "", supplier_pi_ref: "" })}
        onSubmit={replacementForm.handleSubmit(async (values) => {
          if (replacementOf === null) return

          const result = await raiseReplacement({
            id: replacementOf,
            total_amount: Number(values.total_amount),
            ...(values.supplier_pi_ref ? { supplier_pi_ref: values.supplier_pi_ref } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The replacement was not raised."))
            return
          }

          toast.success("Replacement raised.")
          setReplacementOf(null)

          if ("data" in result && result.data) {
            setParams({ pi: String(result.data.id) })
          }
        })}
      />
    </div>
  )
}

/**
 * The lines of a draft invoice.
 *
 * Its own component so that it can be keyed by the invoice: opening another
 * document mounts a new editor, which starts from that document's lines rather
 * than from whatever was last being typed. Copying them in through an effect
 * would do the same thing one render later, and briefly show one invoice's
 * prices under another invoice's number.
 */
function DraftLines({
  invoice,
  materials,
  saving,
  sending,
  onSave,
  onSend,
}: {
  invoice: SupplierPiDetail
  materials: ReferenceOption[]
  saving: boolean
  sending: boolean
  onSave: (lines: SupplierPiLinePayload[]) => void
  onSend: () => void
}) {
  const [lines, setLines] = useState<DraftLine[]>(() =>
    invoice.lines.length > 0
      ? invoice.lines.map((line) => ({
          material_id: String(line.material_id),
          quantity: String(line.quantity),
          unit_price: String(line.unit_price),
          description: line.description ?? "",
        }))
      : [emptyLine]
  )

  const edit = (index: number, change: Partial<DraftLine>) =>
    setLines((current) =>
      current.map((row, position) => (position === index ? { ...row, ...change } : row))
    )

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Lines
      </h3>

      {lines.map((line, index) => (
        <div key={index} className="flex flex-wrap items-end gap-2">
          <label className="min-w-[12rem] flex-1 space-y-1">
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Material
            </span>
            <select
              value={line.material_id}
              onChange={(event) => edit(index, { material_id: event.target.value })}
              className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus-visible:border-ring"
            >
              <option value="">Choose…</option>
              {materials.map((material) => (
                <option key={material.id} value={material.id}>
                  {[material.code, material.name].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          </label>

          <LineNumber
            label="Quantity"
            value={line.quantity}
            onChange={(value) => edit(index, { quantity: value })}
          />

          <LineNumber
            label={`Unit price (${invoice.currency})`}
            value={line.unit_price}
            onChange={(value) => edit(index, { unit_price: value })}
          />

          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Remove this line"
            onClick={() =>
              setLines((current) =>
                current.length === 1
                  ? [emptyLine]
                  : current.filter((_, position) => position !== index)
              )
            }
          >
            <Trash2 />
          </Button>
        </div>
      ))}

      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setLines((current) => [...current, emptyLine])}
        >
          <Plus />
          Add a line
        </Button>

        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() =>
              onSave(
                lines
                  .filter((line) => line.material_id && line.quantity && line.unit_price)
                  .map((line) => ({
                    material_id: Number(line.material_id),
                    quantity: Number(line.quantity),
                    unit_price: Number(line.unit_price),
                    ...(line.description ? { description: line.description } : {}),
                  }))
              )
            }
          >
            Save lines
          </Button>
          <Button type="button" disabled={sending} onClick={onSend}>
            <Send />
            Send for a decision
          </Button>
        </div>
      </div>
    </div>
  )
}

function LineNumber({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className="w-36 space-y-1">
      <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-sm tabular-nums outline-none focus-visible:border-ring"
      />
    </label>
  )
}
