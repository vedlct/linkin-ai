import { CalendarClock, Link2, Plus, Trash2 } from "lucide-react"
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
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCancelPreBookingMutation,
  useCreatePreBookingMutation,
  useGetMerchandiseOrdersQuery,
  useGetPreBookingQuery,
  useGetPreBookingTotalsQuery,
  useGetPreBookingsQuery,
  useGetReferenceDataQuery,
  useLinkOrderToBookingMutation,
  useUnlinkOrderFromBookingMutation,
  useUpdatePreBookingMutation,
  type BookingConversion,
  type PreBookingDetail,
  type PreBookingRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * Capacity promised to a buyer before firm orders exist.
 *
 * "Roughly twelve thousand pieces in March." It is not a sample round and does
 * not replace one — a sample asks whether the garment is acceptable and says
 * nothing about how much will be ordered. Four management reports measure
 * against what is recorded here.
 *
 * **Two quantities, deliberately not one.** What somebody declared the buyer
 * would confirm, and what the orders actually linked to the booking come to.
 * They are allowed to disagree, the gap is shown, and nothing on this screen
 * overwrites one with the other — a booking whose figures disagree is exactly
 * the row the variance report is opened for.
 */

const conversionTone: Record<BookingConversion, string> = {
  Open: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  "Part Converted": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Converted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Over Converted": "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
  "No Quantity": "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}

function monthLabel(value: string | null) {
  if (!value) return dash

  const parsed = new Date(value)

  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleDateString("en-GB", { month: "short", year: "numeric" })
}

type BookingForm = {
  buyer_id: string
  booking_month: string
  booking_qty: string
  booking_no: string
  style_id: string
  season_id: string
  gauge_id: string
  costing_minutes: string
  inspection_date: string
  remarks: string
}

const emptyBooking: BookingForm = {
  buyer_id: "",
  booking_month: new Date().toISOString().slice(0, 8) + "01",
  booking_qty: "",
  booking_no: "",
  style_id: "",
  season_id: "",
  gauge_id: "",
  costing_minutes: "",
  inspection_date: "",
  remarks: "",
}

export function PreBookingPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("booking") ? Number(params.get("booking")) : null

  const bookings = useGetPreBookingsQuery(undefined)
  const totals = useGetPreBookingTotalsQuery(undefined)
  const reference = useGetReferenceDataQuery("buyers,styles,seasons,gauges")
  const detail = useGetPreBookingQuery(selectedId as number, { skip: selectedId === null })
  const orders = useGetMerchandiseOrdersQuery(undefined)

  const [create, creating] = useCreatePreBookingMutation()
  const [update, updating] = useUpdatePreBookingMutation()
  const [link, linking] = useLinkOrderToBookingMutation()
  const [unlink] = useUnlinkOrderFromBookingMutation()
  const [cancel] = useCancelPreBookingMutation()

  const [bookingFormShown, setBookingFormShown] = useState(false)
  const [declareFor, setDeclareFor] = useState<PreBookingRow | null>(null)
  const [linkFor, setLinkFor] = useState<PreBookingDetail | null>(null)

  const bookingForm = useForm<BookingForm>({ defaultValues: emptyBooking })
  const declareForm = useForm<{ confirmed_qty: string }>()
  const linkForm = useForm<{ po_id: string; applied_qty: string }>()

  const rows = useMemo(() => bookings.data ?? [], [bookings.data])
  const buyers = useMemo(() => reference.data?.buyers ?? [], [reference.data])
  const styles = useMemo(() => reference.data?.styles ?? [], [reference.data])
  const seasons = useMemo(() => reference.data?.seasons ?? [], [reference.data])
  const gauges = useMemo(() => reference.data?.gauges ?? [], [reference.data])
  const figures = totals.data

  const bookingFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "buyer_id",
        label: "Buyer",
        type: "select",
        required: true,
        section: "The promise",
        options: buyers.map((buyer) => ({
          label: buyer.name ?? String(buyer.id),
          value: String(buyer.id),
        })),
      },
      {
        name: "booking_month",
        label: "Month",
        type: "date",
        required: true,
        section: "The promise",
        hint: "Any day in the month; it is recorded against the month itself.",
      },
      { name: "booking_qty", label: "Quantity", type: "number", required: true, section: "The promise" },
      { name: "booking_no", label: "Booking number", section: "The promise" },
      {
        name: "style_id",
        label: "Style",
        type: "select",
        section: "What it is for",
        hint: "Optional — a booking is often made before the style is settled.",
        options: [
          { label: "—", value: "" },
          ...styles.map((style) => ({
            label: [style.code, style.name].filter(Boolean).join(" · "),
            value: String(style.id),
          })),
        ],
      },
      {
        name: "season_id",
        label: "Season",
        type: "select",
        section: "What it is for",
        options: [
          { label: "—", value: "" },
          ...seasons.map((season) => ({
            label: season.code ?? String(season.id),
            value: String(season.id),
          })),
        ],
      },
      {
        name: "gauge_id",
        label: "Gauge",
        type: "select",
        section: "What it is for",
        hint: "The GG column on the pre-booking sheet.",
        options: [
          { label: "—", value: "" },
          ...gauges.map((gauge) => ({
            label: gauge.code ?? String(gauge.id),
            value: String(gauge.id),
          })),
        ],
      },
      {
        name: "costing_minutes",
        label: "Costing minutes per piece",
        type: "number",
        section: "What it is for",
        hint: "Without it the booking holds no machine time on the production dashboard.",
      },
      { name: "inspection_date", label: "Inspection date", type: "date", section: "What it is for" },
      { name: "remarks", label: "Note", type: "textarea", section: "What it is for" },
    ],
    [buyers, gauges, seasons, styles]
  )

  const columns: DataTableColumn<PreBookingRow>[] = [
    {
      key: "booking_month",
      header: "Month",
      value: (row) => row.booking_month ?? "",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ booking: String(row.id) })}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {monthLabel(row.booking_month)}
        </button>
      ),
    },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
    { key: "style_no", header: "Style", render: (row) => row.style_no ?? dash },
    { key: "gauge", header: "GG", render: (row) => row.gauge ?? dash },
    {
      key: "booking_qty",
      header: "Booked",
      className: "text-right",
      value: (row) => row.booking_qty,
      render: (row) => <span className="tabular-nums">{qty(row.booking_qty)}</span>,
    },
    {
      key: "declared_confirmed_qty",
      header: "Declared",
      className: "text-right",
      value: (row) => row.declared_confirmed_qty,
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">
          {qty(row.declared_confirmed_qty)}
        </span>
      ),
    },
    {
      key: "linked_qty",
      header: "Ordered",
      className: "text-right",
      value: (row) => row.linked_qty,
      render: (row) => (
        <span className="font-medium tabular-nums">{qty(row.linked_qty)}</span>
      ),
    },
    {
      key: "reconciliation_gap",
      header: "Gap",
      className: "text-right",
      value: (row) => Math.abs(row.reconciliation_gap),
      render: (row) =>
        Math.abs(row.reconciliation_gap) < 0.01 ? (
          <span className="text-muted-foreground">{dash}</span>
        ) : (
          <span className="font-semibold tabular-nums text-amber-600">
            {qty(row.reconciliation_gap)}
          </span>
        ),
    },
    {
      key: "balance_qty",
      header: "Open",
      className: "text-right",
      value: (row) => row.balance_qty,
      render: (row) => <span className="tabular-nums">{qty(row.balance_qty)}</span>,
    },
    {
      key: "conversion",
      header: "Conversion",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            conversionTone[row.conversion]
          )}
        >
          {row.conversion_pct.toFixed(0)}% · {row.conversion}
        </span>
      ),
    },
    { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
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
            declareForm.reset({ confirmed_qty: String(row.declared_confirmed_qty) })
            setDeclareFor(row)
          }}
        >
          Declare
        </Button>
      ),
    },
  ]

  if (bookings.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Pre-booking" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pre-booking"
        actions={
          <Button
            type="button"
            onClick={() => {
              bookingForm.reset(emptyBooking)
              setBookingFormShown(true)
            }}
          >
            <Plus />
            Record a booking
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Bookings"
          value={String(figures?.bookings ?? 0)}
          icon={CalendarClock}
        />
        <MetricCard label="Promised" value={qty(figures?.booked_qty ?? 0)} />
        <MetricCard
          label="Ordered against them"
          value={qty(figures?.linked_qty ?? 0)}
          tone="success"
        />
        <MetricCard
          label="Still open"
          value={qty(figures?.open_qty ?? 0)}
          tone={(figures?.open_qty ?? 0) > 0 ? "warning" : "success"}
        />
      </div>

      {bookings.error ? (
        <EmptyState
          title="The bookings could not be read"
          description={messageOf(bookings.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been pre-booked"
          description="A booking records capacity promised to a buyer before firm orders exist. The management reports measure what was promised against what came."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by booking, buyer or style"
          emptyMessage="No booking matches that."
        />
      )}

      {selectedId !== null && detail.data ? (
        <BookingPanel
          booking={detail.data}
          onClose={() => {
            params.delete("booking")
            setParams(params)
          }}
          onLink={() => {
            linkForm.reset({ po_id: "", applied_qty: "" })
            setLinkFor(detail.data ?? null)
          }}
          onUnlink={async (poId) => {
            const result = await unlink({ id: detail.data!.id, poId })

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "The order was not unlinked."))
              return
            }

            toast.success("Unlinked.")
          }}
          onCancel={async () => {
            const result = await cancel({ id: detail.data!.id })

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "The booking was not cancelled."))
              return
            }

            toast.success("Cancelled.")
          }}
        />
      ) : null}

      <RecordFormModal
        open={bookingFormShown}
        title="Record a booking"
        description="Capacity promised to a buyer before firm orders exist. Orders are linked to it as they are raised, and the reports measure the one against the other."
        fields={bookingFields}
        register={bookingForm.register}
        busy={creating.isLoading}
        submitLabel="Record it"
        onClose={() => setBookingFormShown(false)}
        onReset={() => bookingForm.reset(emptyBooking)}
        onSubmit={bookingForm.handleSubmit(async (values) => {
          const result = await create({
            buyer_id: Number(values.buyer_id),
            booking_month: values.booking_month,
            booking_qty: Number(values.booking_qty),
            ...(values.booking_no ? { booking_no: values.booking_no } : {}),
            ...(values.style_id ? { style_id: Number(values.style_id) } : {}),
            ...(values.season_id ? { season_id: Number(values.season_id) } : {}),
            ...(values.gauge_id ? { gauge_id: Number(values.gauge_id) } : {}),
            ...(values.costing_minutes ? { costing_minutes: Number(values.costing_minutes) } : {}),
            ...(values.inspection_date ? { inspection_date: values.inspection_date } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The booking was not recorded."))
            return
          }

          toast.success("Recorded.")
          setBookingFormShown(false)
        })}
      />

      <RecordFormModal
        open={declareFor !== null}
        title="What the buyer says they will confirm"
        description="A declared figure, kept apart from the orders actually raised. Where the two disagree the variance report shows the gap rather than picking one."
        fields={[{ name: "confirmed_qty", label: "Declared quantity", type: "number", required: true }]}
        register={declareForm.register}
        busy={updating.isLoading}
        submitLabel="Save"
        maxWidthClassName="max-w-xl"
        onClose={() => setDeclareFor(null)}
        onReset={() => declareForm.reset()}
        onSubmit={declareForm.handleSubmit(async (values) => {
          if (!declareFor) return

          const result = await update({
            id: declareFor.id,
            confirmed_qty: Number(values.confirmed_qty),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "It was not saved."))
            return
          }

          toast.success("Saved.")
          setDeclareFor(null)
        })}
      />

      <RecordFormModal
        open={linkFor !== null}
        title="Link an order to the booking"
        description="How much of the booking this order consumes. Usually its whole confirmed quantity, but an order can be split across two months' bookings."
        fields={[
          {
            name: "po_id",
            label: "Order",
            type: "select",
            required: true,
            options: (orders.data ?? [])
              .filter((order) => !linkFor || order.buyer === linkFor.buyer)
              .map((order) => ({
                label: [order.poNumber, order.style].filter(Boolean).join(" · "),
                value: order.id,
              })),
            hint: "Only this buyer's orders — a booking is a promise to one buyer.",
          },
          {
            name: "applied_qty",
            label: "Quantity against this booking",
            type: "number",
            hint: "Left blank, the order's whole confirmed quantity is counted.",
          },
        ]}
        register={linkForm.register}
        busy={linking.isLoading}
        submitLabel="Link it"
        maxWidthClassName="max-w-xl"
        onClose={() => setLinkFor(null)}
        onReset={() => linkForm.reset()}
        onSubmit={linkForm.handleSubmit(async (values) => {
          if (!linkFor) return

          const result = await link({
            id: linkFor.id,
            po_id: Number(values.po_id),
            ...(values.applied_qty ? { applied_qty: Number(values.applied_qty) } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The order was not linked."))
            return
          }

          toast.success("Linked. The reports follow it.")
          setLinkFor(null)
        })}
      />
    </div>
  )
}

function BookingPanel({
  booking,
  onClose,
  onLink,
  onUnlink,
  onCancel,
}: {
  booking: PreBookingDetail
  onClose: () => void
  onLink: () => void
  onUnlink: (poId: number) => void
  onCancel: () => void
}) {
  return (
    <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <CalendarClock className="size-4" />
          {booking.buyer} · {monthLabel(booking.booking_month)}
          <StatusBadge value={booking.status} />
        </h2>
        <div className="flex flex-wrap gap-2">
          {booking.status !== "Cancelled" ? (
            <Button type="button" size="sm" onClick={onLink}>
              <Link2 />
              Link an order
            </Button>
          ) : null}
          {booking.linked_qty === 0 && booking.status !== "Cancelled" ? (
            <Button type="button" variant="outline" size="sm" onClick={onCancel}>
              Cancel the booking
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      <p className="rounded-2xl bg-secondary/60 px-4 py-3 text-sm">
        Promised <span className="font-semibold tabular-nums">{qty(booking.booking_qty)}</span>;
        declared <span className="tabular-nums">{qty(booking.declared_confirmed_qty)}</span>;
        ordered <span className="font-semibold tabular-nums">{qty(booking.linked_qty)}</span>
        {Math.abs(booking.reconciliation_gap) > 0.01 ? (
          <>
            {" "}— the declaration and the orders differ by{" "}
            <span className="font-semibold tabular-nums text-amber-600">
              {qty(Math.abs(booking.reconciliation_gap))}
            </span>
          </>
        ) : null}
      </p>

      {booking.orders.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No order has been raised against this booking yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="pb-2">Order</th>
                <th className="pb-2">Raised</th>
                <th className="pb-2 text-right">Order quantity</th>
                <th className="pb-2 text-right">Against this booking</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {booking.orders.map((order) => (
                <tr key={order.po_id}>
                  <td className="py-2 font-medium">{order.po_number}</td>
                  <td className="py-2">{shortDate(order.order_date)}</td>
                  <td className="py-2 text-right tabular-nums">{qty(order.confirmed_qty)}</td>
                  <td className="py-2 text-right font-medium tabular-nums">
                    {qty(order.applied_qty)}
                  </td>
                  <td className="py-2 text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Unlink this order"
                      onClick={() => onUnlink(order.po_id)}
                    >
                      <Trash2 />
                    </Button>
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
