import { AlertTriangle, CalendarDays, Cog, Factory, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import {
  useAllocateCapacityMutation,
  useGetCapacityPoolQuery,
  useGetCapacityPoolsQuery,
  useGetCapacityTotalsQuery,
  useGetMachinesQuery,
  useGetMerchandiseOrdersQuery,
  useGetReferenceDataQuery,
  useOpenCapacityMonthMutation,
  useReviseCapacityMonthMutation,
  useSetAllocationStatusMutation,
  type CapacityLoad,
  type CapacityPoolDetail,
  type CapacityPoolRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * Gauge-wise machine-minute planning.
 *
 * A planner asks one question — can we take this order in March? — and the
 * answer is a pool of minutes for one gauge at one unit in one month, less what
 * is already promised to other orders and to pre-bookings.
 *
 * Capacity is planned per gauge because a machine serves one gauge and cannot
 * be re-pointed: twenty free machines at 12 gauge are no help to an order that
 * needs 7.
 *
 * **Free minutes may be negative**, and the screen says so rather than hiding
 * it. The ordinary way a month becomes overbooked is not a greedy booking at
 * all — it is booked comfortably, two machines go into maintenance, the pool
 * halves, and the bookings stay where they are.
 */

const loadTone: Record<CapacityLoad, string> = {
  Empty: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Open: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Tight: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Full: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  Overbooked: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}

const loadOrder: CapacityLoad[] = ["Overbooked", "Full", "Tight", "Open", "Empty"]

/** Minutes are how the floor thinks; hours are how a plan is discussed. */
function hours(minutes: number) {
  return `${Math.round(minutes / 60).toLocaleString("en-US")} h`
}

function monthLabel(value: string | null) {
  if (!value) return dash

  const parsed = new Date(value)

  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleDateString("en-GB", { month: "short", year: "numeric" })
}

type MonthForm = {
  unit_id: string
  gauge_id: string
  capacity_month: string
  working_days: string
  shifts_per_day: string
  minutes_per_shift: string
  efficiency_pct: string
  machine_count: string
}

type BookForm = {
  po_id: string
  allocated_qty: string
  sam_minutes: string
  planned_start_date: string
  planned_end_date: string
}

export function CapacityPlanningPage() {
  /**
   * Management holds capacity read-only — it is looked at, not set.
   * Offering a button the server refuses teaches that from an error message
   * rather than from the screen.
   *
   * This decides what to draw, never what is allowed. The server decides that
   * on every request, from the same grant.
   */
  const { canWrite } = useAuth()

  const [params, setParams] = useSearchParams()
  const selectedId = params.get("month") ? Number(params.get("month")) : null

  const pools = useGetCapacityPoolsQuery(undefined)
  const totals = useGetCapacityTotalsQuery(undefined)
  const machines = useGetMachinesQuery(undefined)
  const reference = useGetReferenceDataQuery("gauges")
  const orders = useGetMerchandiseOrdersQuery(undefined)
  const detail = useGetCapacityPoolQuery(selectedId as number, { skip: selectedId === null })

  const [openMonth, opening] = useOpenCapacityMonthMutation()
  const [revise, revising] = useReviseCapacityMonthMutation()
  const [allocate, allocating] = useAllocateCapacityMutation()
  const [setStatus] = useSetAllocationStatusMutation()

  const [monthFormShown, setMonthFormShown] = useState(false)
  const [reviseFor, setReviseFor] = useState<CapacityPoolRow | null>(null)
  const [bookFor, setBookFor] = useState<CapacityPoolDetail | null>(null)

  const monthForm = useForm<MonthForm>()
  const reviseForm = useForm<Omit<MonthForm, "unit_id" | "gauge_id" | "capacity_month">>()
  const bookForm = useForm<BookForm>()

  const rows = useMemo(() => pools.data ?? [], [pools.data])
  const gauges = useMemo(() => reference.data?.gauges ?? [], [reference.data])
  const figures = totals.data

  // The units a machine is actually recorded at — a pool for a unit with no
  // machines has no minutes in it, and the server refuses one.
  const units = useMemo(() => {
    const seen = new Map<number, string>()

    for (const machine of machines.data ?? []) {
      if (machine.unit_id) seen.set(machine.unit_id, machine.unit ?? String(machine.unit_id))
    }

    return [...seen.entries()].map(([id, code]) => ({ id, code }))
  }, [machines.data])

  const monthFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "unit_id",
        label: "Unit",
        type: "select",
        required: true,
        section: "Which pool",
        options: units.map((unit) => ({ label: unit.code, value: String(unit.id) })),
      },
      {
        name: "gauge_id",
        label: "Gauge",
        type: "select",
        required: true,
        section: "Which pool",
        hint: "A machine serves one gauge, so each gauge has its own month.",
        options: gauges.map((gauge) => ({
          label: gauge.code ?? String(gauge.id),
          value: String(gauge.id),
        })),
      },
      { name: "capacity_month", label: "Month", type: "date", required: true, section: "Which pool" },
      {
        name: "machine_count",
        label: "Machines",
        type: "number",
        section: "What it holds",
        hint: "Left blank, the running machines of that gauge at that unit are counted.",
      },
      { name: "working_days", label: "Working days", type: "number", section: "What it holds" },
      { name: "shifts_per_day", label: "Shifts a day", type: "number", section: "What it holds" },
      { name: "minutes_per_shift", label: "Minutes a shift", type: "number", section: "What it holds" },
      {
        name: "efficiency_pct",
        label: "Efficiency %",
        type: "number",
        section: "What it holds",
        hint: "The gap between what the machines could do and what can honestly be promised.",
      },
    ],
    [gauges, units]
  )

  const columns: DataTableColumn<CapacityPoolRow>[] = [
    {
      key: "month",
      header: "Month",
      value: (row) => row.month ?? "",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ month: String(row.id) })}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {monthLabel(row.month)}
        </button>
      ),
    },
    { key: "gauge", header: "Gauge", render: (row) => row.gauge ?? dash },
    { key: "unit", header: "Unit", render: (row) => row.unit ?? dash },
    {
      key: "machine_count",
      header: "Machines",
      className: "text-right",
      value: (row) => row.machine_count,
    },
    {
      key: "available_minutes",
      header: "Available",
      className: "text-right",
      value: (row) => row.available_minutes,
      render: (row) => <span className="tabular-nums">{hours(row.available_minutes)}</span>,
    },
    {
      key: "booked_minutes",
      header: "Booked",
      className: "text-right",
      value: (row) => row.booked_minutes,
      render: (row) => <span className="tabular-nums">{hours(row.booked_minutes)}</span>,
    },
    {
      key: "free_minutes",
      header: "Free",
      className: "text-right",
      value: (row) => row.free_minutes,
      render: (row) => (
        <span
          className={cn(
            "tabular-nums",
            row.free_minutes < 0 ? "font-semibold text-rose-600" : "text-emerald-600"
          )}
        >
          {hours(row.free_minutes)}
        </span>
      ),
    },
    {
      key: "utilisation_pct",
      header: "Load",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            loadTone[row.load]
          )}
        >
          {row.utilisation_pct.toFixed(0)}% · {row.load}
        </span>
      ),
    },
    {
      key: "holding_count",
      header: "Orders",
      className: "text-right",
      value: (row) => row.holding_count ?? 0,
      render: (row) => row.holding_count ?? dash,
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            reviseForm.reset({
              machine_count: String(row.machine_count),
              working_days: String(row.working_days),
              shifts_per_day: String(row.shifts_per_day),
              minutes_per_shift: String(row.minutes_per_shift),
              efficiency_pct: String(row.efficiency_pct),
            })
            setReviseFor(row)
          }}
        >
          Revise
        </Button>
      ),
    },
  ]

  if (pools.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Capacity Planning" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Capacity Planning"
        actions={
          !canWrite("capacity") ? null : (
          <Button
            type="button"
            onClick={() => {
              monthForm.reset({
                unit_id: units[0] ? String(units[0].id) : "",
                gauge_id: "",
                capacity_month: new Date().toISOString().slice(0, 8) + "01",
                working_days: "26",
                shifts_per_day: "1",
                minutes_per_shift: "480",
                efficiency_pct: "85",
                machine_count: "",
              })
              setMonthFormShown(true)
            }}
          >
            <Plus />
            Open a month
          </Button>
          )
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Months planned"
          value={String(figures?.months_planned ?? 0)}
          icon={CalendarDays}
        />
        <MetricCard label="Available" value={hours(figures?.available_minutes ?? 0)} icon={Factory} />
        <MetricCard
          label="Free"
          value={hours(figures?.free_minutes ?? 0)}
          tone={(figures?.free_minutes ?? 0) < 0 ? "danger" : "success"}
        />
        <MetricCard
          label="Machines running"
          value={String(figures?.machines ?? 0)}
          icon={Cog}
        />
      </div>

      {(figures?.overbooked_months ?? 0) > 0 ? (
        <p className="flex items-start gap-2 rounded-2xl bg-rose-100 px-4 py-3 text-sm text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            {figures?.overbooked_months}{" "}
            {figures?.overbooked_months === 1 ? "month has" : "months have"} been promised more
            minutes than they hold. Either the bookings move or the month gains a shift — the
            delivery dates behind them assume time that does not exist.
          </span>
        </p>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          How the months are loaded
        </h2>
        <div className="flex flex-wrap gap-3">
          {loadOrder.map((band) => (
            <div
              key={band}
              className={cn(
                "flex min-w-0 flex-1 flex-col gap-2 rounded-2xl border bg-card p-4",
                (figures?.load?.[band] ?? 0) === 0
                  ? "border-dashed border-border/60"
                  : "border-border/70"
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-sm font-semibold">{band}</p>
                <span
                  className={cn(
                    "shrink-0 text-2xl font-semibold tabular-nums",
                    (figures?.load?.[band] ?? 0) === 0 && "text-muted-foreground/50"
                  )}
                >
                  {figures?.load?.[band] ?? 0}
                </span>
              </div>
              <span
                className={cn(
                  "inline-flex w-fit rounded-full px-2.5 py-1 text-[11px] font-semibold",
                  loadTone[band]
                )}
              >
                months
              </span>
            </div>
          ))}
        </div>
      </section>

      {pools.error ? (
        <EmptyState
          title="The board could not be read"
          description={messageOf(pools.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No month has been planned"
          description="Open a month for a gauge and the machines at that unit give it its minutes. Orders then book against it."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by gauge or unit"
          emptyMessage="No month matches that."
        />
      )}

      {selectedId !== null && detail.data ? (
        <MonthPanel
          pool={detail.data}
          onClose={() => {
            params.delete("month")
            setParams(params)
          }}
          onBook={() => {
            bookForm.reset({
              po_id: "",
              allocated_qty: "",
              sam_minutes: "",
              planned_start_date: "",
              planned_end_date: "",
            })
            setBookFor(detail.data ?? null)
          }}
          onRelease={async (allocationId) => {
            const result = await setStatus({ id: allocationId, status: "Released" })

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "The minutes were not released."))
              return
            }

            toast.success("Released. The minutes are back in the month.")
          }}
        />
      ) : null}

      <RecordFormModal
        open={monthFormShown}
        title="Open a month"
        description="One pool per unit, gauge and month. Its minutes come from the machines, the days and the shifts rather than from a figure typed in."
        fields={monthFields}
        register={monthForm.register}
        busy={opening.isLoading}
        submitLabel="Open it"
        onClose={() => setMonthFormShown(false)}
        onReset={() => monthForm.reset()}
        onSubmit={monthForm.handleSubmit(async (values) => {
          const result = await openMonth({
            unit_id: Number(values.unit_id),
            gauge_id: Number(values.gauge_id),
            capacity_month: values.capacity_month,
            ...(values.machine_count ? { machine_count: Number(values.machine_count) } : {}),
            ...(values.working_days ? { working_days: Number(values.working_days) } : {}),
            ...(values.shifts_per_day ? { shifts_per_day: Number(values.shifts_per_day) } : {}),
            ...(values.minutes_per_shift
              ? { minutes_per_shift: Number(values.minutes_per_shift) }
              : {}),
            ...(values.efficiency_pct ? { efficiency_pct: Number(values.efficiency_pct) } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The month was not opened."))
            return
          }

          toast.success("Opened.")
          setMonthFormShown(false)
        })}
      />

      <RecordFormModal
        open={reviseFor !== null}
        title={reviseFor ? `${reviseFor.gauge} · ${monthLabel(reviseFor.month)}` : "Revise"}
        description="What is already booked stays where it is — which is how a month that was comfortable becomes overbooked without anybody booking anything."
        fields={[
          { name: "machine_count", label: "Machines", type: "number" },
          { name: "working_days", label: "Working days", type: "number" },
          { name: "shifts_per_day", label: "Shifts a day", type: "number" },
          { name: "minutes_per_shift", label: "Minutes a shift", type: "number" },
          { name: "efficiency_pct", label: "Efficiency %", type: "number" },
        ]}
        register={reviseForm.register}
        busy={revising.isLoading}
        submitLabel="Save"
        maxWidthClassName="max-w-xl"
        onClose={() => setReviseFor(null)}
        onReset={() => reviseForm.reset()}
        onSubmit={reviseForm.handleSubmit(async (values) => {
          if (!reviseFor) return

          const result = await revise({
            id: reviseFor.id,
            ...(values.machine_count ? { machine_count: Number(values.machine_count) } : {}),
            ...(values.working_days ? { working_days: Number(values.working_days) } : {}),
            ...(values.shifts_per_day ? { shifts_per_day: Number(values.shifts_per_day) } : {}),
            ...(values.minutes_per_shift
              ? { minutes_per_shift: Number(values.minutes_per_shift) }
              : {}),
            ...(values.efficiency_pct ? { efficiency_pct: Number(values.efficiency_pct) } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The month was not revised."))
            return
          }

          toast.success("Saved.")
          setReviseFor(null)
        })}
      />

      <RecordFormModal
        open={bookFor !== null}
        title={bookFor ? `Book onto ${bookFor.gauge} · ${monthLabel(bookFor.month)}` : "Book"}
        description="Minutes are quantity times the style's standard allowed minutes. A style nobody has measured is refused rather than guessed at."
        fields={[
          {
            name: "po_id",
            label: "Order",
            type: "select",
            required: true,
            options: (orders.data ?? []).map((order) => ({
              label: [order.poNumber, order.buyer, order.style].filter(Boolean).join(" · "),
              value: order.id,
            })),
          },
          { name: "allocated_qty", label: "Garments", type: "number", required: true },
          {
            name: "sam_minutes",
            label: "Minutes per garment",
            type: "number",
            hint: "Left blank, the style's measured figure is used.",
          },
          { name: "planned_start_date", label: "Start", type: "date" },
          { name: "planned_end_date", label: "Finish", type: "date" },
        ]}
        register={bookForm.register}
        busy={allocating.isLoading}
        submitLabel="Book the minutes"
        onClose={() => setBookFor(null)}
        onReset={() => bookForm.reset()}
        onSubmit={bookForm.handleSubmit(async (values) => {
          if (!bookFor) return

          const result = await allocate({
            capacity_id: bookFor.id,
            po_id: Number(values.po_id),
            allocated_qty: Number(values.allocated_qty),
            ...(values.sam_minutes ? { sam_minutes: Number(values.sam_minutes) } : {}),
            ...(values.planned_start_date
              ? { planned_start_date: values.planned_start_date }
              : {}),
            ...(values.planned_end_date ? { planned_end_date: values.planned_end_date } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The minutes were not booked."))
            return
          }

          toast.success("Booked.")
          setBookFor(null)
        })}
      />
    </div>
  )
}

function MonthPanel({
  pool,
  onClose,
  onBook,
  onRelease,
}: {
  pool: CapacityPoolDetail
  onClose: () => void
  onBook: () => void
  onRelease: (allocationId: number) => void
}) {
  return (
    <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <CalendarDays className="size-4" />
          {pool.gauge} · {monthLabel(pool.month)} · {pool.unit}
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              loadTone[pool.load]
            )}
          >
            {pool.load}
          </span>
        </h2>
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={onBook}>
            Book an order
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      <p className="rounded-2xl bg-secondary/60 px-4 py-3 text-sm">
        {pool.machine_count} machines × {pool.working_days} days × {pool.shifts_per_day} shift
        {pool.shifts_per_day === 1 ? "" : "s"} × {pool.minutes_per_shift} min ={" "}
        <span className="tabular-nums">{hours(pool.total_minutes)}</span>, at{" "}
        {pool.efficiency_pct}% efficiency ={" "}
        <span className="font-semibold tabular-nums">{hours(pool.available_minutes)}</span>{" "}
        promisable
      </p>

      {pool.allocations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing is booked onto this month yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="pb-2">Order</th>
                <th className="pb-2">Style</th>
                <th className="pb-2 text-right">Garments</th>
                <th className="pb-2 text-right">Min each</th>
                <th className="pb-2 text-right">Minutes</th>
                <th className="pb-2">Window</th>
                <th className="pb-2">Status</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {pool.allocations.map((allocation) => (
                <tr key={allocation.id} className={cn(!allocation.holding && "opacity-60")}>
                  <td className="py-2">
                    {allocation.po_number ??
                      (allocation.booking_id ? `Pre-booking ${allocation.booking_id}` : dash)}
                  </td>
                  <td className="py-2">{allocation.style_no ?? dash}</td>
                  <td className="py-2 text-right tabular-nums">
                    {qty(allocation.allocated_qty)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{allocation.sam_minutes}</td>
                  <td className="py-2 text-right tabular-nums">
                    {hours(allocation.allocated_minutes)}
                  </td>
                  <td className="py-2 whitespace-nowrap">
                    {shortDate(allocation.planned_start_date)} –{" "}
                    {shortDate(allocation.planned_end_date)}
                  </td>
                  <td className="py-2">{allocation.status}</td>
                  <td className="py-2 text-right">
                    {allocation.holding ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => onRelease(allocation.id)}
                      >
                        Release
                      </Button>
                    ) : null}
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
