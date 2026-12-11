import { useEffect, useMemo, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useForm } from "react-hook-form"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { ArrowRight, ClipboardCheck, Pencil } from "lucide-react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetDepartmentOrdersQuery,
  useMoveOrderOnMutation,
  useUpdateDepartmentProgressMutation,
  type DepartmentBlock,
  type DepartmentMaterialSide,
  type DepartmentOrder,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import type { OrderMaterialSide, PurchaseOrder } from "@/types/modules"

/**
 * Each department's block of the PO list, kept from its own page.
 *
 * The PO list shows a Design, a Yarn and a Store block beside every order.
 * Design, Yarn and the Store open their orders here, write their block, and
 * move the order on; the PO list reads what they wrote.
 */

const NAME: Record<DepartmentBlock, string> = { design: "Design", yarn: "Yarn", store: "Store" }

const WITH_US: Record<DepartmentBlock, string> = {
  design: "With Design",
  yarn: "With Yarn",
  store: "With Store",
}

const INSPECTION_OPTIONS: Record<DepartmentBlock, string[]> = {
  design: [],
  yarn: ["Pending", "Accepted", "Partially Accepted", "Rejected", "Hold"],
  store: ["Pending", "Received", "Inspected", "Approved", "Partially Approved", "Rejected"],
}

function messageOf(error: unknown, fallback: string) {
  return (error as { data?: { message?: string } } | undefined)?.data?.message ?? fallback
}

const dash = "—"

function amount(value: number | null | undefined, unit?: string) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return dash
  const shown = Number(value).toLocaleString("en-US", { maximumFractionDigits: 3 })
  return unit ? `${shown} ${unit}` : shown
}

function day(value: string | null | undefined) {
  if (!value) return dash
  const date = new Date(value.slice(0, 10) + "T00:00:00")
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
}

function month(value: string | null | undefined) {
  if (!value) return dash
  const date = new Date(value.slice(0, 10) + "T00:00:00")
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString("en-GB", { month: "short", year: "numeric" })
}

function verdictTone(value: string | null | undefined) {
  if (!value) return "bg-muted text-muted-foreground"
  if (value === "Rejected") return "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200"
  if (value === "Hold" || value === "Pending" || value === "Received")
    return "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200"
  if (value.startsWith("Partially"))
    return "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200"
  return "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200"
}

type ProgressForm = Record<string, string>

function valuesOf(block: DepartmentBlock, order: DepartmentOrder): ProgressForm {
  const text = (value: string | number | null | undefined) =>
    value === null || value === undefined ? "" : String(value)

  if (block === "design") {
    return {
      total_yarn_kg: text(order.design.total_yarn_kg),
      total_fabric_kg: text(order.design.total_fabric_kg),
      total_accessories_qty: text(order.design.total_accessories_qty),
    }
  }

  const side = block === "yarn" ? order.yarn : order.store

  return {
    supplier: text(side?.supplier),
    eta: text(side?.eta).slice(0, 10),
    inspection_status: text(side?.inspection_status),
    inspection_date: text(side?.inspection_date).slice(0, 10),
    received_qty: side && side.received_qty ? String(side.received_qty) : "",
    issued_qty: side && side.issued_qty ? String(side.issued_qty) : "",
    remarks: text(side?.remarks),
  }
}

// Every box is optional: a department writes what it knows when it knows it.
function fieldsOf(block: DepartmentBlock, inspectionOptions: string[]): ModalFormField[] {
  return blockFields(block, inspectionOptions).map((field) => ({ ...field, required: false }))
}

function blockFields(block: DepartmentBlock, inspectionOptions: string[]): ModalFormField[] {
  if (block === "design") {
    return [
      { name: "total_yarn_kg", label: "Total Yarn (kg)", type: "number", step: "any" },
      { name: "total_fabric_kg", label: "Total Fabric (kg)", type: "number", step: "any" },
      { name: "total_accessories_qty", label: "Total Accessories Qty", type: "number", step: "any" },
    ]
  }

  const unit = block === "yarn" ? " (kg)" : ""

  return [
    { name: "supplier", label: "Supplier", placeholder: block === "yarn" ? "Who is spinning it" : "Who is supplying the trims", section: "Supply" },
    { name: "eta", label: "ETA", type: "date", section: "Supply" },
    {
      name: "inspection_status",
      label: "Inspection Status",
      type: "select",
      options: [{ label: "Not inspected", value: "" }, ...inspectionOptions],
      section: "Inspection",
    },
    { name: "inspection_date", label: "Inspection Date", type: "date", section: "Inspection" },
    { name: "received_qty", label: "Received Qty" + unit, type: "number", step: "any", section: "Quantities" },
    {
      name: "issued_qty",
      label: "Issued Qty" + unit,
      type: "number",
      step: "any",
      section: "Quantities",
      hint: "Stock balance is received less issued.",
    },
    { name: "remarks", label: "Remarks", type: "textarea", section: "Note" },
  ]
}

