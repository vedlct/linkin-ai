import { ArrowRight, PackageCheck, Search, Truck } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetYarnBatchesQuery,
  useGetYarnOrdersQuery,
  useRecordYarnArrivalMutation,
  type YarnSupplierOrder,
} from "@/services/linkin-api"

import { batchTone, kg, messageOf, orderTone, shortDate } from "./yarn-format"

/**
 * Yarn arriving at the gate.
 *
 * Every yarn order still to come in is a card — what was ordered, how much has
 * turned up, when the rest is due — with the button that records the next lot
 * against it. Below, every lot received so far. A lot recorded here is not yet
 * stock: it goes to inspection, and only what is accepted reaches the store.
 */

type Show = "assigned" | "received" | "all"

export function YarnReceivePage() {
  const orders = useGetYarnOrdersQuery(undefined)
  const batches = useGetYarnBatchesQuery(undefined)
  const [arrive, arriving] = useRecordYarnArrivalMutation()
  const [search, setSearch] = useState("")
  const [show, setShow] = useState<Show>("assigned")
  const [arrivalFor, setArrivalFor] = useState<YarnSupplierOrder | null>(null)
  const form = useForm<{ batch_number: string; challan_no: string; quantity: string; delivery_date: string; remarks: string }>()

  const needle = search.trim().toLowerCase()
  const matches = (...values: (string | null | undefined)[]) => !needle || values.some((value) => value?.toLowerCase().includes(needle))

  const cards = useMemo(
    () =>
      (orders.data ?? [])
        .filter((row) => row.state !== "Cancelled")
        .filter((row) =>
          show === "all" ? true : show === "received" ? row.pending_qty <= 0 : row.pending_qty > 0
        )
        .filter((row) => matches(row.order_no, row.po_number, row.supplier, row.yarn_type, row.item_name, row.colour)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders.data, show, needle]
  )

  const history = useMemo(
    () => (batches.data ?? []).filter((row) => matches(row.batch_number, row.po_number, row.supplier, row.item_name, row.order_no)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batches.data, needle]
  )

  const lotsOf = (orderId: number) => (batches.data ?? []).filter((row) => row.supplier_order_id === orderId)

  if (orders.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Receive Yarn" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Receive Yarn" description="Record each lot as it reaches the gate. It is inspected before it becomes stock." />

      {/* The flow a lot goes through. */}
      <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <p className="mb-3 text-[11px] font-bold tracking-[0.14em] text-muted-foreground uppercase">Receiving flow</p>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          {[
            ["Yarn ordered", "bg-slate-100 text-slate-800 dark:bg-slate-400/15 dark:text-slate-200"],
            ["Lot received at the gate", "bg-sky-100 text-sky-800 dark:bg-sky-400/15 dark:text-sky-200"],
            ["Inspection", "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200"],
            ["Accepted into the store", "bg-emerald-100 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200"],
            ["Issued to the floor", "bg-violet-100 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200"],
          ].map(([label, tone], index, all) => (
            <span key={label} className="inline-flex items-center gap-2">
              <span className={cn("rounded-full px-3 py-1.5", tone)}>{label}</span>
              {index < all.length - 1 ? <ArrowRight className="size-3.5 text-muted-foreground" /> : null}
            </span>
          ))}
        </div>
      </section>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative w-full sm:max-w-xl">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search PO, yarn order, supplier, yarn or colour"
            className="h-11 w-full rounded-xl border border-input bg-background pr-3 pl-10 text-sm shadow-sm outline-none focus:ring-2 focus:ring-ring/40"
          />
        </label>
        <select
          value={show}
          onChange={(event) => setShow(event.target.value as Show)}
          className="h-11 rounded-xl border border-input bg-background px-3 text-sm shadow-sm sm:w-56"
        >
          <option value="assigned">Still to receive</option>
          <option value="received">Fully received</option>
          <option value="all">All yarn orders</option>
        </select>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{show === "received" ? "Fully received" : show === "all" ? "All yarn orders" : "Yarn still to receive"}</h2>
        {orders.error ? (
          <EmptyState title="The orders could not be read" description={messageOf(orders.error, "The server did not answer.")} />
        ) : cards.length === 0 ? (
          <EmptyState title="Nothing here" description="A yarn order appears here once it is placed on the PO List page." />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((row) => {
              const lots = lotsOf(row.id)
              const percent = row.ordered_qty > 0 ? Math.min(100, Math.round((row.received_qty / row.ordered_qty) * 100)) : 0
              return (
                <article key={row.id} className="flex flex-col rounded-2xl border border-border bg-card p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold" title={row.po_number ?? undefined}>
                        {row.po_number ?? row.order_no}
                      </p>
                      <p className="truncate text-sm text-muted-foreground">
                        {row.item_name ?? row.yarn_type}
                        {row.colour ? ` · ${row.colour}` : ""}
                      </p>
                    </div>
                    <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold", orderTone[row.state])}>{row.state}</span>
                  </div>
                  <dl className="mt-3 grid grid-cols-[7.5rem_minmax(0,1fr)] gap-y-1 text-sm">
                    <dt className="text-muted-foreground">Yarn order</dt>
                    <dd className="truncate">{row.order_no}</dd>
                    <dt className="text-muted-foreground">Supplier</dt>
                    <dd className="truncate">{row.supplier ?? "—"}</dd>
                    <dt className="text-muted-foreground">Required</dt>
                    <dd className="tabular-nums">{kg(row.ordered_qty)} kg</dd>
                    <dt className="text-muted-foreground">Received</dt>
                    <dd className="font-semibold tabular-nums">{kg(row.received_qty)} kg</dd>
                    <dt className="text-muted-foreground">Still to come</dt>
                    <dd className={cn("tabular-nums", row.pending_qty > 0 && "text-amber-700 dark:text-amber-300")}>{kg(row.pending_qty)} kg</dd>
                    <dt className="text-muted-foreground">Expected</dt>
                    <dd className={cn(row.is_overdue && "font-semibold text-rose-600")}>{shortDate(row.expected_arrival)}{row.is_overdue ? " · late" : ""}</dd>
                    <dt className="text-muted-foreground">Deliveries</dt>
                    <dd>{lots.length}</dd>
                  </dl>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">{percent}% accepted into the store</p>
                  <Button
                    type="button"
                    disabled={row.pending_qty <= 0}
                    className="mt-3 w-full rounded-xl bg-orange-600 text-white hover:bg-orange-700"
                    onClick={() => {
                      form.reset({
                        batch_number: "",
                        challan_no: "",
                        quantity: String(row.pending_qty || ""),
                        delivery_date: new Date().toISOString().slice(0, 10),
                        remarks: "",
                      })
                      setArrivalFor(row)
                    }}
                  >
                    <Truck className="size-4" />
                    {row.pending_qty > 0 ? "Receive Yarn" : "All received"}
                  </Button>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <PackageCheck className="size-5 text-emerald-600" /> Receiving History
        </h2>
        {history.length === 0 ? (
          <EmptyState title="No lot has arrived yet" description="Press Receive Yarn on an order above when its lot reaches the gate." />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  {["PO Number", "Batch / Lot", "Challan", "Supplier", "Receive Date", "Received (kg)", "Accepted (kg)", "Inspection", "Remarks"].map((head) => (
                    <th key={head} className={cn("px-4 py-3 text-left font-semibold whitespace-nowrap", head.includes("(kg)") && "text-right")}>
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id} className="border-t border-border align-top">
                    <td className="px-4 py-3 font-medium whitespace-nowrap">{row.po_number ?? "—"}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{row.batch_number}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{row.challan_no ?? "—"}</td>
                    <td className="px-4 py-3">{row.supplier ?? "—"}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{shortDate(row.delivery_date)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{kg(row.quantity)}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{kg(row.accepted_qty)}</td>
                    <td className="px-4 py-3">
                      <span className={cn("inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap", batchTone[row.inspection_status])}>
                        {row.inspection_status}
                      </span>
                    </td>
                    <td className="max-w-[16rem] px-4 py-3 text-muted-foreground">{row.remarks ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <RecordFormModal
        open={arrivalFor !== null}
        title={`Receive yarn · ${arrivalFor?.po_number ?? arrivalFor?.order_no ?? ""}`}
        description="This records the lot at the gate against its challan. It is not yet stock — nothing reaches the store until the lot has been inspected."
        fields={[
          { name: "batch_number", label: "Lot number", required: true, hint: "The number that follows this yarn to the floor and back to a shade complaint." },
          { name: "challan_no", label: "Challan" },
          { name: "quantity", label: "Quantity delivered (kg)", type: "number", required: true },
          { name: "delivery_date", label: "Delivered on", type: "date" },
          { name: "remarks", label: "Note", type: "textarea" },
        ]}
        register={form.register}
        busy={arriving.isLoading}
        submitLabel="Record the arrival"
        maxWidthClassName="max-w-xl"
        onClose={() => setArrivalFor(null)}
        onReset={() => form.reset()}
        onSubmit={form.handleSubmit(async (values) => {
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
