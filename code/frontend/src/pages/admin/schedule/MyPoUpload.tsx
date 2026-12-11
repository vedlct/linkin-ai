import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FileUp,
  Layers,
  Loader2,
  Package,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react"
import { useId, useMemo, useRef, useState } from "react"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { SECTION_TONES, type EntryTone } from "@/lib/po-entry-layout"
import { cn } from "@/lib/utils"
import {
  useGetOcrServiceStatusQuery,
  useGetPoFormQuery,
  useUploadPoDocumentMutation,
  type PoDocument,
} from "@/services/linkin-api"

import { rowsFromReading, type ImportItem, type KnownOrder } from "./my-po-import"
import type { ScheduleColumn } from "./schedule-fields"

/**
 * Buyer POs into My PO.
 *
 * Each file — a PDF, a scan, an Excel or CSV export — is read by the same OCR
 * that reads a buyer PO elsewhere in the system, and what it says is laid out
 * as a row of the master schedule, in the field sheet's own order and words.
 * Beside the row, what the PO itself said: its number, its dates, its colours
 * and sizes, so the row can be checked against the paper without opening it.
 *
 * Nothing goes onto the sheet until the merchandiser has looked at it and added
 * it, and nothing reaches the GM until they send it: an added row is a draft
 * like anything else they typed.
 */

type Outcome = { file: File; state: "failed"; message: string } | { file: File; state: "read"; items: ImportItem[] }

type Reading = { key: number; file: File; state: "reading" } | ({ key: number } & Outcome)

/** What the server said went wrong, in its own words where it gave any. */
function messageOf(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = (error as { data?: { message?: unknown } }).data
    if (data && typeof data.message === "string") return data.message
  }

  return fallback
}

const ACCEPT = ".pdf,.xlsx,.xlsm,.csv,.png,.jpg,.jpeg,.webp,.tif,.tiff"

/** The field sheet's number and full name for each column of My PO. */
const SHEET: Record<string, { sl: number; full: string }> = {
  buyer_name: { sl: 2, full: "Buyer name with merchandiser name" },
  style_no: { sl: 1, full: "Style / article / order number" },
  gauge: { sl: 3, full: "Gauge (knitting machine)" },
  order_qty: { sl: 4, full: "Order quantity" },
  inspection_date: { sl: 5, full: "Proposed inspection date" },
  yarn_local_status: { sl: 6, full: "Tentative yarn in-house date (local)" },
  yarn_import_status: { sl: 7, full: "Tentative yarn in-house date (imported)" },
  trims_eta: { sl: 8, full: "Tentative trims (sewing + packing) ETA" },
  attachment_note: { sl: 9, full: "Zipper, button, badge, fabric" },
  elastic_note: { sl: 10, full: "Nylon-spandex, Lurex, nylon, elastic" },
  pp_status: { sl: 11, full: "Production approval status" },
  production_status_note: { sl: 12, full: "Production status" },
  projected_local_start: { sl: 13, full: "Local yarn goes to production (approx.)" },
  projected_import_start: { sl: 14, full: "Imported yarn goes to production (approx.)" },
  lead_time_local_days: { sl: 15, full: "Lead time for local yarn (days)" },
  lead_time_import_days: { sl: 16, full: "Lead time for imported yarn (days)" },
  yarn_composition: { sl: 17, full: "Yarn composition in %" },
  style_details: { sl: 18, full: "Style name given by the buyer" },
  remarks: { sl: 19, full: "Remarks" },
  certificate: { sl: 20, full: "Certificates" },
  costing_minutes: { sl: 21, full: "Minutes to make one (SMV)" },
  yarn_local_month: { sl: 22, full: "Local yarn month" },
  yarn_import_month: { sl: 23, full: "Imported yarn month" },
  total_minutes: { sl: 24, full: "Order qty × costing minutes — worked out" },
  dsil_order: { sl: 25, full: "Runs at DSIL" },
}

type Section = { id: string; title: string; tone: EntryTone; icon: LucideIcon; keys: string[]; wide?: string[] }