/** The form a department keeps its block of one order in. */
export function DepartmentProgressModal({
  block,
  order,
  inspectionOptions = INSPECTION_OPTIONS[block],
  onClose,
  notice,
}: {
  block: DepartmentBlock
  order: DepartmentOrder | null
  inspectionOptions?: string[]
  onClose: () => void
  notice?: ReactNode
}) {
  const [save, saving] = useUpdateDepartmentProgressMutation()
  const form = useForm<ProgressForm>()

  useEffect(() => {
    if (order) form.reset(valuesOf(block, order))
  }, [block, order, form])

  if (!order) return null

  const fields = fieldsOf(block, inspectionOptions)

  return (
    <RecordFormModal
      open
      title={`${NAME[block]} · ${order.style_no ?? order.po_number}`}
      description={[order.buyer, order.po_number, order.order_qty ? `${amount(order.order_qty)} pcs` : null]
        .filter(Boolean)
        .join(" · ")}
      fields={fields}
      register={form.register}
      onClose={onClose}
      onReset={() => form.reset(valuesOf(block, order))}
      busy={saving.isLoading}
      submitLabel="Save"
      maxWidthClassName="max-w-2xl"
      notice={notice}
      onSubmit={form.handleSubmit(async (values) => {
        const sent: Record<string, string | number | null> = {}
        for (const field of fields) {
          const value = (values[field.name] ?? "").toString().trim()
          sent[field.name] = value === "" ? null : field.type === "number" ? Number(value) : value
        }
        try {
          await save({ poId: order.po_id, block, values: sent }).unwrap()
          toast.success(`${NAME[block]} columns saved for ${order.style_no ?? order.po_number}.`)
          onClose()
        } catch (error) {
          toast.error(messageOf(error, "The server did not save it."))
        }
      })}
    />
  )
}

