import { useEffect, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router"
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core"
import coreEnUS from "@univerjs/preset-sheets-core/locales/en-US"
import { UniverSheetsFilterPreset } from "@univerjs/preset-sheets-filter"
import filterEnUS from "@univerjs/preset-sheets-filter/locales/en-US"
import { UniverSheetsFindReplacePreset } from "@univerjs/preset-sheets-find-replace"
import findReplaceEnUS from "@univerjs/preset-sheets-find-replace/locales/en-US"
import { UniverSheetsSortPreset } from "@univerjs/preset-sheets-sort"
import sortEnUS from "@univerjs/preset-sheets-sort/locales/en-US"
import {
  CommandType,
  createUniver,
  LocaleType,
  mergeLocales,
  type ICellData,
  type IStyleData,
  type IWorkbookData,
  type IWorksheetData,
  type Nullable,
} from "@univerjs/presets"

import "@univerjs/preset-sheets-core/lib/index.css"
import "@univerjs/preset-sheets-filter/lib/index.css"
import "@univerjs/preset-sheets-sort/lib/index.css"
import "@univerjs/preset-sheets-find-replace/lib/index.css"

import { Plus } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { api, toApiError } from "@/lib/api"

import type { ScheduleChange } from "./schedule-api"
import { ApprovalsLegend, ChangeHoverCard } from "./schedule-approvals"
import { downloadAsExcel } from "./schedule-export"
import { cellOf, dateOfSerial, type HighlightKey, type ScheduleColumn, type ScheduleRow } from "./schedule-fields"
import type { ImportItem, KnownOrder } from "./my-po-import"
import { MyPoRowActions } from "./MyPoRowActions"
import { MyPoUpload } from "./MyPoUpload"
import { cellKey, DRAFT_CELL, DRAFT_EDGE, paintWaitingCells, waitingText, type Paint } from "./schedule-paint"

/**
 * My PO: the master schedule cut down to one merchandiser.
 *
 * The GM's workbook carries every merchandiser's rows; this is the same
 * schedule with only the signed-in merchandiser's orders on it, a sheet a
 * month, under the sheet's own twenty-six headings and in the sheet's colours.
 *
 * It is theirs to work on. What they type stays here, kept as a draft, and
 * reaches nothing else; when they are ready they pick the rows and send them,
 * and each edit then waits for the GM like any other change to the schedule.
 */

type Draft = { po_id: number; column: string; value: string | null }

/** A row typed under their orders and not sent: not an order yet. */
type NewRowDraft = { key: string; month: string; cells: Record<string, string | null> }

type Mine = {
  merchandiser: string | null
  new_rows: NewRowDraft[]
  months: { key: string; label: string; rows: ScheduleRow[] }[]
  columns: ScheduleColumn[]
  key: HighlightKey[]
  changes: ScheduleChange[]
  drafts: Draft[]
}

// Left-aligned: the first columns stay put while the rest scroll, and a
// centred title would sit out of sight across the scrolled part.
const TITLE: IStyleData = { bl: 1, fs: 14, ht: 1, vt: 2, bg: { rgb: "#FFFF00" } }
const THIN = { s: 1, cl: { rgb: "#000000" } }
const HEADING: IStyleData = {
  bl: 1, fs: 10, ht: 2, vt: 2, tb: 3, bg: { rgb: "#FFF2CC" },
  bd: { t: THIN, r: THIN, b: { s: 8, cl: { rgb: "#000000" } }, l: THIN },
}
const BODY: IStyleData = { fs: 10, ht: 2, vt: 2, tb: 3, bd: { t: THIN, r: THIN, b: THIN, l: THIN } }

/** The rows below the title and the headings. */
const FIRST_ROW = 2

/** Worked out, not typed: SL is the row's place and TTL MIN is quantity times minutes. */
const NOT_TYPED = new Set(["sl", "total_minutes"])

/** Changes that are the sheet working, not somebody changing what it holds. */
const NOT_AN_EDIT = /^sheet\.mutation\.(set-worksheet-row-auto-height|set-worksheet-row-height|set-worksheet-col-width|set-selections|set-worksheet-activate|set-frozen)/

/** The draft that says a row was deleted here: asking for the order to come off the schedule. */
const REMOVE = "__remove"

/** Where the choice to mark edits or not is remembered. */
const MARK_EDITS = "my-po-mark-edits"

/** How long after the last keystroke what was typed is kept. */
const PAUSE = 800

type Place = { sheetId: string; row: number }

/**
 * A row with edits not yet sent, as the Send list shows it: an order of theirs
 * ("po:123"), or a new row typed under them ("new:2026-10:1").
 */
type EditedRow = { id: string; style: string; month: string; heads: string[]; isNew: boolean }

/**
 * One thing to send: a cell edited on an order of theirs ("cell:123:remarks"),
 * or a whole new row ("new:2026-10:1"), as the Send list shows it.
 */
type SendItem = { id: string; style: string; month: string; what: string; isNew: boolean }

/** Where things are on the sheet now: their orders by the mark on SL, and any new rows. */
type Located = {
  orders: Map<number, Place>
  fresh: (NewRowDraft & Place)[]
}

const draftKey = (poId: number, column: string) => `${poId}:${column}`

/** A cell's value as the schedule keeps it: a date as 2026-10-02, blanks as nothing. */
function valueOfCell(column: ScheduleColumn, cell: Nullable<ICellData>): string | null {
  const raw = cell?.v ?? cell?.p?.body?.dataStream?.replace(/[\r\n]+$/, "") ?? null
  if (raw === null || raw === undefined || String(raw).trim() === "") return null

  if (column.type === "date" && typeof raw === "number") return dateOfSerial(raw) ?? String(raw)

  return String(raw).trim()
}

/** The same value either way it is written — 3000 and 3000.0, a date and its serial. */
function sameValue(column: ScheduleColumn, a: unknown, b: unknown): boolean {
  const norm = (value: unknown) => {
    if (value === null || value === undefined || String(value).trim() === "") return ""
    if (column.type === "number" && Number.isFinite(Number(value))) return String(Number(value))

    return String(value).trim()
  }

  return norm(a) === norm(b)
}

/** 2026-10 as the sheet names it: OCTOBER 2026. */
function monthLabel(key: string): string {
  return new Date(key + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }).toUpperCase()
}

