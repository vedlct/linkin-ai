import { Package, Plus, Truck } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { DepartmentOrderBoard } from "@/components/shared/department-progress"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCreateYarnOrderMutation,
  useGetMerchandiseOrdersQuery,
  useGetReferenceDataQuery,
  useGetYarnOrderQuery,
  useGetYarnOrdersQuery,
  useGetYarnRequestsQuery,
  useRecordYarnArrivalMutation,
  useUpdateYarnOrderMutation,
  type YarnSupplierOrder,
  type YarnSupplierOrderDetail,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { batchTone, dash, kg, messageOf, money, orderTone, shortDate } from "./yarn-format"

/**
 * What was actually bought, and how much of it has turned up.
 *
 * received_qty is a running total the delivery-batch trigger keeps, and
 * pending_qty is generated from it. There is therefore no way to mark an order
 * received without a lot having arrived — which is the point, because "it is on
 * its way" written by hand is how a floor finds out on the morning it stops.
 *
 * Overdue overrides the status rather than sitting beside it. An order that is
 * half received and three weeks late is a late order, and calling it "Partially
 * Received" is how a merchandiser hears about it from the buyer first.
 */

type OrderForm = {
  request_id: string
  supplier_id: string
  po_id: string
  material_id: string
  item_name: string
  yarn_type: string
  colour_id: string
  uom_id: string
  ordered_qty: string
  unit_price: string
  currency_code: string
  expected_arrival: string
  remarks: string
}

const emptyOrder: OrderForm = {
  request_id: "",
  supplier_id: "",
  po_id: "",
  material_id: "",
  item_name: "",
  yarn_type: "",
  colour_id: "",
  uom_id: "",
  ordered_qty: "",
  unit_price: "",
  currency_code: "USD",
  expected_arrival: "",
  remarks: "",
}