/** A department's orders, its block of each, and the moves that are its own. */
export function DepartmentOrderBoard({ block }: { block: DepartmentBlock }) {
  const navigate = useNavigate()
  const [scope, setScope] = useState<"with_us" | "all">("with_us")
  const board = useGetDepartmentOrdersQuery({ block, scope })
  const [moveOn, moving] = useMoveOrderOnMutation()
  const [editing, setEditing] = useState<DepartmentOrder | null>(null)

  const orders = useMemo(() => board.data?.orders ?? [], [board.data])
  const canUpdate = board.data?.can_update ?? false

  const columns = useMemo<DataTableColumn<DepartmentOrder>[]>(() => {
    const head: DataTableColumn<DepartmentOrder>[] = [
      { key: "month", header: "Month", render: (row) => month(row.schedule_month), value: (row) => row.schedule_month },
      { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
      {
        key: "style",
        header: "Style",
        render: (row) => (
          <div className="min-w-[8rem]">
            <p className="font-medium">{row.style_no ?? dash}</p>
            <p className="text-xs text-muted-foreground">{row.po_number}</p>
          </div>
        ),
        value: (row) => `${row.style_no ?? ""} ${row.po_number}`,
      },
      { key: "merchandiser", header: "Merchandiser", render: (row) => row.merchandiser ?? dash },
      {
        key: "qty",
        header: "Qty",
        className: "text-right tabular-nums",
        render: (row) => amount(row.order_qty),
        value: (row) => row.order_qty,
      },
      { key: "ccd", header: "CCD", render: (row) => day(row.ccd ?? row.delivery_date), value: (row) => row.ccd ?? row.delivery_date },
    ]

    const sideColumns = (side: "yarn" | "store"): DataTableColumn<DepartmentOrder>[] => {
      const unit = side === "yarn" ? "kg" : undefined
      return [
        {
          key: "required",
          header: side === "yarn" ? "Required (kg)" : "Required Qty",
          className: "text-right tabular-nums",
          render: (row) =>
            amount(side === "yarn" ? row.design.total_yarn_kg : row.design.total_accessories_qty, unit),
        },
        { key: "supplier", header: "Supplier", render: (row) => row[side]?.supplier ?? dash },
        { key: "eta", header: "ETA", render: (row) => day(row[side]?.eta), value: (row) => row[side]?.eta },
        {
          key: "inspection",
          header: "Inspection",
          render: (row) => (
            <div className="flex flex-col gap-0.5">
              <span
                className={cn(
                  "w-fit rounded-full px-2 py-0.5 text-[11px] font-medium",
                  verdictTone(row[side]?.inspection_status)
                )}
              >
                {row[side]?.inspection_status ?? "Not inspected"}
              </span>
              {row[side]?.inspection_date ? (
                <span className="text-[11px] text-muted-foreground">{day(row[side]?.inspection_date)}</span>
              ) : null}
            </div>
          ),
          value: (row) => row[side]?.inspection_status,
        },
        {
          key: "received",
          header: "Received",
          className: "text-right tabular-nums",
          render: (row) => amount(row[side]?.received_qty, unit),
          value: (row) => row[side]?.received_qty,
        },
        {
          key: "issued",
          header: "Issued",
          className: "text-right tabular-nums",
          render: (row) => amount(row[side]?.issued_qty, unit),
          value: (row) => row[side]?.issued_qty,
        },
        {
          key: "balance",
          header: "Balance",
          className: "text-right tabular-nums font-medium",
          render: (row) => amount(row[side]?.stock_balance, unit),
          value: (row) => row[side]?.stock_balance,
        },
      ]
    }

    const designColumns: DataTableColumn<DepartmentOrder>[] = [
      {
        key: "sheet",
        header: "Consumption Sheet",
        render: (row) =>
          row.design.sheet_status ? (
            <button
              type="button"
              className="text-xs font-medium text-primary underline-offset-2 hover:underline"
              onClick={() => navigate("/design/request-consumption")}
            >
              {row.design.sheet_status === "Draft" ? "To fill in" : row.design.sheet_status}
            </button>
          ) : (
            dash
          ),
        value: (row) => row.design.sheet_status,
      },
      {
        key: "yarnKg",
        header: "Total Yarn (kg)",
        className: "text-right tabular-nums",
        render: (row) => amount(row.design.total_yarn_kg),
        value: (row) => row.design.total_yarn_kg,
      },
      {
        key: "fabricKg",
        header: "Total Fabric (kg)",
        className: "text-right tabular-nums",
        render: (row) => amount(row.design.total_fabric_kg),
        value: (row) => row.design.total_fabric_kg,
      },
      {
        key: "accessories",
        header: "Total Accessories",
        className: "text-right tabular-nums",
        render: (row) => amount(row.design.total_accessories_qty),
        value: (row) => row.design.total_accessories_qty,
      },
    ]

    const tail: DataTableColumn<DepartmentOrder>[] = [
      {
        key: "status",
        header: "Status",
        render: (row) => (
          <div className="flex flex-col gap-0.5">
            <span className="w-fit rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
              {row.status.label ?? dash}
            </span>
            {row.updated_by ? (
              <span className="text-[11px] text-muted-foreground">
                by {row.updated_by} {row.updated_at ? day(row.updated_at) : ""}
              </span>
            ) : null}
          </div>
        ),
        value: (row) => row.status.label,
      },
      {
        key: "action",
        header: "Action",
        sortable: false,
        stickyClassName: "sticky right-0 border-l border-border bg-card",
        render: (row) => (
          <div className="flex flex-wrap items-center gap-1.5">
            {canUpdate ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 rounded-lg px-2 text-[11px]"
                onClick={() => setEditing(row)}
              >
                <Pencil className="size-3.5" />
                Update
              </Button>
            ) : null}
            {row.next_moves.map((move) => (
              <Button
                key={move.status_code}
                type="button"
                size="sm"
                className="h-7 rounded-lg px-2 text-[11px]"
                disabled={moving.isLoading}
                onClick={async () => {
                  try {
                    await moveOn({ poId: row.po_id, toStatus: move.status_code }).unwrap()
                    toast.success(`${row.style_no ?? row.po_number}: ${move.status_label}`)
                  } catch (error) {
                    toast.error(messageOf(error, "The order could not be moved."))
                  }
                }}
              >
                {move.status_label}
                <ArrowRight className="size-3.5" />
              </Button>
            ))}
          </div>
        ),
      },
    ]

    return [
      ...head,
      ...(block === "design" ? designColumns : sideColumns(block)),
      ...tail,
    ]
  }, [block, canUpdate, moveOn, moving.isLoading, navigate])

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{NAME[block]} columns of the PO list</h2>
          <p className="text-sm text-muted-foreground">
            What you save here is what merchandising and the GM see in the {NAME[block]} block of the PO list.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" role="tablist">
          {(["with_us", "all"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={scope === key}
              onClick={() => setScope(key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition",
                scope === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {key === "with_us" ? WITH_US[block] : "All open orders"}
              <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                {board.data?.counts[key] ?? "…"}
              </span>
            </button>
          ))}
        </div>
      </div>

      {board.isLoading ? (
        <LoadingState />
      ) : board.isError ? (
        <EmptyState title="Could not load the orders" description={messageOf(board.error, "The server did not answer.")} />
      ) : (
        <DataTable
          columns={columns}
          data={orders}
          compact
          searchPlaceholder="Search PO, style, buyer, merchandiser"
          emptyMessage={
            scope === "with_us"
              ? `No order is with ${NAME[block]} right now. "All open orders" shows the rest.`
              : "No open orders."
          }
        />
      )}

      <DepartmentProgressModal
        block={block}
        order={editing}
        inspectionOptions={board.data?.inspection_options ?? INSPECTION_OPTIONS[block]}
        onClose={() => setEditing(null)}
      />
    </section>
  )
}

/**
 * The same form from the PO list, for whoever may keep more than one block —
 * Admin and the GM — with the block chosen at the top.
 */
export function DepartmentUpdateButton({
  order,
  blocks,
  className,
}: {
  order: PurchaseOrder
  blocks: DepartmentBlock[]
  className?: string
}) {
  const [block, setBlock] = useState<DepartmentBlock | null>(null)

  if (blocks.length === 0) return null

  const side = (from?: OrderMaterialSide): DepartmentMaterialSide | null =>
    from
      ? {
          supplier: from.supplier,
          eta: from.eta,
          inspection_status: from.inspectionStatus,
          inspection_date: from.inspectionDate,
          received_qty: from.receivedQty,
          issued_qty: from.issuedQty,
          stock_balance: from.stockBalance,
          remarks: from.remarks ?? null,
        }
      : null

  const asDepartmentOrder: DepartmentOrder = {
    po_id: Number(order.id),
    po_number: order.poNumber,
    buyer: order.buyer || null,
    style_no: order.styleNo || null,
    style_name: null,
    item: null,
    order_qty: order.quantity ?? null,
    ccd: null,
    delivery_date: null,
    schedule_month: null,
    merchandiser: null,
    status: { code: null, label: order.status ?? null },
    design: {
      total_yarn_kg: order.totalYarnKg ?? null,
      total_fabric_kg: order.totalFabricKg ?? null,
      total_accessories_qty: order.totalAccessoriesQty ?? null,
      sheet_id: order.consumptionSheet?.id ?? null,
      sheet_status: order.consumptionSheet?.status ?? null,
    },
    yarn: side(order.materials?.yarn),
    store: side(order.materials?.accessories),
    updated_by: null,
    updated_at: null,
    can_update: true,
    next_moves: [],
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn(
          "h-7 rounded-lg border-violet-200 bg-violet-50 px-2 text-[11px] text-violet-800 hover:bg-violet-100 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200",
          className
        )}
        onClick={() => setBlock(blocks[0])}
        title="Update the Design, Yarn and Store columns"
      >
        <ClipboardCheck className="size-3.5" />
        <span>Update</span>
      </Button>
      {/* Drawn on the page, not inside the table cell, so the table's sticky header stays beneath it. */}
      {block ? createPortal(
        <DepartmentProgressModal
          key={block}
          block={block}
          order={asDepartmentOrder}
          onClose={() => setBlock(null)}
          notice={
            blocks.length > 1 ? (
              <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" role="tablist">
                {blocks.map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={block === key}
                    onClick={() => setBlock(key)}
                    className={cn(
                      "rounded-md px-3 py-1 text-xs font-medium transition",
                      block === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {NAME[key]}
                  </button>
                ))}
              </div>
            ) : null
          }
        />,
        document.body
      ) : null}
    </>
  )
}
