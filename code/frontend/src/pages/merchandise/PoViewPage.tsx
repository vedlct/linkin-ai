import { ArrowLeft, Check, Clock, FileSpreadsheet, Globe2, History, Pencil, Send, Shirt } from "lucide-react"
import { useEffect, useMemo } from "react"
import { Link, useNavigate, useParams } from "react-router"

import { APP_NAME } from "@/components/shared/page-header"
import { LoadingState } from "@/components/shared/loading-state"
import { SendToChoices } from "@/components/shared/send-to"
import { Button } from "@/components/ui/button"
import { DEPARTMENTS } from "@/lib/departments"
import { getOrderFormValues } from "@/lib/po-entry"
import {
  ENTRY_SECTIONS,
  SECTION_ICONS,
  SECTION_TONES,
  STATUS_TONES,
  statusTone,
  type EntryField,
  type EntryTone,
} from "@/lib/po-entry-layout"
import { cn } from "@/lib/utils"
import {
  useGetPoFormQuery,
  useGetPurchaseOrderByIdQuery,
  useGetReferenceDataQuery,
  type PoFormField,
} from "@/services/linkin-api"

/**
 * One purchase order, all of it, to read.
 *
 * The same sections and names as the order page — the GM's field sheet — with
 * the answers in place of the boxes; where the order is on its way through the
 * departments, with a button to send it to any of them; its colours and sizes;
 * and every move it has made.
 */

/** The journey drawn across the top: the order, each department, done. */
const JOURNEY = ["Order", ...DEPARTMENTS.map((department) => department.label), "Completed"]

/** How far along the journey a status puts the order. */
function stageOf(status: string | undefined) {
  const s = (status ?? "").toLowerCase()
  if (s === "completed") return 8
  if (s.includes("ship")) return 7
  if (s.includes("finishing")) return 6
  if (s.includes("linking")) return 5
  if (s.includes("knitting")) return 4
  if (s.includes("store")) return 3
  if (s.includes("yarn")) return 2
  if (s.includes("design")) return 1
  return 0
}

const DATE_KEYS = new Set(["order_date", "delivery_date", "inspection_date", "schedule_month", "projected_local_start", "projected_import_start", "cancel_date"])

