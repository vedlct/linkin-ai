import { FileSearch, Plus, Trash2, Truck } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCreateStoreReceiptMutation,
  useGetMerchandiseOrdersQuery,
  useGetReferenceDataQuery,
  useGetStoreReceiptsQuery,
  useInspectStoreLineMutation,
  type StoreReceipt,
  type StoreReceiptLine,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, qty, receiptTone, shortDate } from "./store-format"

/**
 * Accessories arriving, and being checked.
 *
 * One screen for both because they are one conversation: a delivery is entered
 * from the challan in the morning and the same person walks the shelf with it
 * in the afternoon. Splitting them would mean finding the challan twice.
 *
 * A delivery is a header with lines — one challan carries buttons, labels and
 * polybags together. Nothing on it is stock: each line is settled by inspection,
 * and only what is accepted reaches the ledger.
 *
 * A line can be looked at twice. Accepting more than last time moves only the
 * difference; accepting less takes the difference back out. The ledger records
 * what physically happened rather than what the latest verdict says in total.
 */

type LineDraft = {
  material_id: string
  uom_id: string
  received_qty: string
}

type ReceiptForm = {
  po_id: string
  supplier_id: string
  location_id: string
  challan_no: string
  batch_number: string
  receive_date: string
  remarks: string
}

const emptyReceipt: ReceiptForm = {
  po_id: "",
  supplier_id: "",
  location_id: "",
  challan_no: "",
  batch_number: "",
  receive_date: new Date().toISOString().slice(0, 10),
  remarks: "",
}