export function YarnOrdersPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("order") ? Number(params.get("order")) : null

  const orders = useGetYarnOrdersQuery(undefined)
  const detail = useGetYarnOrderQuery(selectedId as number, { skip: selectedId === null })
  const requests = useGetYarnRequestsQuery(undefined)
  const reference = useGetReferenceDataQuery("suppliers,materials,units,colours")
  const buyerOrders = useGetMerchandiseOrdersQuery(undefined)

  const [create, creating] = useCreateYarnOrderMutation()
  const [update] = useUpdateYarnOrderMutation()
  const [arrive, arriving] = useRecordYarnArrivalMutation()

  const [orderFormShown, setOrderFormShown] = useState(false)
  const [arrivalFor, setArrivalFor] = useState<YarnSupplierOrderDetail | null>(null)

  const orderForm = useForm<OrderForm>({ defaultValues: emptyOrder })
  const arrivalForm = useForm<{
    batch_number: string
    challan_no: string
    quantity: string
    delivery_date: string
    remarks: string
  }>()

  const rows = useMemo(() => orders.data ?? [], [orders.data])
  const suppliers = useMemo(() => reference.data?.suppliers ?? [], [reference.data])
  const materials = useMemo(() => reference.data?.materials ?? [], [reference.data])
  const units = useMemo(() => reference.data?.units ?? [], [reference.data])
  const colours = useMemo(() => reference.data?.colours ?? [], [reference.data])

  const totals = useMemo(
    () => ({
      live: rows.filter((row) => row.state !== "Received" && row.state !== "Cancelled").length,
      overdue: rows.filter((row) => row.is_overdue).length,
      ordered: rows.reduce((sum, row) => sum + row.ordered_qty, 0),
      pending: rows.reduce((sum, row) => sum + row.pending_qty, 0),
    }),
    [rows]
  )

  const orderFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "request_id",
        label: "Against which request",
        type: "select",
        section: "Where it comes from",
        hint: "The request carries the order, the unit and the composition, so they need not be restated.",
        options: [
          { label: dash, value: "" },
          ...(requests.data ?? [])
            .filter((request) => request.shortfall_qty > 0 || request.status === "Not Available")
            .map((request) => ({
              label: `${request.request_no ?? request.id} · ${request.yarn_composition} · ${kg(request.shortfall_qty)}`,
              value: String(request.id),
            })),
        ],
      },
      {
        name: "po_id",
        label: "Buyer order",
        type: "select",
        section: "Where it comes from",
        hint: "Only needed when no request was raised — yarn is always bought for an order.",
        options: [
          { label: dash, value: "" },
          ...(buyerOrders.data ?? []).map((order) => ({
            label: [order.poNumber, order.styleNo && order.styleNo !== order.poNumber ? order.styleNo : null, order.style, order.buyer]
              .filter(Boolean)
              .join(" · "),
            value: order.id,
          })),
        ],
      },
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
        name: "yarn_type",
        label: "Yarn",
        section: "Who and what",
        placeholder: "100% Acrylic 2/28",
        hint: "Taken from the request when there is one.",
      },
      {
        name: "material_id",
        label: "Material",
        type: "select",
        section: "Who and what",
        options: [
          { label: dash, value: "" },
          ...materials.map((material) => ({
            label: [material.code, material.name].filter(Boolean).join(" · "),
            value: String(material.id),
          })),
        ],
        hint: "Needed before a lot can be taken into stock.",
      },
      {
        name: "colour_id",
        label: "Colour",
        type: "select",
        section: "Who and what",
        options: [
          { label: dash, value: "" },
          ...colours.map((colour) => ({
            label: colour.name ?? String(colour.id),
            value: String(colour.id),
          })),
        ],
      },
      { name: "ordered_qty", label: "Quantity", type: "number", required: true, section: "Terms" },
      {
        name: "uom_id",
        label: "Unit",
        type: "select",
        section: "Terms",
        options: [
          { label: dash, value: "" },
          ...units.map((unit) => ({ label: unit.code ?? String(unit.id), value: String(unit.id) })),
        ],
      },
      { name: "unit_price", label: "Unit price", type: "number", section: "Terms" },
      { name: "currency_code", label: "Currency", section: "Terms" },
      { name: "expected_arrival", label: "Expected", type: "date", section: "Terms" },
      { name: "remarks", label: "Note", type: "textarea", section: "Terms" },
    ],
    [buyerOrders.data, colours, materials, requests.data, suppliers, units]
  )

  const columns: DataTableColumn<YarnSupplierOrder>[] = [
    {
      key: "order_no",
      header: "Order",
      value: (row) => row.order_no,
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ order: String(row.id) })}
          className={cn(
            "text-left font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.order_no}
          <span className="block text-xs font-normal text-muted-foreground">
            {row.po_number ?? dash}
          </span>
        </button>
      ),
    },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    {
      key: "item_name",
      header: "Yarn",
      render: (row) => (
        <div>
          <p>{row.item_name ?? row.yarn_type}</p>
          <p className="text-xs text-muted-foreground">{row.colour ?? dash}</p>
        </div>
      ),
    },
    {
      key: "ordered_qty",
      header: "Ordered",
      className: "text-right",
      value: (row) => row.ordered_qty,
      render: (row) => <span className="tabular-nums">{kg(row.ordered_qty, row.uom)}</span>,
    },
    {
      key: "received_qty",
      header: "In",
      className: "text-right",
      value: (row) => row.received_qty,
      render: (row) => (
        <span className="font-medium tabular-nums">{kg(row.received_qty)}</span>
      ),
    },
    {
      key: "pending_qty",
      header: "Still out",
      className: "text-right",
      value: (row) => row.pending_qty,
      render: (row) =>
        row.pending_qty > 0 ? (
          <span className="tabular-nums text-amber-600">{kg(row.pending_qty)}</span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
    {
      key: "order_value",
      header: "Value",
      className: "text-right",
      value: (row) => row.order_value ?? 0,
      render: (row) => (
        <span className="tabular-nums">{money(row.order_value, row.currency_code)}</span>
      ),
    },
    {
      key: "expected_arrival",
      header: "Expected",
      value: (row) => row.expected_arrival ?? "",
      render: (row) => shortDate(row.expected_arrival),
    },
    {
      key: "state",
      header: "Standing",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            orderTone[row.state]
          )}
        >
          {row.state}
        </span>
      ),
    },
  ]

  if (orders.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Yarn orders" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Yarn orders"
        description="What was bought, and how much of it has actually turned up."
        actions={
          <Button
            type="button"
            onClick={() => {
              orderForm.reset(emptyOrder)
              setOrderFormShown(true)
            }}
          >
            <Plus />
            Place an order
          </Button>
        }
      />

      <DepartmentOrderBoard block="yarn" />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Running" value={String(totals.live)} icon={Package} />
        <MetricCard
          label="Late"
          value={String(totals.overdue)}
          tone={totals.overdue > 0 ? "danger" : "success"}
        />
        <MetricCard label="Ordered" value={kg(totals.ordered)} />
        <MetricCard label="Still to arrive" value={kg(totals.pending)} icon={Truck} />
      </div>

      {orders.error ? (
        <EmptyState
          title="The orders could not be read"
          description={messageOf(orders.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been ordered"
          description="An order is placed against a request, or against a chosen supplier offer."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by PO, order number, yarn or supplier"
        />
      )}

      {selectedId !== null && detail.data ? (
        <OrderPanel
          order={detail.data}
          onClose={() => {
            params.delete("order")
            setParams(params)
          }}
          onArrival={() => {
            arrivalForm.reset({
              batch_number: "",
              challan_no: "",
              quantity: String(detail.data?.pending_qty ?? ""),
              delivery_date: new Date().toISOString().slice(0, 10),
              remarks: "",
            })
            setArrivalFor(detail.data ?? null)
          }}
          onCancel={async () => {
            const result = await update({ id: detail.data!.id, status: "Cancelled" })

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "The order was not cancelled."))
              return
            }

            toast.success("Cancelled.")
          }}
        />
      ) : null}

      <RecordFormModal
        open={orderFormShown}
        title="Place a yarn order"
        description="Raised from a request wherever possible: the request already names the buyer order, the unit and the composition, and retyping them is how they come to disagree."
        fields={orderFields}
        register={orderForm.register}
        busy={creating.isLoading}
        submitLabel="Place it"
        onClose={() => setOrderFormShown(false)}
        onReset={() => orderForm.reset(emptyOrder)}
        onSubmit={orderForm.handleSubmit(async (values) => {
          const result = await create({
            ordered_qty: Number(values.ordered_qty),
            supplier_id: Number(values.supplier_id),
            ...(values.request_id ? { request_id: Number(values.request_id) } : {}),
            ...(values.po_id ? { po_id: Number(values.po_id) } : {}),
            ...(values.material_id ? { material_id: Number(values.material_id) } : {}),
            ...(values.colour_id ? { colour_id: Number(values.colour_id) } : {}),
            ...(values.uom_id ? { uom_id: Number(values.uom_id) } : {}),
            ...(values.yarn_type ? { yarn_type: values.yarn_type } : {}),
            ...(values.item_name ? { item_name: values.item_name } : {}),
            ...(values.unit_price ? { unit_price: Number(values.unit_price) } : {}),
            ...(values.currency_code ? { currency_code: values.currency_code } : {}),
            ...(values.expected_arrival ? { expected_arrival: values.expected_arrival } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The order was not placed."))
            return
          }

          toast.success("Placed.")
          setOrderFormShown(false)
        })}
      />

      <RecordFormModal
        open={arrivalFor !== null}
        title="A lot has arrived"
        description="This records a lot at the gate against its challan. It is not yet stock — nothing reaches the ledger until the lot has been inspected."
        fields={[
          {
            name: "batch_number",
            label: "Lot number",
            required: true,
            hint: "The number that follows this yarn to the floor and back to a shade complaint.",
          },
          { name: "challan_no", label: "Challan" },
          { name: "quantity", label: "Quantity delivered", type: "number", required: true },
          { name: "delivery_date", label: "Delivered on", type: "date" },
          { name: "remarks", label: "Note", type: "textarea" },
        ]}
        register={arrivalForm.register}
        busy={arriving.isLoading}
        submitLabel="Record the arrival"
        maxWidthClassName="max-w-xl"
        onClose={() => setArrivalFor(null)}
        onReset={() => arrivalForm.reset()}
        onSubmit={arrivalForm.handleSubmit(async (values) => {
          if (!arrivalFor) return

          const result = await arrive({
            id: arrivalFor.id,
            batch_number: values.batch_number,
            quantity: Number(values.quantity),
            ...(values.challan_no ? { challan_no: values.challan_no } : {}),
            ...(values.delivery_date ? { delivery_date: values.delivery_date } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The arrival was not recorded."))
            return
          }

          toast.success("Recorded. It goes to inspection before it becomes stock.")
          setArrivalFor(null)
        })}
      />
    </div>
  )
}

function OrderPanel({
  order,
  onClose,
  onArrival,
  onCancel,
}: {
  order: YarnSupplierOrderDetail
  onClose: () => void
  onArrival: () => void
  onCancel: () => void
}) {
  return (
    <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {order.order_no} · {order.supplier ?? dash}
        </h2>
        <div className="flex flex-wrap gap-2">
          {order.state !== "Received" && order.state !== "Cancelled" ? (
            <Button type="button" size="sm" onClick={onArrival}>
              <Truck />
              Record an arrival
            </Button>
          ) : null}
          {order.received_qty === 0 && order.state !== "Cancelled" ? (
            <Button type="button" variant="outline" size="sm" onClick={onCancel}>
              Cancel the order
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      <p className="rounded-2xl bg-secondary/60 px-4 py-3 text-sm">
        {kg(order.ordered_qty, order.uom)} ordered
        {order.request_no ? ` against ${order.request_no}` : ""};{" "}
        <span className="font-semibold tabular-nums">{kg(order.received_qty)}</span> in,{" "}
        <span className="tabular-nums">{kg(order.pending_qty)}</span> still out.
      </p>

      {order.batches.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has arrived against this order yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[42rem] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="pb-2">Lot</th>
                <th className="pb-2">Delivered</th>
                <th className="pb-2 text-right">Quantity</th>
                <th className="pb-2 text-right">Accepted</th>
                <th className="pb-2 text-right">Rejected</th>
                <th className="pb-2">Standing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {order.batches.map((batch) => (
                <tr key={batch.id}>
                  <td className="py-2">
                    <p className="font-medium">{batch.batch_number}</p>
                    <p className="text-xs text-muted-foreground">{batch.challan_no ?? dash}</p>
                  </td>
                  <td className="py-2">{shortDate(batch.delivery_date)}</td>
                  <td className="py-2 text-right tabular-nums">{kg(batch.quantity)}</td>
                  <td className="py-2 text-right tabular-nums">{kg(batch.accepted_qty)}</td>
                  <td className="py-2 text-right tabular-nums">
                    {batch.rejected_qty > 0 ? (
                      <span className="text-rose-600">{kg(batch.rejected_qty)}</span>
                    ) : (
                      dash
                    )}
                  </td>
                  <td className="py-2">
                    <span
                      className={cn(
                        "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
                        batchTone[batch.inspection_status]
                      )}
                    >
                      {batch.inspection_status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
