import { ClipboardList, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import {
  useCreateStoreRequisitionMutation,
  useGetMerchandiseOrdersQuery,
  useGetFloorRequisitionsQuery,
  type ProductionStage,
  type FloorRequisitionRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../../budget/budget-format"
import { floorLabel } from "./floor-format"

/**
 * The floor asking the store for materials.
 *
 * A requisition names the order it is for, because the store cannot pick
 * against a floor — it picks against an order. It carries its own status: one
 * partly filled is still open, and that is the thing the floor needs to see,
 * since a line short of thread stops whether or not the paperwork looks closed.
 *
 * What the store actually gave is the issuance log, not this.
 */

type RequisitionForm = {
  po_id: string
  required_by_date: string
  remarks: string
}

const emptyRequisition: RequisitionForm = {
  po_id: "",
  required_by_date: "",
  remarks: "",
}

export function FloorRequisitionPage({ stage }: { stage: ProductionStage }) {
  /**
   * Three roles hold production read-only — management, GM Boss and
   * merchandising all watch the floors without recording anything on them.
   * Offering them a button the server refuses teaches them that from an error
   * message rather than from the screen.
   *
   * This decides what to draw, never what is allowed. The server decides that
   * on every request, from the same grant.
   */
  const { canWrite } = useAuth()

  const requisitions = useGetFloorRequisitionsQuery({ stage })
  const orders = useGetMerchandiseOrdersQuery(undefined)

  const [create, creating] = useCreateStoreRequisitionMutation()
  const [open, setOpen] = useState(false)

  const form = useForm<RequisitionForm>({ defaultValues: emptyRequisition })

  const fields: ModalFormField[] = useMemo(
    () => [
      {
        name: "po_id",
        label: "Order",
        type: "select",
        required: true,
        options: (orders.data ?? []).map((order) => ({
          label: [order.poNumber, order.buyer, order.style].filter(Boolean).join(" · "),
          value: order.id,
        })),
        hint: "The store picks against an order, so it has to know which one.",
      },
      {
        name: "required_by_date",
        label: "Needed by",
        type: "date",
        hint: "A requisition with no date cannot be chased.",
      },
      { name: "remarks", label: "What is needed", type: "textarea" },
    ],
    [orders.data]
  )

  const columns: DataTableColumn<FloorRequisitionRow>[] = [
    { key: "requisition_no", header: "Requisition" },
    { key: "po_number", header: "Order", render: (row) => row.po_number ?? `#${row.po_id}` },
    {
      key: "line_count",
      header: "Lines",
      className: "text-right",
      value: (row) => row.line_count ?? 0,
      render: (row) => (row.line_count ? row.line_count : <span className="text-muted-foreground">{dash}</span>),
    },
    {
      key: "required_by_date",
      header: "Needed by",
      value: (row) => row.required_by_date ?? "",
      render: (row) => {
        const late =
          row.required_by_date !== null &&
          row.status !== "Issued" &&
          row.required_by_date < new Date().toISOString().slice(0, 10)

        return (
          <span className={cn("whitespace-nowrap", late && "font-semibold text-rose-600")}>
            {shortDate(row.required_by_date)}
          </span>
        )
      },
    },
    { key: "requested_by", header: "Raised by", render: (row) => row.requested_by ?? dash },
    {
      key: "requested_at",
      header: "Raised",
      value: (row) => row.requested_at ?? "",
      render: (row) => shortDate(row.requested_at),
    },
    { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
    {
      key: "remarks",
      header: "What was asked for",
      sortable: false,
      render: (row) => <span className="text-muted-foreground">{row.remarks ?? dash}</span>,
    },
  ]

  if (requisitions.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={`${floorLabel[stage]} Store Requisition`} />
        <LoadingState />
      </div>
    )
  }

  const rows = requisitions.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${floorLabel[stage]} Store Requisition`}
        actions={
          !canWrite("production") ? null : (
            <Button
              type="button"
              onClick={() => {
                form.reset(emptyRequisition)
                setOpen(true)
              }}
            >
              <Plus />
              Ask the store
            </Button>
          )
        }
      />

      {requisitions.error ? (
        <EmptyState
          title="The requisitions could not be read"
          description={messageOf(requisitions.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been asked for"
          description="A requisition tells the store what this floor needs and against which order. What it gives back appears on the issuance log."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by requisition or order"
          emptyMessage="No requisition matches that."
          toolbar={
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ClipboardList className="size-3.5" />
              {rows.filter((row) => row.status !== "Issued").length} still open
            </span>
          }
        />
      )}

      <RecordFormModal
        open={open}
        title={`Ask the store — ${floorLabel[stage].toLowerCase()}`}
        description="The store picks against an order. What it issues comes back on the issuance log, where this floor can see it."
        fields={fields}
        register={form.register}
        busy={creating.isLoading}
        submitLabel="Raise it"
        maxWidthClassName="max-w-xl"
        onClose={() => setOpen(false)}
        onReset={() => form.reset(emptyRequisition)}
        onSubmit={form.handleSubmit(async (values) => {
          const result = await create({
            po_id: Number(values.po_id),
            stage,
            ...(values.required_by_date ? { required_by_date: values.required_by_date } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The requisition was not raised."))
            return
          }

          toast.success("Raised. The store can see it.")
          setOpen(false)
          form.reset(emptyRequisition)
        })}
      />
    </div>
  )
}