export function StoreReceiptsPage({ mode = "receiving" }: { mode?: "receiving" | "inspection" }) {
  const inspecting = mode === "inspection"

  const [filter, setFilter] = useState(inspecting ? "To check" : "All deliveries")
  const [search, setSearch] = useState("")

  const receipts = useGetStoreReceiptsQuery(undefined)
  const reference = useGetReferenceDataQuery("suppliers,materials,units,stock_locations")
  const orders = useGetMerchandiseOrdersQuery(undefined)

  const [create, creating] = useCreateStoreReceiptMutation()
  const [inspect, inspectBusy] = useInspectStoreLineMutation()

  const [formShown, setFormShown] = useState(false)
  const [drafts, setDrafts] = useState<LineDraft[]>([])
  const [inspectFor, setInspectFor] = useState<{ receipt: StoreReceipt; line: StoreReceiptLine } | null>(
    null
  )

  const receiptForm = useForm<ReceiptForm>({ defaultValues: emptyReceipt })
  const inspectForm = useForm<{
    accepted_qty: string
    rejected_qty: string
    rejection_reason: string
    remarks: string
  }>()

  const all = useMemo(() => receipts.data ?? [], [receipts.data])
  const suppliers = useMemo(() => reference.data?.suppliers ?? [], [reference.data])
  const materials = useMemo(() => reference.data?.materials ?? [], [reference.data])
  const units = useMemo(() => reference.data?.units ?? [], [reference.data])
  const locations = useMemo(() => reference.data?.stock_locations ?? [], [reference.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((receipt) => {
      const toCheck = receipt.status === "Received" || receipt.status === "Under Inspection"

      if (filter === "To check" && !toCheck) return false
      if (filter === "Settled" && toCheck) return false
      if (filter === "With rejections" && receipt.rejected_qty <= 0) return false

      if (!query) return true

      return [receipt.receipt_no, receipt.challan_no, receipt.batch_number, receipt.po_number, receipt.supplier]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const totals = useMemo(
    () => ({
      toCheck: all.filter(
        (receipt) => receipt.status === "Received" || receipt.status === "Under Inspection"
      ).length,
      received: all.reduce((sum, receipt) => sum + receipt.received_qty, 0),
      accepted: all.reduce((sum, receipt) => sum + receipt.accepted_qty, 0),
      rejected: all.reduce((sum, receipt) => sum + receipt.rejected_qty, 0),
    }),
    [all]
  )

  const columns: DataTableColumn<StoreReceipt>[] = [
    {
      key: "receipt_no",
      header: "Delivery",
      value: (row) => row.receipt_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.receipt_no}</p>
          <p className="text-xs text-muted-foreground">
            {[row.challan_no, row.batch_number].filter(Boolean).join(" · ") || dash}
          </p>
        </div>
      ),
    },
    {
      key: "po_number",
      header: "Order",
      render: (row) => (
        <div>
          <p>{row.po_number ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.supplier ?? dash}</p>
        </div>
      ),
    },
    {
      key: "receive_date",
      header: "Arrived",
      value: (row) => row.receive_date ?? "",
      render: (row) => shortDate(row.receive_date),
    },
    {
      key: "lines",
      header: "Items",
      sortable: false,
      render: (row) => (
        <div className="space-y-1">
          {row.lines.map((line) => (
            <div key={line.id} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium">{line.material ?? dash}</span>
              <span className="tabular-nums text-muted-foreground">
                {qty(line.received_qty, line.uom)}
              </span>
              {line.accepted_qty > 0 ? (
                <span className="tabular-nums text-emerald-600">
                  {qty(line.accepted_qty)} ok
                </span>
              ) : null}
              {line.rejected_qty > 0 ? (
                <span className="tabular-nums text-rose-600">{qty(line.rejected_qty)} out</span>
              ) : null}
              {line.undecided_qty > 0.001 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => {
                    inspectForm.reset({
                      accepted_qty: String(line.undecided_qty),
                      rejected_qty: "0",
                      rejection_reason: "",
                      remarks: "",
                    })
                    setInspectFor({ receipt: row, line })
                  }}
                >
                  <FileSearch className="size-3" />
                  Check
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => {
                    inspectForm.reset({
                      accepted_qty: String(line.accepted_qty),
                      rejected_qty: String(line.rejected_qty),
                      rejection_reason: "",
                      remarks: "",
                    })
                    setInspectFor({ receipt: row, line })
                  }}
                >
                  Look again
                </Button>
              )}
            </div>
          ))}
        </div>
      ),
    },
    {
      key: "received_qty",
      header: "Arrived",
      className: "text-right",
      value: (row) => row.received_qty,
      render: (row) => <span className="tabular-nums">{qty(row.received_qty)}</span>,
    },
    {
      key: "accepted_qty",
      header: "Accepted",
      className: "text-right",
      value: (row) => row.accepted_qty,
      render: (row) => (
        <span className="font-medium tabular-nums text-emerald-600">
          {row.accepted_qty > 0 ? qty(row.accepted_qty) : dash}
        </span>
      ),
    },
    {
      key: "status",
      header: "Standing",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            receiptTone[row.status]
          )}
        >
          {row.status}
        </span>
      ),
    },
  ]

  if (receipts.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={inspecting ? "Accessories inspection" : "Receive accessories"} />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={inspecting ? "Accessories inspection" : "Receive accessories"}
        description={
          inspecting
            ? "What is acceptable out of each delivery. Only what is accepted reaches the shelf."
            : "One challan, one delivery, with an item per line. Nothing here is stock until it has been checked."
        }
        actions={
          <Button
            type="button"
            onClick={() => {
              receiptForm.reset(emptyReceipt)
              setDrafts([{ material_id: "", uom_id: "", received_qty: "" }])
              setFormShown(true)
            }}
          >
            <Truck />
            Record a delivery
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="To check"
          value={String(totals.toCheck)}
          icon={FileSearch}
          tone={totals.toCheck > 0 ? "warning" : "success"}
        />
        <MetricCard label="Arrived" value={qty(totals.received)} />
        <MetricCard label="Accepted" value={qty(totals.accepted)} tone="success" />
        <MetricCard
          label="Rejected"
          value={qty(totals.rejected)}
          tone={totals.rejected > 0 ? "danger" : "default"}
        />
      </div>

      <SearchFilterBar
        filters={["All deliveries", "To check", "Settled", "With rejections"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, delivery, challan or supplier"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {receipts.error ? (
        <EmptyState
          title="The deliveries could not be read"
          description={messageOf(receipts.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "To check" ? "Nothing is waiting" : "No delivery matches that"}
          description={
            filter === "To check"
              ? "Every delivery that has arrived has been looked at."
              : "Try another filter, or clear the search."
          }
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      {formShown ? (
        <DeliveryForm
          form={receiptForm}
          drafts={drafts}
          onDraftsChange={setDrafts}
          busy={creating.isLoading}
          orders={orders.data ?? []}
          suppliers={suppliers}
          materials={materials}
          units={units}
          locations={locations}
          onClose={() => setFormShown(false)}
          onSubmit={receiptForm.handleSubmit(async (values) => {
            const lines = drafts
              .filter((draft) => draft.material_id && draft.received_qty)
              .map((draft) => ({
                material_id: Number(draft.material_id),
                uom_id: Number(
                  draft.uom_id ||
                    materials.find((material) => String(material.id) === draft.material_id)?.uom_id ||
                    0
                ),
                received_qty: Number(draft.received_qty),
              }))

            if (lines.length === 0) {
              toast.error("Name at least one item — a delivery with no lines has delivered nothing.")
              return
            }

            const result = await create({
              po_id: Number(values.po_id),
              supplier_id: Number(values.supplier_id),
              location_id: Number(values.location_id),
              lines,
              ...(values.challan_no ? { challan_no: values.challan_no } : {}),
              ...(values.batch_number ? { batch_number: values.batch_number } : {}),
              ...(values.receive_date ? { receive_date: values.receive_date } : {}),
              ...(values.remarks ? { remarks: values.remarks } : {}),
            })

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "The delivery was not recorded."))
              return
            }

            toast.success("Recorded. It goes to inspection before it becomes stock.")
            setFormShown(false)
          })}
        />
      ) : null}

      <RecordFormModal
        open={inspectFor !== null}
        title={`Check ${inspectFor?.line.material ?? "the item"}`}
        description={
          inspectFor && inspectFor.line.accepted_qty > 0
            ? `${qty(inspectFor.line.accepted_qty)} is already on the shelf. Only the difference moves.`
            : "The accepted quantity is posted to the stock ledger as this is saved."
        }
        fields={[
          { name: "accepted_qty", label: "Accepted", type: "number", required: true },
          { name: "rejected_qty", label: "Rejected", type: "number" },
          {
            name: "rejection_reason",
            label: "Why rejected",
            type: "textarea",
            hint: "Required whenever anything is rejected — the supplier has to know what to correct.",
          },
          { name: "remarks", label: "Note", type: "textarea" },
        ]}
        register={inspectForm.register}
        busy={inspectBusy.isLoading}
        submitLabel="Record the verdict"
        maxWidthClassName="max-w-xl"
        onClose={() => setInspectFor(null)}
        onReset={() => inspectForm.reset()}
        onSubmit={inspectForm.handleSubmit(async (values) => {
          if (!inspectFor) return

          const result = await inspect({
            lineId: inspectFor.line.id,
            accepted_qty: Number(values.accepted_qty),
            rejected_qty: Number(values.rejected_qty || 0),
            ...(values.rejection_reason ? { rejection_reason: values.rejection_reason } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The verdict was not recorded."))
            return
          }

          toast.success("Recorded.")
          setInspectFor(null)
        })}
      />
    </div>
  )
}

type Option = { id: string | number; code?: string | null; name?: string | null; uom_id?: number }

function DeliveryForm({
  form,
  drafts,
  onDraftsChange,
  busy,
  orders,
  suppliers,
  materials,
  units,
  locations,
  onClose,
  onSubmit,
}: {
  form: ReturnType<typeof useForm<ReceiptForm>>
  drafts: LineDraft[]
  onDraftsChange: (lines: LineDraft[]) => void
  busy: boolean
  orders: Array<{ id: string; poNumber: string; style: string }>
  suppliers: Option[]
  materials: Option[]
  units: Option[]
  locations: Option[]
  onClose: () => void
  onSubmit: () => void
}) {
  const fieldClass =
    "w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"

  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/45 px-4 py-10">
      <form
        className="w-full max-w-3xl space-y-5 rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl"
        onSubmit={onSubmit}
      >
        <div>
          <h2 className="text-lg font-semibold">Record a delivery</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            One challan with an item per line. Each item appears once, with its total quantity —
            two lines for one button would double what the store thinks arrived.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="po_id" className="text-sm font-medium">
              Order
            </label>
            <select id="po_id" className={fieldClass} required {...form.register("po_id", { required: true })}>
              <option value="">Choose an order</option>
              {orders.map((order) => (
                <option key={order.id} value={order.id}>
                  {order.poNumber} · {order.style}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="supplier_id" className="text-sm font-medium">
              Supplier
            </label>
            <select
              id="supplier_id"
              className={fieldClass}
              {...form.register("supplier_id", { required: true })}
              required
            >
              <option value="">Choose a supplier</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name ?? supplier.id}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="location_id" className="text-sm font-medium">
              Taken into
            </label>
            <select
              id="location_id"
              className={fieldClass}
              {...form.register("location_id", { required: true })}
              required
            >
              <option value="">Choose a store</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name ?? location.code}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="receive_date" className="text-sm font-medium">
              Arrived on
            </label>
            <input id="receive_date" type="date" className={fieldClass} {...form.register("receive_date")} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="challan_no" className="text-sm font-medium">
              Challan
            </label>
            <input id="challan_no" className={fieldClass} {...form.register("challan_no")} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="batch_number" className="text-sm font-medium">
              Lot
            </label>
            <input
              id="batch_number"
              className={fieldClass}
              placeholder="Follows the goods to the floor"
              {...form.register("batch_number")}
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              What arrived
            </h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onDraftsChange([...drafts, { material_id: "", uom_id: "", received_qty: "" }])}
            >
              <Plus />
              Add an item
            </Button>
          </div>

          {drafts.map((draft, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
            >
              <select
                aria-label="Item"
                className={fieldClass}
                value={draft.material_id}
                onChange={(event) => {
                  const material = materials.find(
                    (candidate) => String(candidate.id) === event.target.value
                  )

                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index
                        ? {
                            ...row,
                            material_id: event.target.value,
                            // The item already knows what it is counted in;
                            // asking again is a chance to disagree with itself.
                            uom_id: material?.uom_id ? String(material.uom_id) : row.uom_id,
                          }
                        : row
                    )
                  )
                }}
              >
                <option value="">Choose an item</option>
                {materials.map((material) => (
                  <option key={material.id} value={material.id}>
                    {[material.code, material.name].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>

              <input
                aria-label="Quantity"
                type="number"
                step="any"
                placeholder="Quantity"
                className={fieldClass}
                value={draft.received_qty}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, received_qty: event.target.value } : row
                    )
                  )
                }
              />

              <select
                aria-label="Unit"
                className={fieldClass}
                value={draft.uom_id}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, uom_id: event.target.value } : row
                    )
                  )
                }
              >
                <option value="">Unit</option>
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.code ?? unit.id}
                  </option>
                ))}
              </select>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Take this item off the delivery"
                onClick={() => onDraftsChange(drafts.filter((_, rowIndex) => rowIndex !== index))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="remarks" className="text-sm font-medium">
            Note
          </label>
          <input id="remarks" className={fieldClass} {...form.register("remarks")} />
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Recording…" : "Record it"}
          </Button>
        </div>
      </form>
    </div>
  )
}
