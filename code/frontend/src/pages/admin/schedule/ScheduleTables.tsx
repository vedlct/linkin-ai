import { useEffect, useMemo, useRef, useState } from "react"
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core"
import coreEnUS from "@univerjs/preset-sheets-core/locales/en-US"
import { createUniver, LocaleType, mergeLocales, type IWorkbookData } from "@univerjs/presets"
import type { FWorkbook } from "@univerjs/sheets/facade"

import "@univerjs/preset-sheets-core/lib/index.css"

import { toApiError } from "@/lib/api"

import { loadSchedule, type LoadedSchedule } from "./schedule-api"
import { monthOfSheet, sheetNameOfMonth, type ScheduleColumn, type ScheduleRow } from "./schedule-fields"
import { ScheduleSync } from "./schedule-sync"

/**
 * The master schedule, as tables.
 *
 * The same workbook the GM keeps, sheet by sheet, laid out as plain tables
 * that anybody can read on any screen — with the colours, the figures exactly
 * as the sheet shows them, and the rows that are orders opening as a form.
 *
 * The workbook is opened out of sight in the same spreadsheet engine the GM
 * works in. That is what makes the tables say what the sheet says: formulas
 * worked out, dates and quantities formatted the way the sheet formats them,
 * and every order row brought up to what the order says now. Nothing is ever
 * saved from here.
 */

type Cell = { text: string; bg?: string; colour?: string; bold?: boolean; align?: "left" | "center" | "right"; colSpan?: number; rowSpan?: number }
type Row = { index: number; cells: (Cell | null)[]; po: number | null; highlight: string | null; search: string }
type Table = {
  name: string
  month: string | null
  columns: { index: number; width: number }[]
  heading: Row[]
  body: Row[]
  below: Row[]
}

const ALIGN = { 1: "left", 2: "center", 3: "right" } as const

function readSheet(book: FWorkbook, sync: ScheduleSync, name: string, orders: Map<number, ScheduleRow>): Table | null {
  const sheet = book.getSheetByName(name)
  if (!sheet) return null

  const ws = sheet.getSheet()
  const styles = book.getWorkbook().getStyles()
  const lastRow = Math.max(0, ws.getLastRowWithContent())
  const lastCol = Math.max(0, sheet.getLastColumn())

  const columns = []
  for (let c = 0; c <= lastCol; c += 1) {
    if (!ws.getColVisible(c)) continue
    columns.push({ index: c, width: Math.max(36, Math.round(ws.getColumnWidth(c) * 0.9)) })
  }

  const shown = sheet.getRange(0, 0, lastRow + 1, lastCol + 1).getDisplayValues()

  // A merged block is drawn once, from its top-left cell, across its span.
  const spans = new Map<string, { rows: number; cols: number }>()
  const covered = new Set<string>()
  for (const merge of ws.getMergeData()) {
    const visibleCols = columns.filter((c) => c.index >= merge.startColumn && c.index <= merge.endColumn).length
    let visibleRows = 0
    for (let r = merge.startRow; r <= merge.endRow; r += 1) if (ws.getRowVisible(r)) visibleRows += 1

    spans.set(`${merge.startRow}:${merge.startColumn}`, { rows: Math.max(1, visibleRows), cols: Math.max(1, visibleCols) })
    for (let r = merge.startRow; r <= merge.endRow; r += 1) {
      for (let c = merge.startColumn; c <= merge.endColumn; c += 1) {
        if (r !== merge.startRow || c !== merge.startColumn) covered.add(`${r}:${c}`)
      }
    }
  }

  const month = monthOfSheet(name)
  const layout = month ? sync.describe(sheet) : null

  const rows: Row[] = []
  for (let r = 0; r <= lastRow; r += 1) {
    if (!ws.getRowVisible(r)) continue

    const cells: (Cell | null)[] = []
    let anything = false

    for (const { index: c } of columns) {
      const key = `${r}:${c}`
      if (covered.has(key)) {
        cells.push(null)
        continue
      }

      const raw = ws.getCellRaw(r, c)
      const style = styles.getStyleByCell(raw)
      const text = shown[r]?.[c] ?? ""
      const span = spans.get(key)

      if (text !== "") anything = true

      cells.push({
        text,
        bg: style?.bg?.rgb ?? undefined,
        colour: style?.cl?.rgb ?? undefined,
        bold: style?.bl === 1,
        align: style?.ht ? ALIGN[style.ht as 1 | 2 | 3] : typeof raw?.v === "number" ? "right" : undefined,
        colSpan: span?.cols,
        rowSpan: span?.rows,
      })
    }

    // Empty rows inside a block that is merged across them still have to be drawn.
    const insideMerge = cells.some((cell) => cell === null)
    if (!anything && !insideMerge && !(layout && r <= layout.header)) continue

    const po = layout ? sync.orderAt(sheet, r) : null
    rows.push({
      index: r,
      cells,
      po,
      highlight: po === null ? null : (orders.get(po)?.highlight ?? null),
      // The order's PO number too, which the sheet itself does not show.
      search: [...cells.map((cell) => cell?.text ?? ""), po === null ? "" : (orders.get(po)?.po_number ?? "")]
        .join(" ")
        .toLowerCase(),
    })
  }

  if (!layout) {
    return { name, month, columns, heading: [], body: rows, below: [] }
  }

  return {
    name,
    month,
    columns,
    heading: rows.filter((row) => row.index <= layout.header),
    body: rows.filter((row) => row.index > layout.header && row.index < layout.end),
    below: rows.filter((row) => row.index >= layout.end),
  }
}