/**
 * The month sheets: every month with an order of theirs, and every month a new
 * row was put on — one read off a buyer PO may be for a month they have nothing
 * in yet. At least this month, so there is always a sheet to start on.
 */
function monthsOf(mine: Mine): Mine["months"] {
  const months = new Map(mine.months.map((month) => [month.key, month]))

  for (const fresh of mine.new_rows) {
    if (!months.has(fresh.month)) months.set(fresh.month, { key: fresh.month, label: monthLabel(fresh.month), rows: [] })
  }

  if (months.size === 0) {
    const now = new Date().toISOString().slice(0, 7)
    months.set(now, { key: now, label: monthLabel(now), rows: [] })
  }

  return [...months.values()].sort((a, b) => a.key.localeCompare(b.key))
}

/** The workbook: a sheet a month, the merchandiser's rows on each, with what they typed in place. */
function workbookOf(mine: Mine): { data: Partial<IWorkbookData>; rowOf: Map<number, Place> } {
  const sheets: Record<string, Partial<IWorksheetData>> = {}
  const rowOf = new Map<number, Place>()
  const { columns } = mine
  const fill = new Map(mine.key.map((entry) => [entry.highlight, entry]))
  const typed = new Map(mine.drafts.map((draft) => [draftKey(draft.po_id, draft.column), draft.value]))
  const deleted = new Set(mine.drafts.filter((draft) => draft.column === REMOVE).map((draft) => draft.po_id))

  for (const month of monthsOf(mine)) {
    // A row deleted here stays deleted: it is not put back on the sheet.
    const placed = month.rows.filter((order) => !deleted.has(Number(order.po_id)))
    const id = `my-po-${month.key}`
    const cells: Record<number, Record<number, ICellData>> = { 0: {}, 1: {} }

    cells[0][0] = { v: `MY PO · ${(mine.merchandiser ?? "").toUpperCase()} · ${month.label}`, t: 1, s: TITLE }
    columns.forEach((column, c) => {
      cells[1][c] = { v: column.head, t: 1, s: HEADING }
    })

    placed.forEach((order, index) => {
      const row = FIRST_ROW + index
      const colour = order.highlight ? fill.get(String(order.highlight)) : undefined
      cells[row] = {}
      rowOf.set(Number(order.po_id), { sheetId: id, row })

      columns.forEach((column, c) => {
        const key = draftKey(Number(order.po_id), column.key)
        const value = typed.has(key) ? typed.get(key) : (order as Record<string, unknown>)[column.key]
        const patch = cellOf(column, value)
        const style: IStyleData = { ...BODY }

        if (colour) style.bg = { rgb: colour.fill_hex }
        // Written the way the factory writes a date: 02.10.26.
        if (column.type === "date") style.n = { pattern: "dd.mm.yy" }
        if (order.awareness && (column.key === "buyer_name" || column.key === "style_no")) style.cl = { rgb: "#FF0000" }

        cells[row][c] = { v: patch.v, t: patch.t ?? undefined, s: style }
      })

      // The order the row is, carried on SL so it follows the row when rows
      // are inserted, sorted or filtered — the row number does not.
      cells[row][0] = { ...cells[row][0], custom: { po: Number(order.po_id) } }
    })

    // New rows they typed and have not sent, under their orders.
    const fresh = mine.new_rows
      .filter((draft) => draft.month === month.key)
      .sort((a, b) => Number(a.key.split(":")[1]) - Number(b.key.split(":")[1]))
    fresh.forEach((draft, index) => {
      const row = FIRST_ROW + placed.length + index
      cells[row] = {}

      columns.forEach((column, c) => {
        const patch = cellOf(column, draft.cells[column.key] ?? null)
        const style: IStyleData = { ...BODY }
        if (column.type === "date") style.n = { pattern: "dd.mm.yy" }

        cells[row][c] = { v: patch.v, t: patch.t ?? undefined, s: style }
      })
    })

    sheets[id] = {
      id,
      name: month.label,
      // Room under the orders for new ones.
      rowCount: Math.max(60, FIRST_ROW + month.rows.length + fresh.length + 40),
      columnCount: columns.length + 2,
      cellData: cells,
      columnData: Object.fromEntries(columns.map((column, c) => [c, { w: Math.max(50, Math.round(column.width * 0.8)) }])),
      // Tall enough for a style number on two lines, as on the GM's sheet.
      rowData: Object.fromEntries([
        [0, { h: 30 }],
        [1, { h: 64 }],
        ...[...placed, ...fresh].map((_, index) => [FIRST_ROW + index, { h: 50 }]),
      ]),
      mergeData: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: columns.length - 1 }],
      freeze: { xSplit: 3, ySplit: FIRST_ROW, startRow: FIRST_ROW, startColumn: 3 },
    }
  }

  return {
    data: { id: "my-po", name: "MY PO", sheetOrder: Object.keys(sheets), sheets, styles: {} },
    rowOf,
  }
}