/** Read off the PO: always open. The rest is filled in later as the order moves, and can be filled now. */
const FROM_PO: Section = {
  id: "po",
  title: "From the buyer PO",
  tone: "sky",
  icon: ScanLine,
  keys: ["buyer_name", "style_no", "gauge", "order_qty", "inspection_date", "yarn_composition", "style_details", "certificate", "dsil_order", "remarks"],
  wide: ["yarn_composition", "style_details", "remarks"],
}

const LATER: Section[] = [
  {
    id: "yarn",
    title: "Yarn",
    tone: "emerald",
    icon: Layers,
    keys: [
      "yarn_local_status",
      "yarn_import_status",
      "yarn_local_month",
      "yarn_import_month",
      "lead_time_local_days",
      "lead_time_import_days",
      "projected_local_start",
      "projected_import_start",
      "linking_yarn_status",
    ],
  },
  { id: "trims", title: "Trims & accessories", tone: "amber", icon: Package, keys: ["trims_eta", "attachment_note", "elastic_note"] },
  {
    id: "production",
    title: "Approval & production",
    tone: "violet",
    icon: ShieldCheck,
    keys: ["pp_status", "production_status_note", "costing_minutes", "total_minutes"],
  },
]

/** Without these the row cannot stand on the sheet. */
const NEEDED = ["buyer_name", "style_no", "order_qty", "inspection_date"]

const missingOf = (item: ImportItem) => NEEDED.filter((key) => !item.cells[key])

/** The catalogue's sections, in the order a PO reads. */
const PO_SECTIONS = [
  { id: "order", title: "Order" },
  { id: "style", title: "Style" },
  { id: "commercial", title: "Price & terms" },
  { id: "delivery", title: "Shipping" },
  { id: "production", title: "Production" },
]

/** A field read off the PO, written for reading: dates as dates, amounts with separators. */
function fieldValue(key: string, value: string): string {
  if (/date/.test(key) && /^\d{4}-\d{2}-\d{2}/.test(value)) return formatDate(value)
  if (/qty|value|price/.test(key) && Number.isFinite(Number(value))) return Number(value).toLocaleString()
  return value
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—"
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
}

