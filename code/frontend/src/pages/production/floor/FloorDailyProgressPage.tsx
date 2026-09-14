import { ClipboardList, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import {
  useGetProductionPlansQuery,
  useGetProductionProgressQuery,
  useRecordProductionProgressMutation,
  useUpdateProductionProgressMutation,
  type ProductionProgressRow,
  type ProductionStage,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../../budget/budget-format"
import { qty } from "../../sourcing/sourcing-format"
import { floorLabel, shifts } from "./floor-format"

/**
 * What the floor actually made, shift by shift.
 *
 * One shift is reported once. A second sheet for the same order, day and shift
 * is two answers to one question, and the database refuses it — so a correction
 * is an edit to the sheet that exists rather than another sheet beside it.
 *
 * Good pieces are produced less rejected, worked out by the database. Rework is
 * not taken off: it is output that passed this floor and goes back for a fix,
 * and treating it as a loss would count it twice.
 */

type SheetForm = {
  plan_id: string
  production_date: string
  shift: string
  produced_qty: string
  rejected_qty: string
  rework_qty: string
  manpower_count: string
  machine_hours: string
  remarks: string
}

type EditSheetForm = {
  produced_qty: string
  rejected_qty: string
  rework_qty: string
  manpower_count: string
  machine_hours: string
  remarks: string
}

const emptySheet: SheetForm = {
  plan_id: "",
  production_date: new Date().toISOString().slice(0, 10),
  shift: "A",
  produced_qty: "",
  rejected_qty: "",
  rework_qty: "",
  manpower_count: "",
  machine_hours: "",
  remarks: "",
}

export function FloorDailyProgressPage({ stage }: { stage: ProductionStage }) {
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

  const progress = useGetProductionProgressQuery({ stage })
  const plans = useGetProductionPlansQuery({ stage })

  const [record, recording] = useRecordProductionProgressMutation()
  const [update, updating] = useUpdateProductionProgressMutation()

  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<ProductionProgressRow | null>(null)

  const sheetForm = useForm<SheetForm>({ defaultValues: emptySheet })
  const editForm = useForm<EditSheetForm>()

  const planRows = useMemo(() => plans.data ?? [], [plans.data])
  const rows = useMemo(() => progress.data ?? [], [progress.data])

  const today = new Date().toISOString().slice(0, 10)

  const todayTotals = useMemo(() => {
    const forToday = rows.filter((row) => row.production_date === today)

    return {
      sheets: forToday.length,
      produced: forToday.reduce((total, row) => total + row.produced_qty, 0),
      good: forToday.reduce((total, row) => total + row.good_qty, 0),
      rejected: forToday.reduce((total, row) => total + row.rejected_qty, 0),
    }
  }, [rows, today])

  const planLabel = useMemo(() => {
    const byId = new Map(planRows.map((plan) => [plan.plan_id, plan]))

    return (planId: number | null) => {
      const plan = planId === null ? undefined : byId.get(planId)

      return plan?.po_number ?? null
    }
  }, [planRows])

  const sheetFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "plan_id",
        label: "Against which plan",
        type: "select",
        required: true,
        section: "The shift",
        options: planRows
          .filter((plan) => plan.status !== "Cancelled")
          .map((plan) => ({
            label: `${plan.po_number ?? `#${plan.po_id}`} · ${plan.completion_pct.toFixed(0)}% done`,
            value: String(plan.plan_id),
          })),
        hint: "The order the shift worked on. What it made counts against this plan.",
      },
      { name: "production_date", label: "Date", type: "date", required: true, section: "The shift" },
      {
        name: "shift",
        label: "Shift",
        type: "select",
        section: "The shift",
        options: shifts.map((shift) => ({ label: shift, value: shift })),
        hint: "One shift is reported once. To correct a sheet, edit the one that is there.",
      },
      { name: "produced_qty", label: "Produced", type: "number", required: true, section: "What it made" },
      { name: "rejected_qty", label: "Rejected", type: "number", section: "What it made" },
      {
        name: "rework_qty",
        label: "Rework",
        type: "number",
        section: "What it made",
        hint: "Output that passed this floor and goes back for a fix. Not taken off the good count.",
      },
      { name: "manpower_count", label: "People", type: "number", section: "What it took" },
      { name: "machine_hours", label: "Machine hours", type: "number", section: "What it took" },
      { name: "remarks", label: "Note", type: "textarea", section: "What it took" },
    ],
    [planRows]
  )

  const editFields: ModalFormField[] = [
    { name: "produced_qty", label: "Produced", type: "number" },
    { name: "rejected_qty", label: "Rejected", type: "number" },
    { name: "rework_qty", label: "Rework", type: "number" },
    { name: "manpower_count", label: "People", type: "number" },
    { name: "machine_hours", label: "Machine hours", type: "number" },
    { name: "remarks", label: "Note", type: "textarea" },
  ]

  const columns: DataTableColumn<ProductionProgressRow>[] = [
    {
      key: "production_date",
      header: "Date",
      value: (row) => row.production_date ?? "",
      render: (row) => shortDate(row.production_date),
    },
    { key: "shift", header: "Shift" },
    {
      key: "po_id",
      header: "Order",
      render: (row) => planLabel(row.plan_id) ?? `#${row.po_id}`,
    },
    {
      key: "produced_qty",
      header: "Produced",
      className: "text-right",
      value: (row) => row.produced_qty,
      render: (row) => <span className="tabular-nums">{qty(row.produced_qty)}</span>,
    },
    {
      key: "rejected_qty",
      header: "Rejected",
      className: "text-right",
      value: (row) => row.rejected_qty,
      render: (row) =>
        row.rejected_qty > 0 ? (
          <span className="tabular-nums text-rose-600">{qty(row.rejected_qty)}</span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
    {
      key: "rework_qty",
      header: "Rework",
      className: "text-right",
      value: (row) => row.rework_qty,
      render: (row) =>
        row.rework_qty > 0 ? (
          <span className="tabular-nums text-amber-600">{qty(row.rework_qty)}</span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
    {
      key: "good_qty",
      header: "Good",
      className: "text-right",
      value: (row) => row.good_qty,
      render: (row) => (
        <span className="font-medium tabular-nums text-emerald-600">{qty(row.good_qty)}</span>
      ),
    },
    {
      key: "manpower_count",
      header: "People",
      className: "text-right",
      value: (row) => row.manpower_count ?? 0,
      render: (row) => (row.manpower_count === null ? dash : row.manpower_count),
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
              produced_qty: String(row.produced_qty),
              rejected_qty: String(row.rejected_qty),
              rework_qty: String(row.rework_qty),
              manpower_count: row.manpower_count === null ? "" : String(row.manpower_count),
              machine_hours: row.machine_hours === null ? "" : String(row.machine_hours),
              remarks: row.remarks ?? "",
            })
            setEditing(row)
          }}
        >
          Correct
        </Button>
      ),
    },
  ]

  if (progress.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={`${floorLabel[stage]} Daily Progress`} />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${floorLabel[stage]} Daily Progress`}
        actions={
          !canWrite("production") ? null : (
            <Button
              type="button"
              disabled={planRows.length === 0}
              onClick={() => {
                sheetForm.reset(emptySheet)
                setSheetOpen(true)
              }}
            >
              <Plus />
              Report a shift
            </Button>
          )
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Sheets today" value={String(todayTotals.sheets)} icon={ClipboardList} />
        <MetricCard label="Produced today" value={qty(todayTotals.produced)} />
        <MetricCard label="Good today" value={qty(todayTotals.good)} tone="success" />
        <MetricCard
          label="Rejected today"
          value={qty(todayTotals.rejected)}
          tone={todayTotals.rejected > 0 ? "danger" : "default"}
        />
      </div>

      {progress.error ? (
        <EmptyState
          title="The sheets could not be read"
          description={messageOf(progress.error, "The server did not answer.")}
        />
      ) : planRows.length === 0 ? (
        <EmptyState
          title="Nothing is planned on this floor yet"
          description="A shift is reported against a plan, so put an order on the planning board first."
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No shift has been reported"
          description="What the floor made is recorded here, shift by shift. The planning board's progress follows these sheets."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by order, date or shift"
          emptyMessage="No sheet matches that."
        />
      )}

      <RecordFormModal
        open={sheetOpen}
        title="Report a shift"
        description="One shift is reported once. Good pieces are produced less rejected, worked out by the database rather than typed."
        fields={sheetFields}
        register={sheetForm.register}
        busy={recording.isLoading}
        submitLabel="Record it"
        onClose={() => setSheetOpen(false)}
        onReset={() => sheetForm.reset(emptySheet)}
        onSubmit={sheetForm.handleSubmit(async (values) => {
          const plan = planRows.find((row) => row.plan_id === Number(values.plan_id))

          if (!plan) {
            toast.error("Choose the plan the shift worked against.")
            return
          }

          const result = await record({
            po_id: plan.po_id,
            plan_id: plan.plan_id,
            stage,
            production_date: values.production_date,
            shift: values.shift,
            produced_qty: Number(values.produced_qty),
            ...(values.rejected_qty ? { rejected_qty: Number(values.rejected_qty) } : {}),
            ...(values.rework_qty ? { rework_qty: Number(values.rework_qty) } : {}),
            ...(values.manpower_count ? { manpower_count: Number(values.manpower_count) } : {}),
            ...(values.machine_hours ? { machine_hours: Number(values.machine_hours) } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The sheet was not recorded."))
            return
          }

          toast.success("Recorded. The plan's progress has moved with it.")
          setSheetOpen(false)
          sheetForm.reset(emptySheet)
        })}
      />

      <RecordFormModal
        open={editing !== null}
        title="Correct the sheet"
        description="The shift already has a sheet, so this changes it rather than adding a second."
        fields={editFields}
        register={editForm.register}
        busy={updating.isLoading}
        submitLabel="Save the correction"
        maxWidthClassName="max-w-2xl"
        onClose={() => setEditing(null)}
        onReset={() => editForm.reset()}
        onSubmit={editForm.handleSubmit(async (values) => {
          if (!editing) return

          const result = await update({
            id: editing.progress_id,
            ...(values.produced_qty ? { produced_qty: Number(values.produced_qty) } : {}),
            ...(values.rejected_qty !== "" ? { rejected_qty: Number(values.rejected_qty) } : {}),
            ...(values.rework_qty !== "" ? { rework_qty: Number(values.rework_qty) } : {}),
            ...(values.manpower_count ? { manpower_count: Number(values.manpower_count) } : {}),
            ...(values.machine_hours ? { machine_hours: Number(values.machine_hours) } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The correction was not saved."))
            return
          }

          toast.success("Corrected.")
          setEditing(null)
        })}
      />
    </div>
  )
}