type Status =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "empty"; who: string }
  | { kind: "open"; orders: number; who: string }

export default function MyPoSheet() {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<Status>({ kind: "loading" })
  const [changes, setChanges] = useState<ScheduleChange[]>([])
  const [editedRows, setEditedRows] = useState<EditedRow[]>([])
  // The Send list, open, with the rows ticked to go.
  // What is selected on the sheet that can be sent, and the Send list, open.
  const [selected, setSelected] = useState(0)
  // The order the cursor is on: the PO list's row buttons act on it.
  const [focus, setFocus] = useState<{ poId: number; style: string } | null>(null)
  const removeRow = useRef<((poId: number) => Promise<void>) | null>(null)
  // Whether what they typed is marked in blue. Their choice, kept in this browser.
  const [marking, setMarking] = useState(() => {
    try {
      return window.localStorage.getItem(MARK_EDITS) !== "off"
    } catch {
      return true
    }
  })
  const markingNow = useRef(marking)
  // Rows deleted here and not yet sent, and their list, open.
  const [deletedRows, setDeletedRows] = useState<{ poId: number; style: string; month: string }[]>([])
  const [deletedList, setDeletedList] = useState<Set<number> | null>(null)
  const restoreRows = useRef<((poIds: number[]) => Promise<void>) | null>(null)
  const sendRemovals = useRef<((poIds: number[]) => Promise<void>) | null>(null)
  const repaint = useRef<(() => void) | null>(null)
  const [picker, setPicker] = useState<{ items: SendItem[]; ticked: Set<string> } | null>(null)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [hover, setHover] = useState<{ ids: number[]; x: number; y: number } | null>(null)
  const [downloading, setDownloading] = useState(false)
  const pointer = useRef({ x: 0, y: 0 })
  const overCard = useRef(false)
  const hideTimer = useRef<number | undefined>(undefined)
  const show = useRef<((change: ScheduleChange) => void) | null>(null)
  const download = useRef<(() => Promise<void>) | null>(null)
  // Reading buyer POs onto the sheet.
  // Opened straight away when sent here to read a buyer PO (?upload=1) — the
  // old "Read a Buyer PO" page and the PO list's button come here.
  const [search, setSearch] = useSearchParams()
  const [uploading, setUploadingState] = useState(() => search.get("upload") === "1")
  const setUploading = (open: boolean) => {
    setUploadingState(open)
    if (!open && search.has("upload")) {
      search.delete("upload")
      setSearch(search, { replace: true })
    }
  }
  const [sheetColumns, setSheetColumns] = useState<ScheduleColumn[]>([])
  const [known, setKnown] = useState<KnownOrder[]>([])
  const importRows = useRef<((items: ImportItem[]) => Promise<void>) | null>(null)
  const send = useRef<((ids: string[]) => Promise<void>) | null>(null)
  const pick = useRef<(() => Promise<void>) | null>(null)
  const showRow = useRef<((id: string) => void) | null>(null)

  useEffect(() => {
    let closed = false
    let close = () => {}

    void (async () => {
      let mine: Mine

      try {
        mine = (await api.get("/my-orders/schedule", { timeout: 120000 })).data.data as Mine
      } catch (error) {
        if (!closed) setStatus({ kind: "failed", message: toApiError(error).message })
        return
      }

      const who = mine.merchandiser ?? "you"
      const orders = mine.months.reduce((sum, month) => sum + month.rows.length, 0)

      if (closed) return
      // Nothing of theirs yet is still a sheet to work on: a buyer PO can be read onto it.
      if (!host.current) return
      const months = monthsOf(mine)

      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: mergeLocales(coreEnUS, filterEnUS, sortEnUS, findReplaceEnUS) },
        presets: [
          UniverSheetsCorePreset({ container: host.current }),
          UniverSheetsFilterPreset(),
          UniverSheetsSortPreset(),
          UniverSheetsFindReplacePreset(),
        ],
      })

      const { data } = workbookOf(mine)
      const book = univerAPI.createWorkbook(data)
      const { columns } = mine
      const master = new Map(mine.months.flatMap((month) => month.rows.map((row) => [Number(row.po_id), row] as const)))

      // What they have typed and not sent, as the server keeps it.
      let drafts = new Map(
        mine.drafts.filter((draft) => draft.column !== REMOVE).map((draft) => [draftKey(draft.po_id, draft.column), draft.value])
      )
      let deleted = new Set(mine.drafts.filter((draft) => draft.column === REMOVE).map((draft) => draft.po_id))
      const monthOfOrder = new Map(mine.months.flatMap((month) => month.rows.map((row) => [Number(row.po_id), month.label] as const)))

      // Waiting for the GM, marked as on the GM's sheet; typed and not sent, in blue.
      const painter = paintWaitingCells(univer)
      const at = new Map<string, number[]>()
      const placeOf = new Map<number, { sheetId: string; row: number; column: number }>()
      const columnOf = new Map(columns.map((column, c) => [column.key, c]))
      const labelOf = new Map(months.map((month) => [month.key, month.label]))

      /**
       * Read the sheets: where each of their orders is now, by the mark on its
       * SL, and every other row with something typed in it — a new order.
       */
      const scan = (): Located => {
        const orders = new Map<number, Place>()
        const fresh: (NewRowDraft & Place)[] = []

        for (const month of months) {
          const sheetId = `my-po-${month.key}`
          const ws = book.getSheetBySheetId(sheetId)?.getSheet()
          if (!ws) continue

          let count = 0
          for (let row = FIRST_ROW; row < ws.getRowCount(); row += 1) {
            // The first row carrying an order's mark is that order; a copy of
            // the row pasted elsewhere is a new one.
            const marked = ws.getCellRaw(row, 0)?.custom?.po
            if (typeof marked === "number" && !orders.has(marked)) {
              orders.set(marked, { sheetId, row })
              continue
            }

            const cells: Record<string, string | null> = {}
            columns.forEach((column, c) => {
              if (NOT_TYPED.has(column.key)) return
              const value = valueOfCell(column, ws.getCellRaw(row, c))
              if (value !== null) cells[column.key] = value
            })

            if (Object.keys(cells).length > 0) {
              count += 1
              fresh.push({ key: `${month.key}:${count}`, month: month.key, cells, sheetId, row })
            }
          }
        }

        return { orders, fresh }
      }

      let located = scan()
      const shapeOf = (fresh: Located["fresh"]) => JSON.stringify(fresh.map(({ key, month, cells }) => ({ key, month, cells })))
      let sentNew = shapeOf(located.fresh)

      // Set once the sheet can be read for what is selected; painting calls it.
      let countSelected: () => void = () => {}

      const paint = () => {
        const paints = new Map<string, Paint>()

        // Turned off, edits are still kept and can still be sent; they are
        // simply not marked.
        if (markingNow.current) {
          for (const key of drafts.keys()) {
            const [poId, column] = key.split(":")
            const place = located.orders.get(Number(poId))
            const c = columnOf.get(column)
            if (place && c !== undefined) paints.set(cellKey(place.sheetId, place.row, c), { kind: "draft" })
          }

          for (const fresh of located.fresh) {
            for (const column of Object.keys(fresh.cells)) {
              const c = columnOf.get(column)
              if (c !== undefined) paints.set(cellKey(fresh.sheetId, fresh.row, c), { kind: "draft" })
            }
          }
        }

        at.clear()
        for (const change of mine.changes) {
          const place = located.orders.get(change.po_id)
          if (!place) continue

          const own = change.column ? columnOf.get(change.column) : undefined
          const column = own ?? 0
          const key = cellKey(place.sheetId, place.row, column)

          // Asked to come off the schedule: the whole row says so.
          if (change.kind === "remove_row") {
            columns.forEach((_, c) => {
              const cell = cellKey(place.sheetId, place.row, c)
              paints.set(cell, c === 0 ? { kind: "gone", text: "DELETE?" } : { kind: "gone" })
              at.set(cell, [...(at.get(cell) ?? []), change.request_id])
            })
            placeOf.set(change.request_id, { ...place, column: 0 })
            continue
          }

          // A cell typed on again since it was sent shows what is typed now.
          if (!paints.has(key)) {
            paints.set(
              key,
              change.kind === "new_row" ? { kind: "row", text: "NEW" } : own === undefined ? { kind: "cell" } : { kind: "cell", text: waitingText(change) }
            )
          }
          at.set(key, [...(at.get(key) ?? []), change.request_id])
          placeOf.set(change.request_id, { ...place, column })
        }

        painter.set(paints)
        countSelected()

        setDeletedRows(
          [...deleted].map((poId) => {
            const order = master.get(poId) as Record<string, unknown> | undefined
            return { poId, style: String(order?.style_no ?? order?.po_number ?? poId), month: monthOfOrder.get(poId) ?? "" }
          })
        )
        // Not drawn yet on the first pass; the sheet picks the paint up as it draws.
        try {
          book.getActiveSheet().refreshCanvas()
        } catch {
          /* drawn shortly */
        }

        // The edited rows, for the Send list: which order, which month, which columns.
        const byRow = new Map<number, string[]>()
        for (const key of drafts.keys()) {
          const [poId, column] = key.split(":")
          const head = columns[columnOf.get(column) ?? -1]?.head ?? column
          byRow.set(Number(poId), [...(byRow.get(Number(poId)) ?? []), head])
        }

        setEditedRows([
          ...[...byRow.entries()].map(([poId, heads]) => {
            const order = master.get(poId) as Record<string, unknown> | undefined
            const place = located.orders.get(poId)

            return {
              id: `po:${poId}`,
              style: String(order?.style_no ?? order?.po_number ?? poId),
              month: place ? (book.getSheetBySheetId(place.sheetId)?.getSheetName() ?? "") : "",
              heads,
              isNew: false,
            }
          }),
          ...located.fresh.map((fresh) => ({
            id: `new:${fresh.key}`,
            style: String(fresh.cells.style_no ?? fresh.cells.buyer_name ?? "New order"),
            month: labelOf.get(fresh.month) ?? fresh.month,
            heads: Object.keys(fresh.cells).map((column) => columns[columnOf.get(column) ?? -1]?.head ?? column),
            isNew: true,
          })),
        ])
      }

      paint()
      repaint.current = paint
      setChanges(mine.changes)

      /** Read every row of theirs off the sheet and keep what differs from the schedule. */
      const typedNow = () => {
        const now = new Map<string, string | null>()

        for (const [poId, place] of located.orders) {
          const ws = book.getSheetBySheetId(place.sheetId)?.getSheet()
          const order = master.get(poId)
          if (!ws || !order) continue

          columns.forEach((column, c) => {
            if (NOT_TYPED.has(column.key)) return

            const value = valueOfCell(column, ws.getCellRaw(place.row, c))
            if (!sameValue(column, value, (order as Record<string, unknown>)[column.key])) now.set(draftKey(poId, column.key), value)
          })
        }

        return now
      }

      let timer: number | undefined
      let keeping: Promise<void> = Promise.resolve()

      /** Send the server what changed since it last heard: new edits, and edits put back. */
      const keep = () => {
        keeping = keeping.then(async () => {
          let now: Map<string, string | null>
          try {
            located = scan()
            now = typedNow()
          } catch {
            // The sheet is already gone: nothing more to read off it.
            return
          }
          const cells: Draft[] = []

          // Every order of theirs no longer on the sheet was deleted here.
          const gone = new Set([...master.keys()].filter((poId) => !located.orders.has(poId)))
          for (const poId of gone) {
            if (!deleted.has(poId)) cells.push({ po_id: poId, column: REMOVE, value: "1" })
          }

          for (const [key, value] of now) {
            if (!drafts.has(key) || drafts.get(key) !== value) {
              const [poId, column] = key.split(":")
              cells.push({ po_id: Number(poId), column, value })
            }
          }

          for (const key of drafts.keys()) {
            // A deleted row's edits wait with it, in case it is put back.
            if (gone.has(Number(key.split(":")[0]))) {
              now.set(key, drafts.get(key) ?? null)
              continue
            }

            if (!now.has(key)) {
              const [poId, column] = key.split(":")
              const order = master.get(Number(poId)) as Record<string, unknown> | undefined
              cells.push({ po_id: Number(poId), column, value: (order?.[column] as string | null | undefined) ?? null })
            }
          }

          const shape = shapeOf(located.fresh)
          if (cells.length === 0 && shape === sentNew) {
            if (!closed) paint()
            return
          }

          setSaving(true)
          try {
            if (cells.length > 0) await api.put("/my-orders/drafts", { cells })
            drafts = now
            deleted = gone

            // New rows go as a whole: they are known by where they are.
            if (shape !== sentNew) {
              await api.put("/my-orders/new-rows", { rows: JSON.parse(shape) })
              sentNew = shape
            }

            if (!closed) paint()
          } catch (error) {
            toast.error(`Not kept: ${toApiError(error).message}`)
          } finally {
            if (!closed) setSaving(false)
          }
        })

        return keeping
      }

      // Anything that changes what the sheet holds — typing, a paste, a cut
      // and paste, rows put in or taken out — is a reason to look again.
      const typing = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
        if (event.type !== CommandType.MUTATION || !event.id.startsWith("sheet.mutation.") || NOT_AN_EDIT.test(event.id)) return

        window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          timer = undefined
          void keep()
        }, PAUSE)
      })

      /**
       * What can be sent out of what is selected on the sheet: each edited
       * cell inside the selection, and each new row any of whose cells is in
       * it — a new order goes whole or not at all. Nothing outside it.
       */
      const selectedItems = (): SendItem[] => {
        const sheet = book.getActiveSheet()
        const sheetId = sheet.getSheetId()
        const orderAt = new Map([...located.orders.entries()].filter(([, place]) => place.sheetId === sheetId).map(([poId, place]) => [place.row, poId]))
        const freshAt = new Map(located.fresh.filter((fresh) => fresh.sheetId === sheetId).map((fresh) => [fresh.row, fresh]))
        const items = new Map<string, SendItem>()
        const month = sheet.getSheetName()

        for (const range of sheet.getSelection()?.getActiveRangeList() ?? []) {
          for (let row = range.getRow(); row <= range.getLastRow(); row += 1) {
            const fresh = freshAt.get(row)
            if (fresh) {
              items.set(`new:${fresh.key}`, {
                id: `new:${fresh.key}`,
                style: String(fresh.cells.style_no ?? fresh.cells.buyer_name ?? "New order"),
                month,
                what: Object.keys(fresh.cells).map((column) => columns[columnOf.get(column) ?? -1]?.head ?? column).join(", "),
                isNew: true,
              })
              continue
            }

            const poId = orderAt.get(row)
            if (poId === undefined) continue
            const order = master.get(poId) as Record<string, unknown> | undefined

            for (let c = range.getColumn(); c <= range.getLastColumn(); c += 1) {
              const column = columns[c]
              if (!column || !drafts.has(draftKey(poId, column.key))) continue

              const was = order?.[column.key]
              const now = drafts.get(draftKey(poId, column.key))
              items.set(`cell:${poId}:${column.key}`, {
                id: `cell:${poId}:${column.key}`,
                style: String(order?.style_no ?? order?.po_number ?? poId),
                month,
                what: `${column.head}: ${was === null || was === undefined || was === "" ? "(blank)" : String(was)} → ${now ?? "(blank)"}`,
                isNew: false,
              })
            }
          }
        }

        return [...items.values()]
      }

      countSelected = () => {
        try {
          setSelected(selectedItems().length)
        } catch {
          setSelected(0)
        }

        // Which order the cursor is on, for the row buttons.
        try {
          const sheet = book.getActiveSheet()
          const sheetId = sheet.getSheetId()
          const row = sheet.getSelection()?.getActiveRange()?.getRow()
          const hit = row === undefined ? undefined : [...located.orders.entries()].find(([, place]) => place.sheetId === sheetId && place.row === row)
          if (!hit) {
            setFocus(null)
          } else {
            const order = master.get(hit[0]) as Record<string, unknown> | undefined
            const style = String(order?.style_no ?? order?.po_number ?? hit[0])
            setFocus((now) => (now?.poId === hit[0] ? now : { poId: hit[0], style }))
          }
        } catch {
          setFocus(null)
        }
      }

      /** The row button Delete: the row marked deleted, as deleting it by hand does. */
      removeRow.current = async (poId) => {
        window.clearTimeout(timer)
        timer = undefined
        await keep()
        await api.put("/my-orders/drafts", { cells: [{ po_id: poId, column: REMOVE, value: "1" }] })
        toast.success("Row deleted on My PO.", {
          description: "It is under Deleted rows. Send it there and the GM is asked to take it off the master schedule.",
        })
        setFocus(null)
        if (!closed) setGeneration((current) => current + 1)
      }

      setSheetColumns(columns)
      setKnown(
        mine.months.flatMap((month) =>
          month.rows.map((row) => ({ poId: Number(row.po_id), month: month.key, row: row as Record<string, unknown> }))
        )
      )

      /**
       * Put buyer POs read by OCR onto the sheet, as edits: a new order is a
       * new row on its month, changes to an order of theirs are edits on its
       * row. Nothing is sent.
       */
      importRows.current = async (items) => {
        window.clearTimeout(timer)
        timer = undefined
        await keep()

        const fresh = located.fresh.map(({ key, month, cells }) => ({ key, month, cells }))
        const used = new Map<string, number>()
        for (const row of fresh) used.set(row.month, Math.max(used.get(row.month) ?? 0, Number(row.key.split(":")[1]) || 0))

        const added = items.filter((item) => item.mode === "new")
        for (const item of added) {
          const n = (used.get(item.month) ?? 0) + 1
          used.set(item.month, n)
          fresh.push({ key: `${item.month}:${n}`, month: item.month, cells: item.cells })
        }

        const edits = items
          .filter((item) => item.mode === "update" && item.poId !== undefined)
          .flatMap((item) => item.changes.map((change) => ({ po_id: item.poId as number, column: change.column, value: change.now })))

        if (added.length > 0) await api.put("/my-orders/new-rows", { rows: fresh })
        if (edits.length > 0) await api.put("/my-orders/drafts", { cells: edits })

        toast.success(
          [added.length ? `${added.length} new order${added.length === 1 ? "" : "s"}` : "", edits.length ? `${edits.length} change${edits.length === 1 ? "" : "s"}` : ""]
            .filter(Boolean)
            .join(" and ") + " added to My PO.",
          { description: "They are edits on your sheet, not sent. Select them and press Send selected when ready." }
        )

        if (!closed) setGeneration((current) => current + 1)
      }

      /** Put deleted rows back: they come back on the sheet as they were. */
      restoreRows.current = async (poIds) => {
        await api.put("/my-orders/drafts", { cells: poIds.map((poId) => ({ po_id: poId, column: REMOVE, value: null })) })
        toast.success(`${poIds.length} row${poIds.length === 1 ? "" : "s"} put back.`)
        if (!closed) setGeneration((current) => current + 1)
      }

      /** Ask the GM to take these orders off the master schedule. */
      sendRemovals.current = async (poIds) => {
        const result = (
          await api.post("/my-orders/send", { cells: poIds.map((poId) => ({ po_id: poId, column: REMOVE })) })
        ).data.data as { removals: number }

        toast.success(`Sent to the master schedule: ${result.removals} order${result.removals === 1 ? "" : "s"} to take off.`, {
          description: "They stay on the schedule until the GM approves. The GM has been told.",
        })
        if (!closed) setGeneration((current) => current + 1)
      }

      // A selection made with the mouse or the keyboard is this operation;
      // counted once it has landed.
      const selecting = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
        if (event.id === "sheet.operation.set-selections") window.requestAnimationFrame(() => countSelected())
      })

      /** Open the Send list with what is selected; say how to select when nothing is. */
      pick.current = async () => {
        window.clearTimeout(timer)
        timer = undefined
        await keep()

        const items = selectedItems()

        if (items.length === 0) {
          toast.error("Select what to send first.", {
            description:
              drafts.size + located.fresh.length === 0
                ? "You have not edited or added anything yet."
                : "Click the blue cells you want to send, or click row numbers for whole rows (Ctrl+click to add more), then press Send selected.",
            duration: 8000,
          })
          return
        }

        setPicker({ items, ticked: new Set(items.map((item) => item.id)) })
      }

      showRow.current = (id) => {
        const place = id.startsWith("po:")
          ? located.orders.get(Number(id.slice(3)))
          : located.fresh.find((fresh) => `new:${fresh.key}` === id)
        const sheet = place ? book.getSheetBySheetId(place.sheetId) : null
        if (!place || !sheet) return

        book.setActiveSheet(sheet)
        sheet.getRange(place.row, 0).activate()
        sheet.scrollToCell(Math.max(0, place.row - 3), 0)
      }

      /** Send these rows' edits to the GM. */
      send.current = async (chosen) => {
        const result = (
          await api.post("/my-orders/send", {
            cells: chosen
              .filter((id) => id.startsWith("cell:"))
              .map((id) => {
                const [, poId, column] = id.split(":")
                return { po_id: Number(poId), column }
              }),
            new_rows: chosen.filter((id) => id.startsWith("new:")).map((id) => id.slice(4)),
          })
        ).data.data as { rows: number; changes: number; raised: number; refused: string[] }

        if (result.changes + result.raised > 0) {
          const said = [
            result.changes > 0 ? `${result.changes} change${result.changes === 1 ? "" : "s"} on ${result.rows} row${result.rows === 1 ? "" : "s"}` : "",
            result.raised > 0 ? `${result.raised} new order${result.raised === 1 ? "" : "s"}` : "",
          ].filter(Boolean)

          toast.success(`Sent to the master schedule: ${said.join(" and ")}.`, {
            description: "They wait for the GM to approve. The GM has been told.",
          })
        }

        if (result.refused.length > 0) {
          toast.error(`Not sent — the schedule cannot take ${result.refused.length === 1 ? "this" : "these"}:`, {
            description: result.refused.join("\n"),
            duration: 12000,
          })
        }

        // Read it all again: what was sent now shows as waiting.
        if (!closed) setGeneration((current) => current + 1)
      }

      show.current = (change) => {
        const place = placeOf.get(change.request_id)
        const sheet = place ? book.getSheetBySheetId(place.sheetId) : null
        if (!place || !sheet) return

        book.setActiveSheet(sheet)
        sheet.getRange(place.row, place.column).activate()
        sheet.scrollToCell(Math.max(0, place.row - 3), Math.max(0, place.column - 2))
      }

      const hovering = univerAPI.addEvent(univerAPI.Event.CellHover, (params) => {
        const ids = at.get(cellKey(params.worksheet.getSheetId(), params.row, params.column))
        window.clearTimeout(hideTimer.current)

        if (ids !== undefined) {
          setHover({ ids, x: pointer.current.x, y: pointer.current.y })
          return
        }

        hideTimer.current = window.setTimeout(() => {
          if (!overCard.current) setHover(null)
        }, 350)
      })

      // It opens on the month the factory is in, or the nearest one after it.
      const now = new Date().toISOString().slice(0, 7)
      const opensOn = months.find((month) => month.key >= now) ?? months[months.length - 1]
      const first = book.getSheetBySheetId(`my-po-${opensOn.key}`)
      if (first) book.setActiveSheet(first)

      setStatus({ kind: "open", orders, who })

      // For looking at what the sheet is doing while testing it.
      ;(window as unknown as { __mypo?: unknown }).__mypo = { book, univerAPI, remarks: () => columnOf.get("remarks") }

      download.current = () => {
        const stamp = new Date().toISOString().slice(0, 10).split("-").reverse().join(".")
        return downloadAsExcel(book, `MY PO ${who.toUpperCase()}; ${stamp}.xlsx`)
      }

      // Leaving with something typed and not yet kept: keep it first.
      const onLeave = (event: BeforeUnloadEvent) => {
        if (timer !== undefined) {
          void keep()
          event.preventDefault()
        }
      }
      window.addEventListener("beforeunload", onLeave)

      close = () => {
        // Typed just before leaving: keep it while the sheet can still be read.
        if (timer !== undefined) void keep()
        window.clearTimeout(timer)
        window.removeEventListener("beforeunload", onLeave)
        typing.dispose()
        selecting.dispose()
        hovering.dispose()
        painter.dispose()
        window.clearTimeout(hideTimer.current)
        univer.dispose()
      }

      if (closed) close()
    })()

    return () => {
      closed = true
      close()
    }
  }, [generation])

  const onDownload = () => {
    if (!download.current || downloading) return

    setDownloading(true)
    void download.current()
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "The file could not be written."))
      .finally(() => setDownloading(false))
  }

  const cellCount = editedRows.reduce((sum, row) => sum + row.heads.length, 0)

  const onSend = (ids: string[]) => {
    if (!send.current || sending || ids.length === 0) return

    setPicker(null)
    setSending(true)
    void send.current(ids)
      .catch((error: unknown) => toast.error(toApiError(error).message))
      .finally(() => setSending(false))
  }

  const hovered = hover ? changes.filter((change) => hover.ids.includes(change.request_id)) : []

  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col overflow-hidden rounded-md border border-border bg-background">
      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/50 px-3 py-1 text-xs">
        <span className="font-semibold tracking-wide">MY PO</span>
        <span className="text-muted-foreground">
          {status.kind === "open" &&
            `${status.who} · ${status.orders.toLocaleString()} orders · edit anything, or add a new order under yours. To send, select the blue cells or rows you want (Ctrl+click for more) and press Send selected — only those go.`}
          {status.kind === "loading" && "Opening your orders…"}
        </span>
        {status.kind === "open" && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-5 rounded-[2px] border-2" style={{ background: DRAFT_CELL, borderColor: DRAFT_EDGE }} />
            {saving
              ? "Keeping your edits…"
              : editedRows.length === 0
                ? "No edits waiting to be sent"
                : `${cellCount} edited cell${cellCount === 1 ? "" : "s"} on ${editedRows.length} row${editedRows.length === 1 ? "" : "s"}, not sent`}
          </span>
        )}
        {status.kind === "open" && (
          <button
            type="button"
            aria-pressed={marking}
            onClick={() => {
              const next = !marking
              setMarking(next)
              markingNow.current = next
              try {
                window.localStorage.setItem(MARK_EDITS, next ? "on" : "off")
              } catch {
                /* remembered for this visit only */
              }
              repaint.current?.()
            }}
            className="rounded border border-border bg-background px-2 py-0.5 font-medium hover:bg-muted"
            title="Show or hide the blue marks on cells you have edited and not sent. The edits stay either way."
          >
            Highlight my edits: {marking ? "On" : "Off"}
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {/* A new order on the full form, as the PO list had it. */}
          <Link
            to="/merchandise/orders/new?back=my-po"
            className="inline-flex items-center gap-1 rounded border border-emerald-600 bg-emerald-600 px-2 py-0.5 font-medium text-white hover:bg-emerald-700"
            title="Open a new purchase order on the full order form"
          >
            <Plus className="size-3.5" />
            Create PO
          </Link>
          {deletedRows.length > 0 && (
            <button
              type="button"
              onClick={() => setDeletedList(new Set(deletedRows.map((row) => row.poId)))}
              className="rounded border border-[#C00000]/40 bg-[#F4CCCC]/60 px-2 py-0.5 font-medium hover:bg-[#F4CCCC]"
              title="Rows you deleted here: put them back, or ask the GM to take them off the master schedule"
            >
              Deleted rows ({deletedRows.length})
            </button>
          )}
          <Button
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={status.kind !== "open" || sending}
            onClick={() => void pick.current?.()}
            title="Sends only what you have selected on the sheet to the GM for approval"
          >
            {sending ? "Sending…" : `Send selected to master schedule${selected ? ` (${selected})` : ""}`}
          </Button>
          <button
            type="button"
            onClick={onDownload}
            disabled={downloading || status.kind !== "open"}
            className="rounded border border-border bg-background px-2 py-0.5 font-medium hover:bg-muted disabled:opacity-50"
          >
            {downloading ? "Writing the file…" : "Download as Excel"}
          </button>
        </div>
      </div>

      {status.kind === "open" && (
        <MyPoRowActions
          key={focus?.poId ?? "none"}
          poId={focus?.poId ?? null}
          style={focus?.style ?? null}
          onDelete={(poId) => removeRow.current?.(poId) ?? Promise.resolve()}
        />
      )}

      {picker && (
        <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/40 p-4" onClick={() => setPicker(null)}>
          <div
            role="dialog"
            aria-label="Send to master schedule"
            className="flex max-h-[80vh] w-full max-w-xl flex-col rounded-lg border border-border bg-background shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold">Send what you selected</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Only these go to the GM for approval. Everything else you edited stays here, not sent.
              </p>
            </div>
            <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
              {picker.items.map((item) => (
                <li key={item.id} className="flex items-start gap-3 px-4 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0"
                    checked={picker.ticked.has(item.id)}
                    aria-label={`Send ${item.style} ${item.what}`}
                    onChange={(event) => {
                      const ticked = new Set(picker.ticked)
                      if (event.target.checked) ticked.add(item.id)
                      else ticked.delete(item.id)
                      setPicker({ ...picker, ticked })
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium break-words">
                      {item.isNew && (
                        <span className="mr-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">NEW ORDER</span>
                      )}
                      {item.style}
                    </div>
                    <div className="text-xs break-words text-muted-foreground">
                      {item.month} · {item.what}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
              <Button variant="outline" onClick={() => setPicker(null)}>
                Cancel
              </Button>
              <Button disabled={picker.ticked.size === 0} onClick={() => onSend([...picker.ticked])}>
                Send {picker.ticked.size}
              </Button>
            </div>
          </div>
        </div>
      )}

      {uploading && status.kind === "open" && (
        <MyPoUpload
          merchandiser={status.who}
          columns={sheetColumns}
          known={known}
          onClose={() => setUploading(false)}
          onAdd={async (items) => {
            try {
              await importRows.current?.(items)
              setUploading(false)
            } catch (error) {
              toast.error(toApiError(error).message)
            }
          }}
        />
      )}

      {deletedList && (
        <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/40 p-4" onClick={() => setDeletedList(null)}>
          <div
            role="dialog"
            aria-label="Deleted rows"
            className="flex max-h-[80vh] w-full max-w-xl flex-col rounded-lg border border-border bg-background shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold">Rows you deleted</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                They are off your sheet only. Put them back, or send them to the GM to take off the master schedule.
              </p>
            </div>
            <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
              {deletedRows.map((row) => (
                <li key={row.poId} className="flex items-start gap-3 px-4 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0"
                    checked={deletedList.has(row.poId)}
                    aria-label={`Choose ${row.style}`}
                    onChange={(event) => {
                      const next = new Set(deletedList)
                      if (event.target.checked) next.add(row.poId)
                      else next.delete(row.poId)
                      setDeletedList(next)
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium break-words">{row.style}</div>
                    <div className="text-xs text-muted-foreground">{row.month}</div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">
              <Button variant="outline" onClick={() => setDeletedList(null)}>
                Cancel
              </Button>
              <Button
                variant="outline"
                disabled={deletedList.size === 0}
                onClick={() => {
                  const chosen = [...deletedList]
                  setDeletedList(null)
                  void restoreRows.current?.(chosen).catch((error: unknown) => toast.error(toApiError(error).message))
                }}
              >
                Put back {deletedList.size}
              </Button>
              <Button
                variant="destructive"
                disabled={deletedList.size === 0}
                onClick={() => {
                  const chosen = [...deletedList]
                  setDeletedList(null)
                  void sendRemovals.current?.(chosen).catch((error: unknown) => toast.error(toApiError(error).message))
                }}
              >
                Send {deletedList.size} to master to delete
              </Button>
            </div>
          </div>
        </div>
      )}

      {changes.length > 0 && <ApprovalsLegend changes={changes} onShow={(change) => show.current?.(change)} />}

      <div className="relative min-h-0 flex-1">
        <div
          key={generation}
          ref={host}
          className="absolute inset-0"
          onPointerMoveCapture={(event) => {
            pointer.current = { x: event.clientX, y: event.clientY }
          }}
        />

        {hover && hovered.length > 0 && (
          <ChangeHoverCard
            changes={hovered}
            x={hover.x}
            y={hover.y}
            editable={false}
            onEnter={() => {
              overCard.current = true
              window.clearTimeout(hideTimer.current)
            }}
            onLeave={() => {
              overCard.current = false
              setHover(null)
            }}
            onApprove={async () => {}}
            onReject={async () => {}}
          />
        )}

        {status.kind !== "open" && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-background p-6">
            <p className={status.kind === "failed" ? "max-w-md text-center text-sm text-destructive" : "max-w-md text-center text-sm text-muted-foreground"}>
              {status.kind === "failed" && status.message}
              {status.kind === "loading" && "Opening your orders…"}
              {status.kind === "empty" &&
                `No order on the master schedule names ${status.who} yet. An order is yours when BYR NAME names you — ONLY- ${status.who.toUpperCase()} — or when you raised it.`}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