export default function ScheduleTables() {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState<{ book: FWorkbook; sync: ScheduleSync; loaded: LoadedSchedule } | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [colour, setColour] = useState<string>("")
  const [ordersOnly, setOrdersOnly] = useState(false)
  const [opened, setOpened] = useState<ScheduleRow | null>(null)

  useEffect(() => {
    let closed = false
    let dispose = () => {}

    void (async () => {
      let loaded: LoadedSchedule

      try {
        loaded = await loadSchedule()
      } catch (problem) {
        if (!closed) setError(toApiError(problem).message)
        return
      }

      if (closed || !host.current) return

      if (!loaded.document) {
        setError("The master schedule has not been loaded yet.")
        return
      }

      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: mergeLocales(coreEnUS) },
        presets: [UniverSheetsCorePreset({ container: host.current, header: false, toolbar: false, footer: false })],
      })
      dispose = () => univer.dispose()

      const book = univerAPI.createWorkbook(loaded.document.snapshot as IWorkbookData)
      book.setEditable(true)
      const sync = new ScheduleSync(univerAPI, book, loaded.columns, loaded.key, loaded.document.sync ?? { rows: {}, order: {}, seen: {} }, {
        remove: async () => false,
        create: async () => false,
      })

      // Every order row as the order is now, then a moment for the formulas
      // that depend on them to be worked out again.
      window.setTimeout(() => {
        if (closed) return
        try {
          sync.pull(loaded.months)
        } catch {
          // The tables still show the sheet as it was last saved.
        }
        window.setTimeout(() => {
          if (closed) return
          setReady({ book, sync, loaded })
        }, 900)
      }, 300)
    })()

    return () => {
      closed = true
      dispose()
    }
  }, [])

  const sheets = useMemo(() => {
    if (!ready) return { shown: [] as string[], hidden: [] as string[] }
    const all = ready.book.getSheets()
    return {
      shown: all.filter((s) => !s.getSheet().isSheetHidden()).map((s) => s.getSheetName()),
      hidden: all.filter((s) => s.getSheet().isSheetHidden()).map((s) => s.getSheetName()),
    }
  }, [ready])

  const opensOn = useMemo(() => {
    const thisMonth = sheetNameOfMonth(new Date().toISOString().slice(0, 7))
    return sheets.shown.includes(thisMonth) ? thisMonth : (sheets.shown[0] ?? null)
  }, [sheets])

  const active = chosen ?? opensOn

  const orders = useMemo(() => {
    const map = new Map<number, ScheduleRow>()
    for (const month of ready?.loaded.months ?? []) for (const row of month.rows) map.set(row.po_id, row)
    return map
  }, [ready])

  const table = useMemo(
    () => (ready && active ? readSheet(ready.book, ready.sync, active, orders) : null),
    [ready, active, orders]
  )

  const body = useMemo(() => {
    if (!table) return []
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)

    return table.body.filter((row) => {
      if (ordersOnly && row.po === null) return false
      if (colour && (colour === "none" ? row.highlight !== null : row.highlight !== colour)) return false
      return words.every((word) => row.search.includes(word))
    })
  }, [table, query, colour, ordersOnly])

  const key = ready?.loaded.key ?? []
  const columnsByKey = useMemo(
    () => new Map((ready?.loaded.columns ?? []).map((column) => [column.key, column])),
    [ready]
  )

  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col overflow-hidden rounded-md border border-border bg-background">
      {/* The spreadsheet engine, out of sight: it only works the figures out. */}
      <div aria-hidden className="pointer-events-none fixed -left-[10000px] top-0 h-[700px] w-[1200px] opacity-0">
        <div ref={host} className="h-full w-full" />
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/50 px-3 py-2 text-xs">
        <span className="font-semibold tracking-wide">MASTER SCHEDULE · TABLES</span>
        <select
          className="h-7 rounded border border-border bg-background px-2"
          value={active ?? ""}
          onChange={(event) => {
            setChosen(event.target.value)
            setOpened(null)
          }}
          disabled={!ready}
        >
          {sheets.shown.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
          {sheets.hidden.length > 0 && (
            <optgroup label="Hidden on the workbook">
              {sheets.hidden.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </optgroup>
          )}
        </select>
        {table?.month && (
          <>
            <input
              className="h-7 w-56 rounded border border-border bg-background px-2"
              placeholder="Search PO, buyer, style, remarks…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <select className="h-7 rounded border border-border bg-background px-2" value={colour} onChange={(event) => setColour(event.target.value)}>
              <option value="">Every colour</option>
              <option value="none">No colour</option>
              {key.filter((entry) => entry.highlight !== "awareness").map((entry) => (
                <option key={entry.highlight} value={entry.highlight}>{entry.meaning}</option>
              ))}
            </select>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={ordersOnly} onChange={(event) => setOrdersOnly(event.target.checked)} />
              Orders only
            </label>
            <span className="text-muted-foreground">
              {body.length} of {table.body.length} rows
            </span>
          </>
        )}
        <span className="ml-auto text-muted-foreground">Read only · as the GM keeps it</span>
      </div>

      {/* Paper, whatever the screen's theme: the sheet's own colours assume a white page. */}
      <div className="min-h-0 flex-1 overflow-auto bg-white text-black">
        {error ? (
          <p className="p-6 text-sm text-destructive">{error}</p>
        ) : !ready || !table ? (
          <p className="p-6 text-sm text-muted-foreground">Opening the schedule…</p>
        ) : (
          <>
            <SheetTable table={table} rows={[...table.heading, ...body]} sticky={table.heading.length - 1} onOpen={(po) => setOpened(orders.get(po) ?? null)} />
            {table.below.length > 0 && (
              <div className="border-t-4 border-border">
                <p className="sticky left-0 px-3 py-2 text-xs font-semibold text-neutral-500">BELOW THE ORDERS ON THIS SHEET</p>
                <SheetTable table={table} rows={table.below} sticky={-1} onOpen={() => {}} />
              </div>
            )}
          </>
        )}
      </div>

      {opened && (
        <OrderForm
          row={opened}
          columns={ready?.loaded.columns ?? []}
          columnsByKey={columnsByKey}
          colourName={key.find((entry) => entry.highlight === opened.highlight)?.meaning ?? null}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  )
}

/** `sticky` is the position of the heading row that stays in view while scrolling, or -1 for none. */
function SheetTable({ table, rows, sticky, onOpen }: { table: Table; rows: Row[]; sticky: number; onOpen: (po: number) => void }) {
  return (
    <table className="border-collapse text-[11px] leading-tight" style={{ tableLayout: "fixed", width: table.columns.reduce((sum, c) => sum + c.width, 0) }}>
      <colgroup>
        {table.columns.map((column) => (
          <col key={column.index} style={{ width: column.width }} />
        ))}
      </colgroup>
      <tbody>
        {rows.map((row, position) => (
          <tr
            key={row.index}
            onClick={row.po !== null ? () => onOpen(row.po as number) : undefined}
            className={row.po !== null ? "cursor-pointer hover:outline hover:outline-2 hover:outline-primary" : undefined}
            style={position === sticky ? { position: "sticky", top: 0, zIndex: 2 } : undefined}
          >
            {row.cells.map((cell, i) =>
              cell === null ? null : (
                <td
                  key={i}
                  colSpan={cell.colSpan}
                  rowSpan={cell.rowSpan}
                  className="border border-[#d4d4d4] px-1 py-0.5 align-middle whitespace-pre-wrap break-words"
                  style={{
                    background: cell.bg ?? (position === sticky ? "#fff" : undefined),
                    color: cell.colour ?? "#000",
                    fontWeight: cell.bold ? 700 : undefined,
                    textAlign: cell.align,
                  }}
                >
                  {cell.text}
                </td>
              )
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function OrderForm({
  row,
  columns,
  colourName,
  onClose,
}: {
  row: ScheduleRow
  columns: ScheduleColumn[]
  columnsByKey: Map<string, ScheduleColumn>
  colourName: string | null
  onClose: () => void
}) {
  const shown = (column: ScheduleColumn) => {
    const value = row[column.key]
    if (value === null || value === undefined || value === "") return "—"
    if (column.type === "number" && typeof value === "number") return value.toLocaleString()
    if (column.type === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
      return new Date(value + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    }
    return String(value)
  }

  return (
    <div className="fixed inset-0 z-[1000] flex justify-end bg-black/30" onClick={onClose}>
      <div className="h-full w-full max-w-xl overflow-auto bg-background p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Order {row.po_number}</p>
            <h2 className="text-base font-semibold">{String(row.buyer_name ?? "")}</h2>
            <p className="text-sm">{String(row.style_no ?? "")}</p>
          </div>
          <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-muted" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {colourName && <span className="rounded bg-muted px-2 py-0.5">{colourName}</span>}
          {row.awareness && <span className="rounded bg-red-100 px-2 py-0.5 text-red-800">Red lettering — read before acting</span>}
        </div>
        <dl className="mt-4 grid grid-cols-[minmax(0,11rem)_1fr] gap-x-4 gap-y-2 text-sm">
          {columns.map((column) => (
            <div key={column.key} className="contents">
              <dt className="text-xs font-medium text-muted-foreground">{column.head}</dt>
              <dd className="break-words">{shown(column)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
