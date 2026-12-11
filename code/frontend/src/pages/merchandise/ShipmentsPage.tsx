import { AlertTriangle, Container, Plus, Ship, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCreateShipmentMutation,
  useGetMasterBuyersQuery,
  useGetMerchandiseOrdersQuery,
  useGetShipmentSummaryQuery,
  useGetShipmentsQuery,
  useMarkShipmentReadyMutation,
  useReleaseShipmentMutation,
  useReplaceShipmentItemsMutation,
  useUpdateShipmentMutation,
  type ShipmentRow,
  type ShipmentStatus,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import { poNumbersOf } from "@/lib/po-search"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * The container, and what goes in it.
 *
 * A shipment is booked against a buyer weeks before anybody knows which cartons
 * will make the sailing, and then filled. What it carries is the sum of its
 * loading list, kept by the database — a shipment cannot claim to hold more
 * than it has been given.
 *
 * The loading list is not paperwork. Releasing a shipment is refused while an
 * order on it has an outstanding failed inspection, and the check finds those
 * orders through the items — so a container with none is one that check cannot
 * see into. That refusal is the database's, which is why nothing on this screen
 * tries to predict it.
 *
 * Once it has gone, what it carried is what was declared to customs and to the
 * bank. Only the documents that follow it can still be filled in.
 */

const fieldClass =
  "w-full rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none transition focus:border-ring"

const statusTone: Record<ShipmentStatus, string> = {
  Planned: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Ready: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Shipped: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "In Transit": "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  Delivered: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

type LoadDraft = {
  po_id: string
  shipped_qty: string
  carton_count: string
}

export function ShipmentsPage() {
  const [filter, setFilter] = useState("Still here")
  const [search, setSearch] = useState("")

  const shipments = useGetShipmentsQuery(undefined)
  const summary = useGetShipmentSummaryQuery(undefined)
  const buyers = useGetMasterBuyersQuery({ activeOnly: true })
  const orders = useGetMerchandiseOrdersQuery(undefined)

  const [create, creating] = useCreateShipmentMutation()
  const [update, updating] = useUpdateShipmentMutation()
  const [replaceItems, loading] = useReplaceShipmentItemsMutation()
  const [markReady] = useMarkShipmentReadyMutation()
  const [release] = useReleaseShipmentMutation()

  const [bookShown, setBookShown] = useState(false)
  const [loadFor, setLoadFor] = useState<ShipmentRow | null>(null)
  const [docsFor, setDocsFor] = useState<ShipmentRow | null>(null)
  const [drafts, setDrafts] = useState<LoadDraft[]>([])

  const bookForm = useForm<Record<string, string>>()
  const docsForm = useForm<Record<string, string>>()

  const all = useMemo(() => shipments.data ?? [], [shipments.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((row) => {
      if (filter === "Still here" && !["Planned", "Ready"].includes(row.status)) return false
      if (filter === "Gone" && ["Planned", "Ready", "Cancelled"].includes(row.status)) return false
      if (filter === "Empty" && row.total_qty > 0) return false

      if (!query) return true

      return [row.shipment_no, row.buyer, row.invoice_no, row.bl_awb_no, row.container_no, ...poNumbersOf(row)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const figures = summary.data

  const bookFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "buyer_id",
        label: "Buyer",
        type: "select",
        required: true,
        hint: "One container goes to one consignee — a second buyer needs a second shipment.",
        options: (buyers.data ?? []).map((buyer) => ({
          label: buyer.buyer_name,
          value: String(buyer.id),
        })),
      },
      {
        name: "shipment_mode",
        label: "By",
        type: "select",
        options: ["Sea", "Air", "Road", "Courier"].map((mode) => ({ label: mode, value: mode })),
      },
      { name: "port_of_loading", label: "From", placeholder: "Chattogram" },
      { name: "port_of_discharge", label: "To" },
      { name: "planned_ship_date", label: "Sailing", type: "date" },
      { name: "eta_destination", label: "Arrives", type: "date" },
      { name: "remarks", label: "Note", type: "textarea" },
    ],
    [buyers.data]
  )

  const columns: DataTableColumn<ShipmentRow>[] = [
    {
      key: "shipment_no",
      header: "Shipment",
      value: (row) => row.shipment_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.shipment_no}</p>
          <p className="text-xs text-muted-foreground">
            {[row.buyer, row.shipment_mode].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    {
      key: "items",
      header: "Loaded",
      sortable: false,
      render: (row) =>
        !row.items || row.items.length === 0 ? (
          <span
            className="text-xs text-amber-600"
            title="Nothing loaded — the quality check has nothing to look at."
          >
            empty
          </span>
        ) : (
          <div className="space-y-0.5">
            {row.items.map((item) => (
              <p key={item.id} className="text-xs">
                <span className="font-medium">{item.po_number ?? dash}</span>{" "}
                <span className="tabular-nums text-muted-foreground">
                  {qty(item.shipped_qty)}
                  {item.carton_count ? ` · ${item.carton_count} ctn` : ""}
                </span>
              </p>
            ))}
          </div>
        ),
    },
    {
      key: "total_qty",
      header: "Total",
      className: "text-right",
      value: (row) => row.total_qty,
      render: (row) => <span className="font-medium tabular-nums">{qty(row.total_qty)}</span>,
    },
    {
      key: "planned_ship_date",
      header: "Sailing",
      value: (row) => row.planned_ship_date ?? "",
      render: (row) => {
        const missed =
          ["Planned", "Ready"].includes(row.status) &&
          row.planned_ship_date !== null &&
          row.planned_ship_date < new Date().toISOString().slice(0, 10)

        return (
          <div>
            <p className={cn(missed && "font-semibold text-rose-600")}>
              {shortDate(row.planned_ship_date)}
            </p>
            {row.actual_ship_date ? (
              <p className="text-xs text-muted-foreground">
                went {shortDate(row.actual_ship_date)}
                {row.delay_days ? ` · ${row.delay_days}d late` : ""}
              </p>
            ) : null}
          </div>
        )
      },
    },
    {
      key: "bl_awb_no",
      header: "Documents",
      render: (row) => (
        <div className="text-xs">
          <p>{row.bl_awb_no ?? dash}</p>
          <p className="text-muted-foreground">{row.container_no ?? ""}</p>
        </div>
      ),
    },
    {
      key: "status",
      header: "Standing",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            statusTone[row.status]
          )}
        >
          {row.status}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-1">
          {["Planned", "Ready"].includes(row.status) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setDrafts(
                  row.items && row.items.length > 0
                    ? row.items.map((item) => ({
                        po_id: String(item.po_id),
                        shipped_qty: String(item.shipped_qty),
                        carton_count: item.carton_count ? String(item.carton_count) : "",
                      }))
                    : [{ po_id: "", shipped_qty: "", carton_count: "" }]
                )
                setLoadFor(row)
              }}
            >
              <Container />
              Load
            </Button>
          ) : null}
          {row.status === "Planned" && row.total_qty > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const result = await markReady(row.id)

                if ("error" in result && result.error) {
                  toast.error(messageOf(result.error, "It was not marked ready."))
                  return
                }

                toast.success("Ready to go.")
              }}
            >
              Ready
            </Button>
          ) : null}
          {row.status === "Ready" ? (
            <Button
              type="button"
              size="sm"
              onClick={async () => {
                const result = await release(row.id)

                if ("error" in result && result.error) {
                  toast.error(messageOf(result.error, "It was not released."))
                  return
                }

                toast.success("Released. Commercial has the paperwork now.")
              }}
            >
              <Ship />
              Release
            </Button>
          ) : null}
          {["Shipped", "In Transit", "Delivered"].includes(row.status) ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                docsForm.reset({
                  bl_awb_no: row.bl_awb_no ?? "",
                  container_no: row.container_no ?? "",
                  invoice_no: row.invoice_no ?? "",
                  eta_destination: row.eta_destination ?? "",
                })
                setDocsFor(row)
              }}
            >
              Documents
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  if (shipments.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Shipments" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shipments"
        description="The container, what is going in it, and whether quality will let it go."
        actions={
          <Button
            type="button"
            onClick={() => {
              bookForm.reset({})
              setBookShown(true)
            }}
          >
            <Plus />
            Book a shipment
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Planned" value={String(figures?.planned ?? 0)} icon={Container} />
        <MetricCard
          label="Ready to go"
          value={String(figures?.ready ?? 0)}
          tone={(figures?.ready ?? 0) > 0 ? "warning" : "default"}
        />
        <MetricCard label="Booked" value={qty(figures?.qty_booked ?? 0)} />
        <MetricCard
          label="Past their sailing"
          value={String(figures?.past_their_sailing ?? 0)}
          icon={AlertTriangle}
          tone={(figures?.past_their_sailing ?? 0) > 0 ? "danger" : "success"}
        />
      </div>

      <SearchFilterBar
        filters={["Still here", "Gone", "Empty", "Everything"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, shipment, buyer, invoice, B/L or container"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {shipments.error ? (
        <EmptyState
          title="The shipments could not be read"
          description={messageOf(shipments.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "Still here" ? "Nothing is waiting to go" : "No shipment matches that"}
          description="A shipment is booked against a buyer, filled with what is going out, and released once quality is satisfied."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      <RecordFormModal
        open={bookShown}
        title="Book a shipment"
        description="Booked empty. What goes on it is decided separately, because a container is booked against a sailing weeks before anybody knows which cartons will make it."
        fields={bookFields}
        register={bookForm.register}
        busy={creating.isLoading}
        submitLabel="Book it"
        onClose={() => setBookShown(false)}
        onReset={() => bookForm.reset({})}
        onSubmit={bookForm.handleSubmit(async (values) => {
          const text = (key: string) => (values[key]?.trim() ? values[key].trim() : undefined)

          const result = await create({
            buyer_id: Number(values.buyer_id),
            shipment_mode: text("shipment_mode"),
            port_of_loading: text("port_of_loading"),
            port_of_discharge: text("port_of_discharge"),
            planned_ship_date: text("planned_ship_date"),
            eta_destination: text("eta_destination"),
            remarks: text("remarks"),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The shipment was not booked."))
            return
          }

          toast.success("Booked. Load it when you know what is going.")
          setBookShown(false)
        })}
      />

      <RecordFormModal
        open={docsFor !== null}
        title={`Documents for ${docsFor?.shipment_no ?? "the shipment"}`}
        description="What it carried is what was declared to customs and to the bank. Only the documents that follow it can still be filled in."
        fields={[
          { name: "bl_awb_no", label: "Bill of lading / AWB" },
          { name: "container_no", label: "Container" },
          { name: "invoice_no", label: "Invoice" },
          { name: "eta_destination", label: "Arrives", type: "date" },
        ]}
        register={docsForm.register}
        busy={updating.isLoading}
        submitLabel="Save"
        maxWidthClassName="max-w-xl"
        onClose={() => setDocsFor(null)}
        onReset={() => docsForm.reset()}
        onSubmit={docsForm.handleSubmit(async (values) => {
          if (!docsFor) return

          const text = (key: string) => (values[key]?.trim() ? values[key].trim() : undefined)

          const result = await update({
            id: docsFor.id,
            bl_awb_no: text("bl_awb_no"),
            container_no: text("container_no"),
            invoice_no: text("invoice_no"),
            eta_destination: text("eta_destination"),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "They were not saved."))
            return
          }

          toast.success("Saved.")
          setDocsFor(null)
        })}
      />

      {loadFor ? (
        <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/45 px-4 py-10">
          <form
            className="w-full max-w-3xl space-y-5 rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl"
            onSubmit={async (event) => {
              event.preventDefault()

              const items = drafts
                .filter((draft) => draft.po_id && Number(draft.shipped_qty) > 0)
                .map((draft) => ({
                  po_id: Number(draft.po_id),
                  shipped_qty: Number(draft.shipped_qty),
                  ...(draft.carton_count ? { carton_count: Number(draft.carton_count) } : {}),
                }))

              if (items.length === 0) {
                toast.error("An empty container is not a shipment.")
                return
              }

              const result = await replaceItems({ id: loadFor.id, items })

              if ("error" in result && result.error) {
                toast.error(messageOf(result.error, "The loading list was not saved."))
                return
              }

              toast.success("Loaded.")
              setLoadFor(null)
            }}
          >
            <div>
              <h2 className="text-lg font-semibold">Load {loadFor.shipment_no}</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {loadFor.buyer}&rsquo;s orders only — one container goes to one consignee. This is
                also what the quality check reads on release, so a container with nothing on it is
                one it cannot see into.
              </p>
            </div>

            <div className="space-y-2">
              {drafts.map((draft, index) => (
                <div
                  key={index}
                  className="grid gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
                >
                  <select
                    aria-label="Order"
                    className={fieldClass}
                    value={draft.po_id}
                    onChange={(event) =>
                      setDrafts((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, po_id: event.target.value } : row
                        )
                      )
                    }
                  >
                    <option value="">Choose an order</option>
                    {(orders.data ?? [])
                      .filter((order) => !loadFor.buyer || order.buyer === loadFor.buyer)
                      .map((order) => (
                        <option key={order.id} value={order.id}>
                          {order.poNumber} · {order.style}
                        </option>
                      ))}
                  </select>

                  <input
                    aria-label="Quantity"
                    type="number"
                    step="any"
                    placeholder="Pieces"
                    className={fieldClass}
                    value={draft.shipped_qty}
                    onChange={(event) =>
                      setDrafts((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, shipped_qty: event.target.value } : row
                        )
                      )
                    }
                  />

                  <input
                    aria-label="Cartons"
                    type="number"
                    placeholder="Cartons"
                    className={fieldClass}
                    value={draft.carton_count}
                    onChange={(event) =>
                      setDrafts((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, carton_count: event.target.value } : row
                        )
                      )
                    }
                  />

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Take this order off the container"
                    onClick={() =>
                      setDrafts((current) => current.filter((_, rowIndex) => rowIndex !== index))
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDrafts((current) => [
                    ...current,
                    { po_id: "", shipped_qty: "", carton_count: "" },
                  ])
                }
              >
                <Plus />
                Add an order
              </Button>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setLoadFor(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={loading.isLoading}>
                {loading.isLoading ? "Saving…" : "Save the loading list"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}
