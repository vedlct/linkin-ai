import { CalendarDays, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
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
  useCreateProductionPlanMutation,
  useGetMerchandiseOrdersQuery,
  useGetProductionPlansQuery,
  useUpdateProductionPlanMutation,
  type ProductionPlanRow,
  type ProductionStage,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../../budget/budget-format"
import { qty } from "../../sourcing/sourcing-format"
import { completionTone, floorLabel, planStatusTone } from "./floor-format"

/**
 * What a floor intends to make, and how far it has got.
 *
 * One plan per order per floor — a rule of the database — so the board is a
 * list of orders, not a list of attempts at them. The produced figure and the
 * completion percentage are not typed and cannot be: a trigger keeps both from
 * the shifts recorded against the plan, which is what stops a board that says
 * ninety per cent while the daily sheets say half.
 */

type PlanForm = {
  po_id: string
  planned_qty: string
  planned_start_date: string
  planned_end_date: string
  machine_allocation: string
  remarks: string
}

type EditForm = {
  planned_qty: string
  planned_start_date: string
  planned_end_date: string
  machine_allocation: string
  status: string
  remarks: string
}

const emptyPlan: PlanForm = {
  po_id: "",
  planned_qty: "",
  planned_start_date: new Date().toISOString().slice(0, 10),
  planned_end_date: "",
  machine_allocation: "",
  remarks: "",
}

export function FloorPlanningPage({ stage }: { stage: ProductionStage }) {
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

  const plans = useGetProductionPlansQuery({ stage })
  const orders = useGetMerchandiseOrdersQuery(undefined)

  const [create, creating] = useCreateProductionPlanMutation()
  const [update, updating] = useUpdateProductionPlanMutation()

  const [planOpen, setPlanOpen] = useState(false)
  const [editing, setEditing] = useState<ProductionPlanRow | null>(null)

  const planForm = useForm<PlanForm>({ defaultValues: emptyPlan })
  const editForm = useForm<EditForm>()

  // One plan per order per floor, so an order already on the board is not
  // offered again — the server would refuse it, and offering it invites the
  // refusal.
  const planned = useMemo(
    () => new Set((plans.data ?? []).map((plan) => plan.po_id)),
    [plans.data]
  )

  const plannable = useMemo(
    () => (orders.data ?? []).filter((order) => !planned.has(Number(order.id))),
    [orders.data, planned]
  )

  const createFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "po_id",
        label: "Order",
        type: "select",
        required: true,
        options: plannable.map((order) => ({
          label: [order.poNumber, order.buyer, order.style].filter(Boolean).join(" · "),
          value: order.id,
        })),
        hint: "Orders already on this floor's board are left out — one plan per order per floor.",
      },
      {
        name: "planned_qty",
        label: `Planned quantity`,
        type: "number",
        required: true,
      },
      { name: "planned_start_date", label: "Start", type: "date" },
      { name: "planned_end_date", label: "Finish", type: "date" },
      {
        name: "machine_allocation",
        label: stage === "Knitting" ? "Machines / lines" : "Lines",
        placeholder: stage === "Knitting" ? "12g × 8" : "Line 5, Line 6",
      },
      { name: "remarks", label: "Note", type: "textarea" },
    ],
    [plannable, stage]
  )

  const editFields: ModalFormField[] = [
    { name: "planned_qty", label: "Planned quantity", type: "number" },
    { name: "planned_start_date", label: "Start", type: "date" },
    { name: "planned_end_date", label: "Finish", type: "date" },
    { name: "machine_allocation", label: "Machines / lines" },
    {
      name: "status",
      label: "Status",
      type: "select",
      options: [
        { label: "Planned", value: "Planned" },
        { label: "In Progress", value: "In Progress" },
        { label: "On Hold", value: "On Hold" },
        { label: "Completed", value: "Completed" },
        { label: "Cancelled", value: "Cancelled" },
      ],
    },
    { name: "remarks", label: "Note", type: "textarea" },
  ]

  const columns: DataTableColumn<ProductionPlanRow>[] = [
    { key: "po_number", header: "Order", render: (row) => row.po_number ?? `#${row.po_id}` },
    {
      key: "planned_qty",
      header: "Planned",
      className: "text-right",
      value: (row) => row.planned_qty,
      render: (row) => <span className="tabular-nums">{qty(row.planned_qty)}</span>,
    },
    {
      key: "produced_qty",
      header: "Made",
      className: "text-right",
      value: (row) => row.produced_qty,
      render: (row) => <span className="tabular-nums">{qty(row.produced_qty)}</span>,
    },
    {
      key: "completion_pct",
      header: "Done",
      className: "text-right",
      value: (row) => row.completion_pct,
      render: (row) => (
        <span className={cn("tabular-nums font-medium", completionTone(row.completion_pct))}>
          {row.completion_pct.toFixed(0)}%
        </span>
      ),
    },
    {
      key: "planned_start_date",
      header: "Start",
      value: (row) => row.planned_start_date ?? "",
      render: (row) => shortDate(row.planned_start_date),
    },
    {
      key: "planned_end_date",
      header: "Finish",
      value: (row) => row.planned_end_date ?? "",
      render: (row) => shortDate(row.planned_end_date),
    },
    {
      key: "machine_allocation",
      header: "On",
      render: (row) => row.machine_allocation ?? dash,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            planStatusTone[row.status] ?? planStatusTone.Planned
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
      render: (row) =>
        !canWrite("production") ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            editForm.reset({
              planned_qty: String(row.planned_qty),
              planned_start_date: row.planned_start_date ?? "",
              planned_end_date: row.planned_end_date ?? "",
              machine_allocation: row.machine_allocation ?? "",
              status: row.status,
              remarks: row.remarks ?? "",
            })
            setEditing(row)
          }}
        >
          Edit
        </Button>
      ),
    },
  ]

  if (plans.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={`${floorLabel[stage]} Planning`} />
        <LoadingState />
      </div>
    )
  }

  const rows = plans.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${floorLabel[stage]} Planning`}
        actions={
          !canWrite("production") ? null : (
            <Button
              type="button"
              onClick={() => {
                planForm.reset(emptyPlan)
                setPlanOpen(true)
              }}
            >
              <Plus />
              Plan an order
            </Button>
          )
        }
      />

      {plans.error ? (
        <EmptyState
          title="The board could not be read"
          description={messageOf(plans.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={`Nothing is planned on ${floorLabel[stage].toLowerCase()}`}
          description="Plan an order and the day's sheets book against it. How much has been made is worked out from those, not typed here."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by order"
          emptyMessage="No plan matches that."
          toolbar={
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarDays className="size-3.5" />
              {rows.length} on the board
            </span>
          }
        />
      )}

      <RecordFormModal
        open={planOpen}
        title={`Plan an order on ${floorLabel[stage].toLowerCase()}`}
        description="One plan per order per floor. What gets made against it is recorded on the daily sheets."
        fields={createFields}
        register={planForm.register}
        busy={creating.isLoading}
        submitLabel="Put it on the board"
        onClose={() => setPlanOpen(false)}
        onReset={() => planForm.reset(emptyPlan)}
        onSubmit={planForm.handleSubmit(async (values) => {
          const result = await create({
            po_id: Number(values.po_id),
            stage,
            planned_qty: Number(values.planned_qty),
            ...(values.planned_start_date ? { planned_start_date: values.planned_start_date } : {}),
            ...(values.planned_end_date ? { planned_end_date: values.planned_end_date } : {}),
            ...(values.machine_allocation ? { machine_allocation: values.machine_allocation } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The plan was not created."))
            return
          }

          toast.success("On the board.")
          setPlanOpen(false)
          planForm.reset(emptyPlan)
        })}
      />

      <RecordFormModal
        open={editing !== null}
        title={editing ? `Plan for ${editing.po_number ?? `#${editing.po_id}`}` : "Plan"}
        description="What has been made against this plan follows the daily sheets and is not edited here."
        fields={editFields}
        register={editForm.register}
        busy={updating.isLoading}
        submitLabel="Save"
        maxWidthClassName="max-w-2xl"
        onClose={() => setEditing(null)}
        onReset={() => editForm.reset()}
        onSubmit={editForm.handleSubmit(async (values) => {
          if (!editing) return

          const result = await update({
            id: editing.plan_id,
            ...(values.planned_qty ? { planned_qty: Number(values.planned_qty) } : {}),
            ...(values.planned_start_date ? { planned_start_date: values.planned_start_date } : {}),
            ...(values.planned_end_date ? { planned_end_date: values.planned_end_date } : {}),
            ...(values.machine_allocation ? { machine_allocation: values.machine_allocation } : {}),
            ...(values.status ? { status: values.status } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The plan was not saved."))
            return
          }

          toast.success("Saved.")
          setEditing(null)
        })}
      />
    </div>
  )
}