function monthName(value: string): string {
  const date = new Date(`${value}-01T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { month: "long", year: "numeric" }).toUpperCase()
}

export function MyPoUpload({
  merchandiser,
  columns,
  known,
  onAdd,
  onClose,
}: {
  merchandiser: string
  columns: ScheduleColumn[]
  known: KnownOrder[]
  /** Adds the ticked rows to My PO. Left out on the PO list, where each reading opens the order form. */
  onAdd?: (items: ImportItem[]) => Promise<void>
  onClose: () => void
}) {
  const [readings, setReadings] = useState<Reading[]>([])
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const counter = useRef(0)
  const { data: service } = useGetOcrServiceStatusQuery()
  const { data: form } = useGetPoFormQuery(undefined)
  const [upload] = useUploadPoDocumentMutation()

  const byKey = useMemo(() => new Map(columns.map((column) => [column.key, column])), [columns])

  // BYR NAME as the sheet already writes it, most used first.
  const labels = useMemo(() => {
    const options = form?.fields.find((field) => field.field_key === "schedule_buyer_label")?.options
    const suggest = options && typeof options === "object" && "suggest" in options ? (options as { suggest?: unknown }).suggest : null
    const fromOrders = known.map((order) => String(order.row.buyer_name ?? "")).filter(Boolean)
    return [...new Set([...fromOrders, ...(Array.isArray(suggest) ? suggest.map(String) : [])])]
  }, [form, known])

  /** Read one file, and say what came of it. */
  const readOne = async (file: File): Promise<Outcome> => {
    const result = await upload({ file })
    let staging = "error" in result || !result.data ? null : result.data.staging

    // Uploaded before and never read — a reading that failed, say: read it now.
    if (!staging && !("error" in result) && result.data?.file?.file_id) {
      try {
        const again = await api.post(`/po-documents/files/${result.data.file.file_id}/read`, null, { timeout: 300000 })
        staging = (again.data.data.staging ?? null) as PoDocument | null
      } catch {
        staging = null
      }
    }

    if ("error" in result || !result.data) {
      return { file, state: "failed", message: messageOf("error" in result ? result.error : null, "The file could not be read.") }
    }

    if (!staging) {
      return { file, state: "failed", message: result.data.warnings[0] ?? "Nothing could be read from this file." }
    }

    return { file, state: "read", items: rowsFromReading(staging, merchandiser, known, columns, labels) }
  }

  const tickReady = (items: ImportItem[]) =>
    setTicked((current) => {
      const next = new Set(current)
      for (const item of items) {
        // Ticked when there is something to add: a style and a quantity, or changes to make.
        if ((item.mode === "new" && item.cells.style_no && item.cells.order_qty) || (item.mode === "update" && item.changes.length > 0)) {
          next.add(item.id)
        }
      }
      return next
    })

  const readAll = async (files: File[]) => {
    const keyed = files.map((file) => ({ key: ++counter.current, file }))
    setReadings((current) => [...current, ...keyed.map(({ key, file }) => ({ key, file, state: "reading" as const }))])

    // One at a time: reading is heavy, and the service reads one well rather than ten badly.
    for (const { key, file } of keyed) {
      const next: Reading = { key, ...(await readOne(file)) }
      if (next.state === "read") tickReady(next.items)
      setReadings((current) => current.map((reading) => (reading.key === key ? next : reading)))
    }
  }

  const retry = async (key: number, file: File) => {
    setReadings((current) => current.map((reading) => (reading.key === key ? { key, file, state: "reading" } : reading)))
    const next: Reading = { key, ...(await readOne(file)) }
    if (next.state === "read") tickReady(next.items)
    setReadings((current) => current.map((reading) => (reading.key === key ? next : reading)))
  }

  const edit = (id: string, change: (item: ImportItem) => ImportItem) =>
    setReadings((current) =>
      current.map((reading) =>
        reading.state === "read" ? { ...reading, items: reading.items.map((item) => (item.id === id ? change(item) : item)) } : reading
      )
    )

  const setCell = (id: string, key: string, value: string) =>
    edit(id, (item) => {
      const cells = { ...item.cells, [key]: value.trim() === "" ? null : value }

      // TTL MIN is worked out, as the sheet works it out.
      const qty = Number(cells.order_qty)
      const minutes = Number(cells.costing_minutes)
      if ((key === "order_qty" || key === "costing_minutes") && byKey.has("total_minutes")) {
        cells.total_minutes = qty > 0 && minutes > 0 ? String(Math.round(qty * minutes * 100) / 100) : null
      }

      if (item.mode === "update") {
        const changes = item.changes.map((change) => (change.column === key ? { ...change, now: value } : change))
        return { ...item, cells, changes }
      }

      // The month sheet follows the inspection date until somebody picks one.
      const month = key === "inspection_date" && /^\d{4}-\d{2}/.test(value) ? value.slice(0, 7) : item.month
      return { ...item, cells, month }
    })

  const items = readings.flatMap((reading) => (reading.state === "read" ? reading.items : []))
  const chosen = items.filter((item) => ticked.has(item.id))
  const busy = readings.some((reading) => reading.state === "reading")
  const short = chosen.filter((item) => item.mode === "new" && missingOf(item).length > 0)

  const toggle = (id: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  return (
    <div className="fixed inset-0 z-[1000] grid place-items-center bg-slate-950/50 p-2 backdrop-blur-[2px] sm:p-4" onClick={() => !busy && !adding && onClose()}>
      <div
        role="dialog"
        aria-label="Read buyer POs"
        className="flex h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Heading */}
        <div className="relative overflow-hidden bg-gradient-to-r from-indigo-600 via-sky-600 to-emerald-600 px-5 py-4 text-white">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/15 ring-1 ring-white/25">
              <ScanLine className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold tracking-tight">{onAdd ? "Read buyer POs into My PO" : "Read buyer POs"}</h2>
              <p className="mt-0.5 text-xs text-white/85">
                Drop the buyer's PO — PDF, scan, photo, Excel or CSV. It is read and laid out as your master schedule row. Check it against
                what the PO says, then add it: it lands on your sheet as an edit and reaches the GM only when you send it.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={busy || adding}
              className="rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white disabled:opacity-40"
              aria-label="Close"
            >
              <X className="size-5" />
            </button>
          </div>
          {service && (
            <span
              className={cn(
                "mt-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1",
                service.ready ? "bg-emerald-400/20 text-white ring-emerald-200/40" : "bg-rose-500/30 text-white ring-rose-200/40"
              )}
            >
              <span className={cn("size-1.5 rounded-full", service.ready ? "bg-emerald-300" : "bg-rose-300")} />
              {service.ready ? "Reader ready" : `Reader not ready: ${service.detail ?? "it did not answer"} — Excel and CSV still read`}
            </span>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-muted/30 px-4 py-4 sm:px-5">
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault()
              const files = [...event.dataTransfer.files]
              if (files.length) void readAll(files)
            }}
            className={cn(
              "group flex w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-sky-300 bg-sky-50/60 px-4 text-sm text-sky-900 transition hover:border-sky-500 hover:bg-sky-50 dark:border-sky-400/30 dark:bg-sky-400/5 dark:text-sky-100 dark:hover:bg-sky-400/10",
              readings.length ? "py-3" : "flex-col py-10"
            )}
          >
            <span className="grid size-11 place-items-center rounded-xl bg-sky-600 text-white shadow-sm shadow-sky-600/30 transition group-hover:scale-105">
              <FileUp className="size-5" />
            </span>
            <span className={cn("flex flex-col", readings.length ? "items-start" : "items-center")}>
              <span>
                <b>{readings.length ? "Read another PO" : "Choose buyer POs"}</b> or drop them here
              </span>
              <span className="text-xs text-sky-800/70 dark:text-sky-100/60">PDF · Excel (.xlsx, .xlsm) · CSV · photo or scan of the PO</span>
            </span>
          </button>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])]
              event.target.value = ""
              if (files.length) void readAll(files)
            }}
          />

          {readings.map((reading) => (
            <section key={reading.key} className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <header className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-4 py-2.5 text-sm">
                {/\.(xlsx|xlsm|csv)$/i.test(reading.file.name) ? (
                  <FileSpreadsheet className="size-4 shrink-0 text-emerald-600" />
                ) : (
                  <FileText className="size-4 shrink-0 text-rose-600" />
                )}
                <span className="min-w-0 font-semibold break-all">{reading.file.name}</span>
                <span className="ml-auto flex shrink-0 items-center gap-2 text-xs">
                  {reading.state === "reading" && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-1 font-semibold text-sky-800 dark:bg-sky-400/15 dark:text-sky-200">
                      <Loader2 className="size-3.5 animate-spin" /> Reading the PO…
                    </span>
                  )}
                  {reading.state === "failed" && (
                    <>
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-800 dark:bg-rose-400/15 dark:text-rose-200">
                        <AlertTriangle className="size-3.5" /> Could not read
                      </span>
                      <Button type="button" size="sm" variant="outline" className="h-7 rounded-lg" onClick={() => void retry(reading.key, reading.file)}>
                        <RotateCcw className="size-3.5" /> Try again
                      </Button>
                    </>
                  )}
                  {reading.state === "read" && reading.items.length > 1 && (
                    <span className="rounded-full bg-violet-100 px-2.5 py-1 font-semibold text-violet-800 dark:bg-violet-400/15 dark:text-violet-200">
                      {reading.items.length} styles on this PO — a row each
                    </span>
                  )}
                </span>
              </header>

              {reading.state === "reading" && (
                <div className="space-y-2 p-4">
                  <p className="text-xs text-muted-foreground">Reading every page and its tables. A long PO can take a minute.</p>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <div key={n} className="h-12 animate-pulse rounded-lg bg-muted" />
                    ))}
                  </div>
                </div>
              )}

              {reading.state === "failed" && <p className="px-4 py-3 text-sm text-rose-700 dark:text-rose-300">{reading.message}</p>}

              {reading.state === "read" &&
                reading.items.map((item) => (
                  <ReadRow
                    key={item.id}
                    item={item}
                    merchandiser={merchandiser}
                    ticked={ticked.has(item.id)}
                    tickable={Boolean(onAdd)}
                    onTick={(on) => toggle(item.id, on)}
                    byKey={byKey}
                    labels={labels}
                    onCell={(key, value) => setCell(item.id, key, value)}
                    onMonth={(month) => edit(item.id, (current) => ({ ...current, month }))}
                  />
                ))}
            </section>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-background px-5 py-3">
          <span className="mr-auto text-xs text-muted-foreground">
            {busy
              ? "Reading files…"
              : !onAdd
                ? items.length > 0
                  ? "Open each in the full order form to check it and create the order."
                  : "Nothing read yet."
                : items.length > 0
                  ? `${chosen.length} of ${items.length} row${items.length === 1 ? "" : "s"} ticked${short.length ? ` · ${short.length} still missing something` : ""}`
                  : "Nothing read yet."}
          </span>
          <Button variant="outline" disabled={busy || adding} onClick={onClose}>
            Close
          </Button>
          {onAdd ? (
            <Button
              disabled={busy || adding || chosen.length === 0}
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => {
                setAdding(true)
                void onAdd(chosen).finally(() => setAdding(false))
              }}
            >
              <CheckCircle2 className="size-4" />
              {adding ? "Adding…" : `Add ${chosen.length} to My PO`}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/** One row read off a PO: the sheet row to check, beside what the PO said. */
function ReadRow({
  item,
  merchandiser,
  ticked,
  tickable = true,
  onTick,
  byKey,
  labels,
  onCell,
  onMonth,
}: {
  item: ImportItem
  merchandiser: string
  ticked: boolean
  tickable?: boolean
  onTick: (on: boolean) => void
  byKey: Map<string, ScheduleColumn>
  labels: string[]
  onCell: (key: string, value: string) => void
  onMonth: (month: string) => void
}) {
  const reading = item.reading
  const missing = item.mode === "new" ? missingOf(item) : []

  // The whole order form, filled from this reading — in a tab of its own, so
  // the other readings here stay as they are.
  const fullForm = (() => {
    if (item.mode === "update" && item.poId) return `/merchandise/orders/${item.poId}/edit`
    if (!reading) return null
    const query = new URLSearchParams({ reading: String(reading.stagingId), merch: merchandiser, back: "my-po" })
    if (reading.styleOf && item.cells.style_no) query.set("style", item.cells.style_no)
    return `/merchandise/orders/new?${query.toString()}`
  })()
  const later = LATER.map((section) => ({ ...section, keys: section.keys.filter((key) => byKey.has(key)) })).filter((section) => section.keys.length)
  const filledLater = later.reduce((sum, section) => sum + section.keys.filter((key) => item.cells[key]).length, 0)
  // Open where the PO already filled some of it, so nothing read is out of sight.
  const [more, setMore] = useState(filledLater > 0)
  const listId = `byr-${item.id}`

  return (
    <div className="border-b border-border last:border-b-0">
      {/* The row's own heading: tick, what it is, where it goes. */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <label className="inline-flex cursor-pointer items-center gap-2">
          {tickable ? (
            <input type="checkbox" className="size-4 accent-emerald-600" checked={ticked} onChange={(event) => onTick(event.target.checked)} />
          ) : null}
          <span className="text-sm font-semibold">{item.cells.style_no ?? "Style not found"}</span>
        </label>
        {item.mode === "new" ? (
          <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">NEW ORDER</span>
        ) : (
          <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">CHANGES TO YOUR ORDER</span>
        )}
        {reading?.styleOf && (
          <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-800 dark:border-violet-400/30 dark:bg-violet-400/10 dark:text-violet-200">
            Style {reading.styleOf.index + 1} of {reading.styleOf.count}
          </span>
        )}
        {missing.length === 0 && item.mode === "new" ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200">
            <CheckCircle2 className="size-3" /> Ready for the sheet
          </span>
        ) : missing.length > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-400/15 dark:text-rose-200">
            <AlertTriangle className="size-3" /> Fill in {missing.map((key) => byKey.get(key)?.head ?? key).join(", ")}
          </span>
        ) : null}
        {fullForm ? (
          <Link
            to={fullForm}
            target="_blank"
            rel="noreferrer"
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 px-3 text-sm font-medium text-white shadow-sm hover:from-indigo-700 hover:to-violet-700"
          >
            <ExternalLink className="size-3.5" />
            {item.mode === "update" ? "Open the order to edit" : "Open in the full order form"}
          </Link>
        ) : null}
        <label className="inline-flex items-center gap-2 text-xs">
          <span className="font-semibold text-muted-foreground">Month sheet</span>
          <input
            type="month"
            value={item.month}
            disabled={item.mode === "update"}
            onChange={(event) => event.target.value && onMonth(event.target.value)}
            className="h-8 rounded-lg border border-input bg-background px-2 text-xs dark:[color-scheme:dark]"
          />
          <span className="hidden rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 sm:inline dark:bg-slate-400/15 dark:text-slate-200">
            {monthName(item.month)}
          </span>
        </label>
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="min-w-0 space-y-3">
          {item.mode === "update" && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs dark:border-amber-400/30 dark:bg-amber-400/10">
              <p className="mb-2 font-semibold text-amber-900 dark:text-amber-100">
                Already on your sheet as {String(item.cells.style_no ?? "")}. These would change:
              </p>
              {item.changes.length === 0 ? (
                <p className="text-amber-800 dark:text-amber-200">Nothing — the sheet already says what the PO says.</p>
              ) : (
                <ul className="space-y-1.5">
                  {item.changes.map((change) => (
                    <li key={change.column} className="grid items-center gap-2 sm:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)]">
                      <b className="truncate" title={change.head}>
                        {change.head}
                      </b>
                      <span className="truncate text-muted-foreground line-through">{change.was ?? "(blank)"}</span>
                      <input
                        value={change.now}
                        onChange={(event) => onCell(change.column, event.target.value)}
                        className="h-8 min-w-0 rounded-lg border border-amber-300 bg-background px-2 dark:border-amber-400/40"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {item.mode === "new" && (
            <>
              <SectionCard section={FROM_PO} byKey={byKey} item={item} labels={labels} listId={listId} onCell={onCell} />

              <button
                type="button"
                onClick={() => setMore((value) => !value)}
                className="flex w-full items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2 text-left text-xs font-semibold text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              >
                <Sparkles className="size-3.5 text-violet-500" />
                Fill in the rest now — yarn, trims, approval
                <span className="font-normal">{filledLater ? `(${filledLater} filled)` : "(optional — usually done later)"}</span>
                <ChevronDown className={cn("ml-auto size-4 transition", more && "rotate-180")} />
              </button>

              {more &&
                later.map((section) => (
                  <SectionCard key={section.id} section={section} byKey={byKey} item={item} labels={labels} listId={listId} onCell={onCell} />
                ))}
            </>
          )}

          {item.notes.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
              {item.notes.map((note) => (
                <li key={note} className="flex gap-1.5">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  {note}
                </li>
              ))}
            </ul>
          )}
        </div>

        {reading && <WhatThePoSays item={item} />}
      </div>
    </div>
  )
}

function SectionCard({
  section,
  byKey,
  item,
  labels,
  listId,
  onCell,
}: {
  section: Section
  byKey: Map<string, ScheduleColumn>
  item: ImportItem
  labels: string[]
  listId: string
  onCell: (key: string, value: string) => void
}) {
  const tone = SECTION_TONES[section.tone]
  const Icon = section.icon
  const keys = section.keys.filter((key) => byKey.has(key))

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background">
      <div className={cn("flex items-center gap-2 bg-gradient-to-r px-3 py-2", tone.band)}>
        <span className={cn("grid size-6 place-items-center rounded-md", tone.icon)}>
          <Icon className="size-3.5" />
        </span>
        <h3 className="text-sm font-semibold">{section.title}</h3>
        {section.id === "po" && <span className="text-[11px] text-muted-foreground">Read off the PO — check each against the paper.</span>}
      </div>
      <div className="grid gap-x-3 gap-y-2.5 p-3 sm:grid-cols-2">
        {keys.map((key) => (
          <Cell
            key={key}
            column={byKey.get(key) as ScheduleColumn}
            value={item.cells[key] ?? ""}
            wide={section.wide?.includes(key)}
            needed={item.mode === "new" && NEEDED.includes(key)}
            confidence={item.reading?.confidence[key]}
            sourceLabel={item.reading?.label[key]}
            tone={tone.sl}
            list={key === "buyer_name" && labels.length ? listId : undefined}
            onChange={(value) => onCell(key, value)}
          />
        ))}
      </div>
      {section.id === "po" && labels.length > 0 && (
        <datalist id={listId}>
          {labels.slice(0, 300).map((label) => (
            <option key={label} value={label} />
          ))}
        </datalist>
      )}
    </div>
  )
}

function Cell({
  column,
  value,
  wide,
  needed,
  confidence,
  sourceLabel,
  tone,
  list,
  onChange,
}: {
  column: ScheduleColumn
  value: string
  wide?: boolean
  needed: boolean
  confidence?: number
  sourceLabel?: string
  tone: string
  list?: string
  onChange: (value: string) => void
}) {
  const sheet = SHEET[column.key]
  const empty = value.trim() === ""
  const unsure = !empty && confidence !== undefined && confidence < 80
  const worked = column.key === "total_minutes"
  const id = useId()

  return (
    <label htmlFor={id} className={cn("flex min-w-0 flex-col gap-1", wide && "sm:col-span-2")}>
      <span className="flex min-w-0 items-center gap-1.5">
        {sheet && <span className={cn("shrink-0 rounded px-1 font-mono text-[10px] font-bold", tone)}>{sheet.sl}</span>}
        <span className="truncate text-xs font-semibold" title={column.head}>
          {column.head}
        </span>
        {needed && <span className="text-rose-600">*</span>}
        {!empty && confidence !== undefined && (
          <span
            title={sourceLabel ? `Read from "${sourceLabel}"` : undefined}
            className={cn(
              "ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold",
              unsure
                ? "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200"
                : "bg-sky-100 text-sky-800 dark:bg-sky-400/15 dark:text-sky-200"
            )}
          >
            {unsure ? `Check · ${Math.round(confidence)}%` : "From PO"}
          </span>
        )}
        {worked && <span className="ml-auto shrink-0 rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-semibold text-slate-700 dark:bg-slate-400/15 dark:text-slate-200">Auto</span>}
      </span>
      {sheet && <span className="-mt-0.5 truncate text-[11px] text-muted-foreground">{sheet.full}</span>}
      <input
        id={id}
        type={column.type === "date" ? "date" : column.type === "number" ? "number" : "text"}
        inputMode={column.type === "number" ? "decimal" : undefined}
        value={column.type === "date" ? value.slice(0, 10) : value}
        list={list}
        readOnly={worked}
        maxLength={column.max}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          "h-9 w-full min-w-0 rounded-lg border bg-background px-2.5 text-sm outline-none transition focus:ring-2 dark:[color-scheme:dark]",
          needed && empty
            ? "border-rose-300 bg-rose-50/50 focus:ring-rose-300 dark:border-rose-400/40 dark:bg-rose-400/5"
            : unsure
              ? "border-amber-300 bg-amber-50/40 focus:ring-amber-300 dark:border-amber-400/40 dark:bg-amber-400/5"
              : "border-input focus:ring-ring/40",
          worked && "bg-muted text-muted-foreground"
        )}
      />
    </label>
  )
}

/** The buyer PO's own words beside the row, so the row is checked against the paper. */
function WhatThePoSays({ item }: { item: ImportItem }) {
  const reading = item.reading
  if (!reading) return null

  const lines = reading.lines.filter((line) => (line.quantity ?? 0) > 0)
  const colours = [...new Set(lines.map((line) => line.colour_text?.trim() || "—"))]
  const sizes = [...new Set(lines.map((line) => line.size_text?.trim() || "—"))]
  const quantityAt = (colour: string, size: string) =>
    lines
      .filter((line) => (line.colour_text?.trim() || "—") === colour && (line.size_text?.trim() || "—") === size)
      .reduce((sum, line) => sum + (line.quantity ?? 0), 0)
  const total = lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0)
  const matrix = colours.length * sizes.length <= 80 && sizes.length <= 10

  const facts: [string, string | null][] = [
    ["Buyer", reading.buyer],
    ["PO number", reading.poNumber],
    ["Order date", reading.orderDate ? formatDate(reading.orderDate) : null],
    ["Delivery", reading.deliveryDate ? formatDate(reading.deliveryDate) : null],
    ["Unit price", reading.unitPrice ? `${reading.unitPrice}${reading.currency ? ` ${reading.currency}` : ""}` : null],
  ]

  // Everything else the PO said, by section; what is already above is not repeated.
  const shown = new Set(["po_number", "order_date", "delivery_date", "unit_price", "currency"])
  const groups = PO_SECTIONS.map((section) => ({
    ...section,
    fields: reading.fields.filter((field) => field.section === section.id && !shown.has(field.key)),
  })).filter((group) => group.fields.length > 0)

  return (
    <aside className="min-w-0 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 text-xs dark:border-indigo-400/25 dark:bg-indigo-400/5">
      <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-indigo-800 uppercase dark:text-indigo-200">
        <FileText className="size-3.5" /> What the PO says
      </p>
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 gap-y-1">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={cn("truncate font-semibold", !value && "font-normal text-muted-foreground/70")} title={value ?? undefined}>
              {value ?? "not on the PO"}
            </dd>
          </div>
        ))}
      </dl>

      {groups.map((group) => (
        <div key={group.id} className="space-y-1">
          <p className="text-[10px] font-bold tracking-wide text-indigo-700/80 uppercase dark:text-indigo-300/80">{group.title}</p>
          <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 gap-y-1">
            {group.fields.map((field) => (
              <div key={field.key} className="contents">
                <dt className="text-muted-foreground">{field.label}</dt>
                <dd
                  className={cn("font-medium break-words", field.confidence !== null && field.confidence < 80 && "text-amber-800 dark:text-amber-200")}
                  title={field.confidence !== null ? `${Math.round(field.confidence)}% sure` : undefined}
                >
                  {fieldValue(field.key, field.value)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}

      {lines.length > 0 && (
        <div className="space-y-1.5">
          <p className="font-semibold">
            Colours & sizes <span className="font-normal text-muted-foreground">· {total.toLocaleString()} pcs</span>
          </p>
          {matrix ? (
            <div className="overflow-x-auto rounded-lg border border-indigo-200 bg-background dark:border-indigo-400/25">
              <table className="w-full text-[11px] tabular-nums">
                <thead>
                  <tr className="bg-indigo-100/70 dark:bg-indigo-400/10">
                    <th className="px-1.5 py-1 text-left font-semibold">Colour</th>
                    {sizes.map((size) => (
                      <th key={size} className="px-1.5 py-1 text-right font-semibold">
                        {size}
                      </th>
                    ))}
                    <th className="px-1.5 py-1 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {colours.map((colour) => (
                    <tr key={colour} className="border-t border-indigo-100 dark:border-indigo-400/15">
                      <td className="max-w-[6rem] truncate px-1.5 py-1" title={colour}>
                        {colour}
                      </td>
                      {sizes.map((size) => {
                        const qty = quantityAt(colour, size)
                        return (
                          <td key={size} className={cn("px-1.5 py-1 text-right", !qty && "text-muted-foreground/50")}>
                            {qty ? qty.toLocaleString() : "·"}
                          </td>
                        )
                      })}
                      <td className="px-1.5 py-1 text-right font-semibold">
                        {sizes.reduce((sum, size) => sum + quantityAt(colour, size), 0).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-muted-foreground">
              {lines.length} lines across {colours.length} colours and {sizes.length} sizes.
            </p>
          )}
        </div>
      )}

      <Link
        to={`/merchandise/po-documents/${reading.stagingId}`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
      >
        <ExternalLink className="size-3.5" /> Open the full reading{reading.pages ? ` · ${reading.pages} page${reading.pages === 1 ? "" : "s"}` : ""}
      </Link>

      {reading.warnings.length > 0 && (
        <ul className="space-y-1 text-amber-900 dark:text-amber-200">
          {reading.warnings.map((warning) => (
            <li key={warning} className="flex gap-1.5">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              {warning}
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}