function formatDate(value: string, monthOnly = false) {
  const date = new Date(value.length === 10 ? value + "T00:00:00" : value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString("en-GB", monthOnly ? { month: "long", year: "numeric" } : { day: "numeric", month: "short", year: "numeric" })
}

const UNITS: Record<string, string> = {
  order_qty: "pcs",
  lead_time_local_days: "days",
  lead_time_import_days: "days",
  costing_minutes: "min",
  total_minutes: "min",
}

function Value({ fieldKey, raw, field }: { fieldKey: string; raw: string; field: PoFormField | undefined }) {
  if (raw.trim() === "") return <p className="text-sm text-muted-foreground/60">—</p>

  if (DATE_KEYS.has(fieldKey) || field?.data_type === "date") {
    return <p className="text-sm font-semibold">{formatDate(raw, fieldKey === "schedule_month")}</p>
  }

  const isStatus = field?.options && !Array.isArray(field.options) && "compose" in field.options
  if (isStatus) {
    return (
      <p className="flex items-start gap-2 font-mono text-sm font-semibold">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", STATUS_TONES[statusTone(raw)].dot)} aria-hidden />
        <span className="min-w-0 break-words">{raw}</span>
      </p>
    )
  }

  if (field?.data_type === "number" || field?.data_type === "money" || UNITS[fieldKey]) {
    const n = Number(raw)
    return (
      <p className="text-sm font-semibold tabular-nums">
        {Number.isFinite(n) ? n.toLocaleString("en-US") : raw}
        {UNITS[fieldKey] ? <span className="ml-1 text-xs font-normal text-muted-foreground">{UNITS[fieldKey]}</span> : null}
      </p>
    )
  }

  return <p className="text-sm font-semibold break-words whitespace-pre-line">{raw}</p>
}

export function PoViewPage() {
  const { id = "" } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const listPath = "/merchandise"
  const { data: order, isLoading, error } = useGetPurchaseOrderByIdQuery(id)
  const { data: poForm } = useGetPoFormQuery(undefined)
  const { data: reference } = useGetReferenceDataQuery("buyers,styles,gauges")

  useEffect(() => {
    document.title = `PO ${order?.poNumber ?? ""} · ${APP_NAME}`
    return () => {
      document.title = APP_NAME
    }
  }, [order?.poNumber])

  const fields = useMemo(() => (poForm?.fields ?? []).filter((field) => !field.is_line_field), [poForm?.fields])
  const byKey = useMemo(() => new Map(fields.map((field) => [field.field_key, field])), [fields])
  const values = useMemo(
    () => (order ? getOrderFormValues(order, reference, poForm?.fields) : {}),
    [order, reference, poForm?.fields]
  )

  if (isLoading) return <LoadingState />

  if (error || !order) {
    return (
      <div className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-100">
        This order could not be opened. It may have been withdrawn, or it belongs to the other factory.{" "}
        <Link to="/merchandise" className="font-semibold underline">
          Back to the PO list
        </Link>
      </div>
    )
  }

  // What each box shows: the buyer and style by name, the rest as the form keeps them.
  const shown = (key: string) => {
    if (key === "buyerId") return order.buyer ?? ""
    if (key === "styleId") return [order.styleNo, order.styleName].filter(Boolean).join(" · ")
    if (key === "total_minutes" && !values[key] && order.poQty && order.costingMinutes) {
      return String(Math.round(order.poQty * order.costingMinutes))
    }
    return values[key] ?? ""
  }

  const stage = stageOf(order.status)
  const lines = order.lines ?? []
  const history = [...(order.workflowHistory ?? [])].reverse()
  const quantity = order.poQty || order.quantity || 0

  const grid = (entries: EntryField[], tone: EntryTone) => (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {entries
        .filter((entry) => entry.key === "buyerId" || entry.key === "styleId" || byKey.has(entry.key))
        .map((entry) => (
          <div key={entry.key} className={cn("min-w-0 space-y-1", entry.wide && "sm:col-span-2")}>
            <dt className="flex items-start gap-2">
              {entry.sl !== undefined ? (
                <span className={cn("mt-px inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded-md px-1 text-[11px] font-bold tabular-nums", SECTION_TONES[tone].sl)}>
                  {entry.sl}
                </span>
              ) : null}
              <span className="min-w-0">
                <span className={cn("block text-xs font-semibold text-muted-foreground", entry.head && "tracking-tight uppercase")}>
                  {entry.head ?? entry.full ?? byKey.get(entry.key)?.label}
                </span>
                {entry.head && entry.full ? <span className="block text-[11px] text-muted-foreground/80">{entry.full}</span> : null}
              </span>
            </dt>
            <dd className={entry.sl !== undefined ? "pl-8" : undefined}>
              <Value fieldKey={entry.key} raw={shown(entry.key)} field={byKey.get(entry.key)} />
            </dd>
          </div>
        ))}
    </dl>
  )

  return (
    <div className="space-y-6">
      {/* Who, what, how many, where it is. */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 p-6 text-white shadow-lg shadow-indigo-600/20">
        <div className="pointer-events-none absolute -top-16 -right-10 size-56 rounded-full bg-white/10 blur-2xl" aria-hidden />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-2">
            <Link to={listPath} className="inline-flex items-center gap-1.5 text-xs font-medium text-white/80 hover:text-white">
              <ArrowLeft className="size-3.5" aria-hidden />
              {listPath === "/merchandise" ? "PO list" : "My PO"}
            </Link>
            <p className="text-xs font-semibold tracking-[0.18em] text-white/70 uppercase">Purchase order</p>
            <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">{order.poNumber}</h1>
            <p className="text-sm text-white/85">
              {[order.buyer, order.styleNo, order.styleName].filter(Boolean).join(" · ")}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-indigo-700">{order.status}</span>
              {quantity ? (
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tabular-nums">
                  {quantity.toLocaleString("en-US")} pcs
                </span>
              ) : null}
              {order.deliveryDate ? (
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">Delivery {formatDate(order.deliveryDate)}</span>
              ) : null}
              {order.schedule?.month ? (
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                  {formatDate(order.schedule.month, true)} sheet
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="rounded-xl bg-white text-indigo-700 hover:bg-indigo-50" onClick={() => navigate(`/merchandise/orders/${order.id}/edit`)}>
              <Pencil className="size-4" />
              Edit
            </Button>
            <Button
              type="button"
              variant="outline"
              className="rounded-xl border-white/40 bg-white/10 text-white hover:bg-white/20 hover:text-white"
              onClick={() => navigate(`/merchandise/orders/${order.id}/structure`)}
            >
              <Globe2 className="size-4" />
              Structure
            </Button>
          </div>
        </div>
      </div>

      {/* The journey, and sending it on. */}
      <section className="space-y-5 rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
        <ol className="flex items-start gap-1 overflow-x-auto pb-1" aria-label="Where the order is">
          {JOURNEY.map((label, index) => {
            const done = index < stage
            const now = index === stage

            return (
              <li key={label} className="flex min-w-[5.5rem] flex-1 flex-col items-center gap-1.5 text-center">
                <div className="flex w-full items-center">
                  <span className={cn("h-0.5 flex-1", index === 0 ? "opacity-0" : done || now ? "bg-emerald-500" : "bg-border")} />
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold",
                      done && "border-emerald-500 bg-emerald-500 text-white",
                      now && "border-indigo-600 bg-indigo-600 text-white ring-4 ring-indigo-600/20",
                      !done && !now && "border-border bg-background text-muted-foreground"
                    )}
                  >
                    {done ? <Check className="size-4" aria-hidden /> : index + 1}
                  </span>
                  <span className={cn("h-0.5 flex-1", index === JOURNEY.length - 1 ? "opacity-0" : done ? "bg-emerald-500" : "bg-border")} />
                </div>
                <span className={cn("text-xs", now ? "font-bold text-indigo-700 dark:text-indigo-300" : done ? "font-medium" : "text-muted-foreground")}>
                  {label}
                </span>
              </li>
            )
          })}
        </ol>
        <div className="rounded-2xl border border-indigo-200/70 bg-indigo-50/50 p-4 dark:border-indigo-400/20 dark:bg-indigo-400/5">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Send className="size-4 text-indigo-600 dark:text-indigo-300" aria-hidden />
            Send this order to
          </p>
          <SendToChoices poId={Number(order.id)} poNumber={order.poNumber} status={order.status} />
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          {ENTRY_SECTIONS.map((section) => {
            const Icon = SECTION_ICONS[section.id] ?? FileSpreadsheet
            const colours = SECTION_TONES[section.tone]

            return (
              <section key={section.id} className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm">
                <header className={cn("flex items-center gap-3 bg-gradient-to-r px-5 py-3.5", colours.band)}>
                  <span className={cn("flex size-9 items-center justify-center rounded-xl", colours.icon)}>
                    <Icon className="size-4.5" aria-hidden />
                  </span>
                  <h2 className="text-base font-semibold tracking-tight">{section.title}</h2>
                </header>
                <div className="p-5">
                  {section.pairs ? (
                    <div className="grid gap-5 lg:grid-cols-2">
                      {(
                        [
                          ["Local yarn", section.pairs.local],
                          ["Imported yarn", section.pairs.imported],
                        ] as const
                      ).map(([label, entries]) => (
                        <div key={label} className="space-y-3 rounded-2xl border border-emerald-200/70 bg-emerald-50/40 p-4 dark:border-emerald-400/20 dark:bg-emerald-400/5">
                          <h3 className="text-sm font-semibold text-emerald-800 dark:text-emerald-200">{label}</h3>
                          {grid(entries, section.tone)}
                        </div>
                      ))}
                    </div>
                  ) : (
                    grid(section.fields, section.tone)
                  )}
                </div>
              </section>
            )
          })}

          {/* What is knitted: the colour and size grid. */}
          <section className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm">
            <header className="flex items-center gap-3 bg-gradient-to-r from-pink-500/15 to-transparent px-5 py-3.5 dark:from-pink-400/20">
              <span className="flex size-9 items-center justify-center rounded-xl bg-pink-600 text-white">
                <Shirt className="size-4.5" aria-hidden />
              </span>
              <h2 className="flex-1 text-base font-semibold tracking-tight">Colours and sizes</h2>
              <span className="text-xs text-muted-foreground tabular-nums">{lines.length} lines</span>
            </header>
            {lines.length === 0 ? (
              <p className="p-5 text-sm text-muted-foreground">No colour and size lines on this order.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-5 py-2 text-left font-semibold">Colour</th>
                      <th className="px-3 py-2 text-left font-semibold">Size</th>
                      <th className="px-3 py-2 text-right font-semibold">Qty</th>
                      <th className="px-5 py-2 text-right font-semibold">Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {lines.map((line) => (
                      <tr key={line.po_item_id}>
                        <td className="px-5 py-2 font-medium">{line.colour ?? "—"}</td>
                        <td className="px-3 py-2">{line.size ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{Number(line.order_qty ?? 0).toLocaleString("en-US")}</td>
                        <td className="px-5 py-2 text-right tabular-nums">
                          {line.unit_price === null ? "—" : Number(line.unit_price).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

        </div>

        {/* Every move it has made, newest first. */}
        <aside className="xl:sticky xl:top-4 xl:self-start">
          <div className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm">
            <div className="flex items-center gap-2 border-b border-border/70 px-4 py-3">
              <History className="size-4 text-indigo-600 dark:text-indigo-300" aria-hidden />
              <h2 className="text-sm font-semibold">History</h2>
            </div>
            {history.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No moves yet.</p>
            ) : (
              <ol className="max-h-[70vh] space-y-0 overflow-y-auto p-4">
                {history.map((entry, index) => (
                  <li key={`${entry.changedAt}-${index}`} className="relative flex gap-3 pb-4 last:pb-0">
                    {index < history.length - 1 ? (
                      <span className="absolute top-5 left-[7px] h-full w-px bg-border" aria-hidden />
                    ) : null}
                    <span className={cn("relative mt-1 size-3.5 shrink-0 rounded-full border-2", index === 0 ? "border-indigo-600 bg-indigo-600" : "border-border bg-background")} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{entry.status}</p>
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="size-3" aria-hidden />
                        {entry.changedAt ? formatDate(entry.changedAt) : "—"}
                        {entry.changedBy ? ` · ${entry.changedBy}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
