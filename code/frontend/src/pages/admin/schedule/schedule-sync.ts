import type { FUniver, ICellData, IStyleData, IWorksheetData, Nullable, Worksheet } from "@univerjs/presets"
import type { FWorkbook, FWorksheet } from "@univerjs/sheets/facade"

import { deleteRow, insertRow, patchRows, reorderMonth, type MonthRows } from "./schedule-api"
import {
  AWARENESS,
  cellOf,
  HIGHLIGHT,
  highlightOfFill,
  isAwarenessRed,
  isError,
  monthOfSheet,
  normaliseHeading,
  orderValueOf,
  recordOfCell,
  recordOfDb,
  SAY_NOTHING,
  sheetNameOfMonth,
  WORKED_OUT,
  type HighlightKey,
  type ScheduleColumn,
  type ScheduleRow,
  type SyncState,
} from "./schedule-fields"

/**
 * What keeps the spreadsheet and the order book the same thing.
 *
 * The screen is a real spreadsheet: any cell can hold anything, rows can be
 * sorted, dragged, cut, pasted, inserted and deleted, and nothing asks
 * permission first. The orders are records with rules. This sits between the
 * two and does not try to intercept what a person does to the sheet — that is
 * an endless list, and missing one entry means a change that silently never
 * reaches the order. It looks at how the sheet stands instead: which rows are
 * tied to which orders, and what each tied row now says. Whatever differs from
 * what was last agreed is the change, however it came about.
 *
 * It runs in both directions with the same rule. pull() takes what the orders
 * say now and writes into the sheet whatever has changed on them since; push()
 * takes what the sheet says now and writes to the orders whatever has changed
 * on it. Neither overwrites anything that merely looks different, because a
 * sheet writes a date as a day count and an order writes it as a date.
 *
 * A row is tied to its order by a mark on its first cells, which travels with
 * the row wherever it is moved. A row with a buyer on it and no mark is a new
 * order. An order whose row has gone is an order being deleted, and that one
 * thing is asked about before it is done.
 */

type Layout = {
  /** The row the headings are on. */
  header: number
  /** Field → column, for the headings this sheet has. */
  at: Record<string, number>
  /** One past the last row that can be an order: where the slot tables start. */
  end: number
  /** The columns the row's colour runs across. */
  left: number
  right: number
}

type Found = { row: number; po: number | null; label: string; plain: boolean }

type Scanned = { sheet: FWorksheet; month: string; ws: Worksheet; layout: Layout; found: Found[] }

type Patch = Record<string, unknown> & { s?: Record<string, unknown> }
type Matrix = Record<number, Record<number, Patch>>

export type Asker = {
  /** Orders whose rows are no longer on the sheet. True deletes them. */
  remove: (rows: string[]) => Promise<boolean>
  /** Many new rows at once, as after pasting a block or copying a sheet. True raises them as orders. */
  create: (count: number, sheets: string[]) => Promise<boolean>
}

export type PushReport = {
  sent: number
  created: number
  removed: number
  reordered: number
  /** Why some cells could not be written to their orders. */
  refused: string[]
  /** The sheet needs the orders read again: a deletion was declined or refused. */
  pullAgain: boolean
}

export type PullReport = { added: number; removed: number; written: number; sheets: number }

const TITLE: IStyleData = { bl: 1, fs: 14, ht: 2, vt: 2, bg: { rgb: "#FFFF00" } }
const HEADING: IStyleData = {
  bl: 1, fs: 10, ht: 2, vt: 2, tb: 3, bg: { rgb: "#FFF2CC" },
  bd: {
    t: { s: 1, cl: { rgb: "#000000" } }, r: { s: 1, cl: { rgb: "#000000" } },
    b: { s: 8, cl: { rgb: "#000000" } }, l: { s: 1, cl: { rgb: "#000000" } },
  },
}

export class ScheduleSync {
  /** Cells the server would not take, by what they held when it refused. */
  private refusedAs = new Map<string, string>()
  /** True while this is writing into the sheet itself. */
  writing = false

  private readonly fields: string[]
  private readonly rankOf: Map<string, number>
  private readonly columnOf: Map<string, ScheduleColumn>
  private readonly univer: FUniver
  private readonly book: FWorkbook
  private readonly columns: ScheduleColumn[]
  private readonly key: HighlightKey[]
  private readonly ask: Asker
  state: SyncState

  constructor(
    univer: FUniver,
    book: FWorkbook,
    columns: ScheduleColumn[],
    key: HighlightKey[],
    state: SyncState,
    ask: Asker
  ) {
    this.univer = univer
    this.book = book
    this.columns = columns
    this.key = key
    this.state = state
    this.ask = ask
    this.state.rows ??= {}
    this.state.order ??= {}
    this.state.seen ??= {}
    this.columnOf = new Map(columns.map((column) => [column.key, column]))
    this.rankOf = new Map(key.map((entry) => [entry.highlight, Number(entry.sort_order)]))
    this.fields = [...columns.filter((c) => c.key !== "sl").map((c) => c.key), HIGHLIGHT, AWARENESS]
  }

  /** How many rows are tied to an order. */
  get tied(): number {
    return Object.keys(this.state.rows).length
  }

  /* ---------------------------------------------------------- reading */

  private monthSheets(): { sheet: FWorksheet; month: string }[] {
    const sheets: { sheet: FWorksheet; month: string }[] = []

    for (const sheet of this.book.getSheets()) {
      const month = monthOfSheet(sheet.getSheetName())
      if (month) sheets.push({ sheet, month })
    }

    return sheets
  }

  private text(cell: Nullable<ICellData>): string {
    if (!cell) return ""
    if (cell.v !== null && cell.v !== undefined) return String(cell.v)

    // A cell with mixed formatting keeps its words as a small document.
    const stream = cell.p?.body?.dataStream
    return stream ? stream.replace(/[\r\n]+$/, "") : ""
  }

  /**
   * Where things are on a month sheet.
   *
   * Worked out from the sheet every time rather than assumed: a planner can
   * insert a column, reword a heading or push the headings down a row, and the
   * sheet has to keep working when they do.
   */
  private layout(ws: Worksheet): Layout | null {
    const width = Math.min(ws.getColumnCount(), 120)
    let best: { header: number; at: Record<string, number> } | null = null

    for (let row = 0; row < 8; row += 1) {
      const at: Record<string, number> = {}
      const taken = new Set<number>()

      for (const column of this.columns) {
        for (let c = 0; c < width && at[column.key] === undefined; c += 1) {
          if (taken.has(c)) continue

          const heading = normaliseHeading(this.text(ws.getCellRaw(row, c)))
          if (heading === "") continue

          for (const candidate of column.headed) {
            const wanted = normaliseHeading(candidate)
            // SL, GG, LOC and IMP are too short to recognise by how a heading starts.
            const matches = wanted.length <= 3 ? heading === wanted : heading.startsWith(wanted)

            if (matches) {
              at[column.key] = c
              taken.add(c)
              break
            }
          }
        }
      }

      if (at.buyer_name !== undefined && Object.keys(at).length >= 4) {
        if (!best || Object.keys(at).length > Object.keys(best.at).length) best = { header: row, at }
      }
    }

    if (!best) return null

    const columns = Object.values(best.at)
    const last = ws.getCellMatrix().getLength()
    let end = last

    for (let row = best.header + 3; row < last; row += 1) {
      const label = this.text(ws.getCellRaw(row, best.at.buyer_name))
      const first = this.text(ws.getCellRaw(row, 0))

      // Below the orders each sheet has its own slot and capacity tables.
      if (/^\s*(1ST SLOT|CAPACITY QTY)/i.test(label) || /^\s*(HIGHLIGHTS|SLOT WISE)/i.test(first)) {
        end = row
        break
      }
    }

    return { header: best.header, at: best.at, end, left: Math.min(...columns), right: Math.max(...columns) }
  }

  /**
   * Where things are on a month sheet, for a page that only reads it: the
   * heading row, the field each column holds, and where the orders end.
   */
  describe(sheet: FWorksheet): { header: number; end: number; at: Record<string, number> } | null {
    const layout = this.layout(sheet.getSheet())

    return layout ? { header: layout.header, end: layout.end, at: layout.at } : null
  }

  /**
   * Where each order's row is: its sheet, its row, and where the sheet keeps
   * each column. Read once across the workbook rather than row by row.
   */
  whereIs(): Map<number, { sheet: FWorksheet; row: number; at: Record<string, number> }> {
    const found = new Map<number, { sheet: FWorksheet; row: number; at: Record<string, number> }>()

    for (const { sheet } of this.monthSheets()) {
      const ws = sheet.getSheet()
      const layout = this.layout(ws)
      if (!layout) continue

      for (let row = layout.header + 1; row < layout.end; row += 1) {
        const po = this.orderOf(ws, layout, row)
        if (po !== null && !found.has(po)) found.set(po, { sheet, row, at: layout.at })
      }
    }

    return found
  }

  /** Which order a row of a month sheet is, if it is one. */
  orderAt(sheet: FWorksheet, row: number): number | null {
    const layout = this.layout(sheet.getSheet())

    return layout ? this.orderOf(sheet.getSheet(), layout, row) : null
  }

  /** The columns a row's mark is looked for in, and written to. */
  private markColumns(layout: Layout): number[] {
    return [...new Set([layout.at.sl ?? 0, layout.at.buyer_name, layout.at.style_no ?? 2, 0, 1, 2])]
  }

  private orderOf(ws: Worksheet, layout: Layout, row: number): number | null {
    for (const c of this.markColumns(layout)) {
      const po = ws.getCellRaw(row, c)?.custom?.po
      if (typeof po === "number") return po
    }

    return null
  }

  /**
   * A row that has a buyer on it and is deliberately not an order.
   *
   * The client's sheets are full of them: pre-bookings, a line carried for
   * reference, a note written where a buyer would go. The import left those
   * alone and so does this — they are marked as plain rows the first time a
   * sheet is opened, and stay ordinary cells from then on.
   */
  private isPlain(ws: Worksheet, layout: Layout, row: number): boolean {
    return this.markColumns(layout).some((c) => ws.getCellRaw(row, c)?.custom?.plain === 1)
  }

  private markPlain(on: Scanned, rows: number[]): void {
    const matrix: Matrix = {}

    for (const row of rows) {
      for (const c of this.markColumns(on.layout)) this.put(matrix, row, c, { custom: { plain: 1 } })
    }

    this.write(on.sheet, matrix)
  }

  private scan(ws: Worksheet, layout: Layout): Found[] {
    const found: Found[] = []

    for (let row = layout.header + 1; row < layout.end; row += 1) {
      const po = this.orderOf(ws, layout, row)
      const label = this.text(ws.getCellRaw(row, layout.at.buyer_name)).trim()

      if (po !== null || label !== "") found.push({ row, po, label, plain: po === null && this.isPlain(ws, layout, row) })
    }

    return found
  }

  private scanAll(): Scanned[] {
    const scanned: Scanned[] = []

    for (const { sheet, month } of this.monthSheets()) {
      const ws = sheet.getSheet()
      const layout = this.layout(ws)

      if (layout) scanned.push({ sheet, month, ws, layout, found: this.scan(ws, layout) })
    }

    return scanned
  }

  /** The import's rule for a row that is an order: a buyer written in words. */
  private isOrderLabel(label: string): boolean {
    return label !== "" && !/^[\d\s,.]+$/.test(label)
  }

  private styleOf(cell: Nullable<ICellData>): IStyleData | null {
    return (cell && this.book.getWorkbook().getStyles().getStyleByCell(cell)) || null
  }

  /** What a tied row says for one field, written down. Undefined where the sheet has no such column. */
  private record(ws: Worksheet, layout: Layout, row: number, field: string): string | undefined {
    if (field === AWARENESS) return this.awarenessOf(ws, layout, row)
    if (field === HIGHLIGHT) return this.highlightOf(ws, layout, row)

    const c = layout.at[field]
    if (c === undefined) return undefined

    const cell = ws.getCellRaw(row, c)

    return cell?.v === null || cell?.v === undefined ? recordOfCell(this.text(cell)) : recordOfCell(cell.v)
  }

  /**
   * What a row's colours say about its order.
   *
   * Planners do not colour rows, they colour cells: the quantity that was
   * amended goes blue, the yarn date that needs chasing goes green. So the row
   * means whatever its cells mean, and where it carries two meanings the one
   * later in the sheet's own key wins — an amended new insert is an amendment.
   * Red is the exception. A red cell is a mark; a red buyer or style is a
   * cancelled order, which is the rule the import reads the workbook by.
   *
   * Checked against all 2,466 rows of the client's workbook: this gives the
   * colour the import recorded for every one of them.
   */
  private highlightOf(ws: Worksheet, layout: Layout, row: number): string {
    const fillAt = (c: number | undefined) =>
      c === undefined ? "" : highlightOfFill(this.styleOf(ws.getCellRaw(row, c))?.bg?.rgb ?? "", this.key)

    if (fillAt(layout.at.buyer_name) === "cancelled" || fillAt(layout.at.style_no) === "cancelled") return "cancelled"

    let best = ""
    let rank = -1

    for (let c = layout.left; c <= layout.right; c += 1) {
      const meaning = fillAt(c)
      if (meaning === "" || meaning === "cancelled") continue

      const order = this.rankOf.get(meaning) ?? 0
      if (order > rank) {
        best = meaning
        rank = order
      }
    }

    return best
  }

  /** Red lettering on anything written in the row: read this row before acting on it. */
  private awarenessOf(ws: Worksheet, layout: Layout, row: number): string {
    for (let c = layout.left; c <= layout.right; c += 1) {
      const cell = ws.getCellRaw(row, c)
      if (this.text(cell) === "") continue

      const cellRed = isAwarenessRed(this.styleOf(cell)?.cl?.rgb ?? "")
      const body = cell?.p?.body

      if (body?.textRuns?.length) {
        // Words formatted differently inside the cell are painted in their
        // own colour; only words that are red count.
        const stream = body.dataStream
        const red = body.textRuns.some((run) => {
          const words = stream.slice(run.st, run.ed).trim()
          const colour = run.ts?.cl?.rgb

          return words !== "" && (colour ? isAwarenessRed(colour) : cellRed)
        })

        if (red) return "1"
      } else if (cellRed) {
        return "1"
      }
    }

    return "0"
  }

  private recordAll(ws: Worksheet, layout: Layout, row: number): Record<string, string> {
    const all: Record<string, string> = {}

    for (const field of this.fields) {
      const record = this.record(ws, layout, row, field)
      if (record !== undefined) all[field] = record
    }

    return all
  }

  private recordAllDb(row: ScheduleRow): Record<string, string> {
    const all: Record<string, string> = {}
    for (const field of this.fields) all[field] = recordOfDb(row[field])

    return all
  }

  /* ---------------------------------------------------------- writing */

  private put(matrix: Matrix, row: number, c: number, patch: Patch): void {
    matrix[row] ??= {}

    const before = matrix[row][c] ?? {}
    const style = { ...before.s, ...patch.s }
    const cell: Patch = { ...before, ...patch }

    if (Object.keys(style).length > 0) cell.s = style
    else delete cell.s

    matrix[row][c] = cell
  }

  private write(sheet: FWorksheet, matrix: Matrix): void {
    if (Object.keys(matrix).length === 0) return

    // The spreadsheet re-reads a text cell as a number whenever it is written
    // to without a value — being painted is enough — and a style number such
    // as 72E8820 comes out of that as infinity. So a cell that is only being
    // formatted is told, in the same breath, that its words are words.
    const ws = sheet.getSheet()

    for (const [row, cells] of Object.entries(matrix)) {
      for (const [c, patch] of Object.entries(cells)) {
        if ("v" in patch) continue

        const held = ws.getCellRaw(Number(row), Number(c))?.v

        if (typeof held === "string" && held.trim() !== "" && !Number.isNaN(Number(held.replace(/,/g, "")))) {
          patch.v = held
          patch.t = 4
        }
      }
    }

    this.writing = true

    try {
      this.univer.syncExecuteCommand("sheet.command.set-range-values", {
        unitId: this.book.getId(),
        subUnitId: sheet.getSheetId(),
        value: matrix,
      })
    } finally {
      this.writing = false
    }
  }

  /** Put what the order says for one field into the row. False where the sheet keeps its own. */
  private patch(ws: Worksheet, layout: Layout, row: number, field: string, order: ScheduleRow, matrix: Matrix): boolean {
    if (field === HIGHLIGHT) {
      const fill = this.key.find((entry) => entry.highlight === order.highlight)?.fill_hex ?? null

      for (let c = layout.left; c <= layout.right; c += 1) {
        this.put(matrix, row, c, { s: { bg: fill ? { rgb: fill } : null } })
      }

      return true
    }

    if (field === AWARENESS) {
      for (const c of [layout.at.buyer_name, layout.at.style_no]) {
        if (c !== undefined) this.put(matrix, row, c, { s: { cl: order.awareness ? { rgb: "#FF0000" } : null } })
      }

      return true
    }

    const c = layout.at[field]
    const column = this.columnOf.get(field)
    if (c === undefined || !column) return false

    // A total the sheet works out with a formula is the sheet's to work out.
    if (WORKED_OUT.has(field) && ws.getCellRaw(row, c)?.f) return false

    this.put(matrix, row, c, cellOf(column, order[field]))

    return true
  }

  /** A sheet for a month that has orders and no sheet yet, laid out the way the others are. */
  private addMonthSheet(month: string): void {
    const name = sheetNameOfMonth(month)
    const cells: Record<number, Record<number, ICellData>> = { 0: {}, 1: {}, 2: {} }
    const widths: Record<number, { w: number }> = {}
    const shown = this.columns

    shown.forEach((column, c) => {
      cells[1][c] = { v: column.head, t: 1, s: HEADING }
      widths[c] = { w: Math.max(60, Math.round(column.width * 0.8)) }
    })

    cells[0][0] = { v: `CONFIRMED QTY MONTH ${name.split(" ")[0]}`, t: 1, s: TITLE }
    cells[2][2] = {
      v: "HIGHLIGHTS: GREEN- FOLLOW UP NEEDED; GREY- PRE-BOOKING; YELLOW- NEW INSERT; BLUE- AMENDMENT+COMMENTS; RED- CANCELLED; LETTERING RED- AWARENESS",
      t: 1,
      s: { bl: 1, fs: 9 },
    }

    const sheet: Partial<IWorksheetData> = {
      name,
      rowCount: 1500,
      columnCount: shown.length + 26,
      cellData: cells,
      columnData: widths,
      rowData: { 0: { h: 30 }, 1: { h: 70 } },
      mergeData: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: shown.length - 1 }],
      freeze: { xSplit: 1, ySplit: 3, startRow: 3, startColumn: 1 },
    }

    // In with the other months, in date order.
    const all = this.book.getSheets()
    let index = all.length

    all.forEach((other, position) => {
      const otherMonth = monthOfSheet(other.getSheetName())
      if (otherMonth && otherMonth > month && position < index) index = position
    })

    const active = this.book.getActiveSheet()

    this.writing = true
    try {
      this.book.insertSheet(name, { index, sheet })
      if (active) this.book.setActiveSheet(active)
    } finally {
      this.writing = false
    }
  }

  /* ------------------------------------------------- orders → the sheet */

  /**
   * Write into the sheet whatever has changed on the orders.
   *
   * Run when the sheet opens and whenever the orders are read again. A row
   * seen for the first time is taken as agreeing with its order — the import
   * made one from the other — and from then on only real changes travel.
   */
  pull(months: MonthRows[]): PullReport {
    const report: PullReport = { added: 0, removed: 0, written: 0, sheets: 0 }

    const live = new Map<number, { row: ScheduleRow; month: string }>()
    for (const month of months) {
      for (const row of month.rows) live.set(row.po_id, { row, month: month.key })
    }

    const have = new Set(this.monthSheets().map((entry) => entry.month))
    for (const month of months) {
      if (!have.has(month.key) && month.rows.length > 0) {
        this.addMonthSheet(month.key)
        report.sheets += 1
      }
    }

    // First, across every sheet: which rows carry which orders. A second row
    // with the same mark is a copy of a row, and a mark for an order nobody
    // has heard of came in with a copied sheet. Both are just rows.
    const tied = new Set<number>()

    for (const { sheet, layout, found } of this.scanAll()) {
      const clear: Matrix = {}
      const gone: number[] = []

      for (const { row, po } of found) {
        if (po === null) continue

        if (tied.has(po)) {
          for (const c of this.markColumns(layout)) this.put(clear, row, c, { custom: null })
        } else if (!live.has(po)) {
          if (this.state.rows[po]) {
            // The order was withdrawn somewhere else; its row goes with it.
            gone.push(row)
            delete this.state.rows[po]
          } else {
            for (const c of this.markColumns(layout)) this.put(clear, row, c, { custom: null })
          }
        } else {
          tied.add(po)
        }
      }

      this.write(sheet, clear)

      this.writing = true
      try {
        for (const row of gone.sort((a, b) => b - a)) sheet.deleteRow(row)
      } finally {
        this.writing = false
      }

      report.removed += gone.length
    }

    // Then, sheet by sheet: orders with no row get one, and rows whose order
    // has changed are brought up to date.
    for (const { sheet, month } of this.monthSheets()) {
      const ws = sheet.getSheet()
      const rows = months.find((entry) => entry.key === month)?.rows ?? []

      for (const order of rows) {
        if (tied.has(order.po_id)) continue

        if (this.addRow(sheet, ws, month, order)) {
          tied.add(order.po_id)
          report.added += 1
        }
      }

      const layout = this.layout(ws)
      if (!layout) continue

      const matrix: Matrix = {}
      const settle: { po: number; row: number; field: string }[] = []

      for (const { row, po } of this.scan(ws, layout)) {
        const order = po === null ? undefined : live.get(po)?.row
        if (po === null || !order) continue

        const entry = this.state.rows[po]

        if (!entry) {
          const taken = { m: month, db: this.recordAllDb(order), sh: this.recordAll(ws, layout, row) }
          this.state.rows[po] = taken

          // Everything else is taken as agreeing, because a sheet and an order
          // spell the same value differently. Colour they spell the same way,
          // so where the order says one thing and the row another, the order
          // has been changed since the sheet was written and the row follows.
          // Red lettering is not followed this way: painting it on would mean
          // guessing which cells were red, and a guess is not the sheet.
          if (taken.db[HIGHLIGHT] !== taken.sh[HIGHLIGHT]) {
            if (this.patch(ws, layout, row, HIGHLIGHT, order, matrix)) settle.push({ po, row, field: HIGHLIGHT })
          }

          continue
        }

        for (const field of this.fields) {
          const now = recordOfDb(order[field])
          if (now === (entry.db[field] ?? "")) continue

          entry.db[field] = now

          if (this.patch(ws, layout, row, field, order, matrix)) settle.push({ po, row, field })
        }
      }

      this.write(sheet, matrix)

      for (const { po, row, field } of settle) {
        const record = this.record(ws, layout, row, field)
        if (record !== undefined) this.state.rows[po].sh[field] = record
      }

      report.written += settle.length
      this.state.order[month] = rows.map((row) => row.po_id)

      // The first time a sheet is opened, what is on it and is not an order
      // was put there as something else. Only rows added from now on are new.
      if (!this.state.seen[month]) {
        const found = this.scan(ws, layout)
        const plain = found.filter((row) => row.po === null && !row.plain && this.isOrderLabel(row.label))

        this.markPlain({ sheet, month, ws, layout, found }, plain.map((row) => row.row))
        this.state.seen[month] = 1
      }
    }

    return report
  }

  /** Give an order raised elsewhere a row: under the last row of its gauge, formatted like it. */
  private addRow(sheet: FWorksheet, ws: Worksheet, month: string, order: ScheduleRow): boolean {
    let layout = this.layout(ws)
    if (!layout) return false

    const tiedRows = this.scan(ws, layout).filter((found) => found.po !== null)
    const gauge = String(order.gauge ?? "")
    const sameGauge = tiedRows.filter(
      (found) => layout!.at.gauge !== undefined && this.text(ws.getCellRaw(found.row, layout!.at.gauge)).trim() === gauge
    )
    const model = sameGauge.at(-1)?.row ?? tiedRows.at(-1)?.row ?? null
    const after = model ?? layout.header + 2

    this.writing = true
    try {
      sheet.insertRowAfter(after)
    } finally {
      this.writing = false
    }

    const row = after + 1
    layout = this.layout(ws)
    if (!layout) return false

    const matrix: Matrix = {}
    const width = Math.max(layout.right, ws.getColumnCount() - 1)

    // Formatted like the row above it, without that row's words or its colour.
    for (let c = 0; c <= Math.min(width, 80); c += 1) {
      const above = model === null ? null : ws.getCellRaw(model, c)
      const style = above ? this.styleOf(above) : null

      this.put(matrix, row, c, { v: null, t: null, f: null, si: null, p: null, custom: null, s: style ? { ...style } : undefined })
    }

    for (const field of this.fields) this.patch(ws, layout, row, field, order, matrix)

    // Where the row above works its total out, this one does too.
    const total = layout.at.total_minutes
    const formula = model === null || total === undefined ? null : ws.getCellRaw(model, total)?.f

    if (formula && total !== undefined) {
      this.put(matrix, row, total, { v: null, t: null, f: this.univer.getFormula().moveFormulaRefOffset(formula, 0, row - model!) })
    }

    if (layout.at.sl !== undefined) this.put(matrix, row, layout.at.sl, { v: Number(order.sl) || null, t: 2 })
    for (const c of this.markColumns(layout)) this.put(matrix, row, c, { custom: { po: order.po_id } })

    this.write(sheet, matrix)
    this.state.rows[order.po_id] = { m: month, db: this.recordAllDb(order), sh: this.recordAll(ws, layout, row) }

    return true
  }

  /* ------------------------------------------------- the sheet → orders */

  /** Write to the orders whatever has changed on the sheet. */
  async push(): Promise<PushReport> {
    const report: PushReport = { sent: 0, created: 0, removed: 0, reordered: 0, refused: [], pullAgain: false }
    const sheets = this.scanAll()

    const where = new Map<number, { on: Scanned; row: number }>()
    const fresh: { on: Scanned; row: number }[] = []

    for (const on of sheets) {
      for (const { row, po, label, plain } of on.found) {
        if (po !== null && !where.has(po) && this.state.rows[po]) where.set(po, { on, row })
        else if (!plain && this.isOrderLabel(label)) fresh.push({ on, row })
      }
    }

    // 1. Orders whose row has gone. Only on a sheet that is still recognisably
    //    a month sheet: one that was renamed or lost its headings has not had
    //    every order on it deleted, it has stopped being read.
    const readable = new Set(sheets.map((on) => on.month))
    const gone = Object.keys(this.state.rows)
      .map(Number)
      .filter((po) => !where.has(po) && readable.has(this.state.rows[po].m))

    if (gone.length > 0) {
      const names = gone.map((po) => {
        const was = this.state.rows[po].db
        return [was.buyer_name, was.style_no].filter(Boolean).join(" · ") || `order ${po}`
      })

      if (await this.ask.remove(names)) {
        for (const po of gone) {
          try {
            await deleteRow(po)
            delete this.state.rows[po]
            report.removed += 1
          } catch (error) {
            report.refused.push(messageOf(error))
            report.pullAgain = true
          }
        }
      } else {
        report.pullAgain = true
      }
    }

    // 2. Rows with a buyer on them that are not orders yet.
    if (fresh.length > 0) {
      const many = fresh.length > 5
      const agreed = !many || (await this.ask.create(fresh.length, [...new Set(fresh.map(({ on }) => on.sheet.getSheetName()))]))

      if (!agreed) {
        // Then they are rows, and are not asked about again.
        for (const on of sheets) {
          this.markPlain(on, fresh.filter((row) => row.on === on).map((row) => row.row))
        }
      } else {
        for (const { on, row } of fresh) {
          const above = [...where.values()].filter((at) => at.on === on && at.row < row).length

          try {
            const order = await insertRow(on.month, above + 1)
            const mark: Matrix = {}

            for (const c of this.markColumns(on.layout)) this.put(mark, row, c, { custom: { po: order.po_id } })
            this.write(on.sheet, mark)

            // Nothing agreed yet, so everything on the row is news to the order.
            this.state.rows[order.po_id] = { m: on.month, db: this.recordAllDb(order), sh: {} }
            where.set(order.po_id, { on, row })
            report.created += 1
          } catch (error) {
            report.refused.push(messageOf(error))
          }
        }
      }
    }

    // 3. What tied rows now say that they did not say before.
    const batch: { po_id: number; changes: Record<string, unknown> }[] = []
    const sentBy = new Map<number, Record<string, string>>()

    for (const [po, { on, row }] of where) {
      const entry = this.state.rows[po]
      const changes: Record<string, unknown> = {}
      const sent: Record<string, string> = {}

      if (entry.m !== on.month) {
        // Cut from one month sheet and put on another: the order has moved month.
        changes.schedule_month = `${on.month}-01`
        sent[MOVED] = on.month
      }

      for (const field of this.fields) {
        const now = this.record(on.ws, on.layout, row, field)

        if (now === undefined || now === (entry.sh[field] ?? "")) continue
        if (isError(now) || this.refusedAs.get(`${po}:${field}`) === now) continue
        // A formula with nothing in it yet is still being worked out: rows
        // shifted, and the sheet has not caught up with itself.
        if (now === "" && this.isFormula(on, row, field)) continue

        const value = this.orderValue(on, row, field, now)

        if (value === SAY_NOTHING || recordOfDb(value) === (entry.db[field] ?? "")) {
          entry.sh[field] = now
          continue
        }

        changes[API_NAME[field] ?? field] = value
        sent[field] = now
      }

      if (Object.keys(changes).length > 0) {
        batch.push({ po_id: po, changes })
        sentBy.set(po, sent)
      }
    }

    const back = new Map<Scanned, Matrix>()
    const settle: { po: number; on: Scanned; row: number; field: string }[] = []
    let partly = false

    for (let start = 0; start < batch.length; start += 150) {
      const results = await patchRows(batch.slice(start, start + 150))

      for (const result of results) {
        const entry = this.state.rows[result.po_id]
        const sent = sentBy.get(result.po_id) ?? {}
        const at = where.get(result.po_id)

        if (!entry || !at) continue

        if (result.error) {
          // The server names the fields it would not take; the rest of the
          // row is sent again without them.
          const fields = result.error.fields?.map((name) => FIELD_OF[name] ?? name) ?? Object.keys(sent)

          for (const field of fields) {
            if (sent[field] !== undefined) this.refusedAs.set(`${result.po_id}:${field}`, sent[field])
          }

          partly ||= fields.length < Object.keys(sent).length
          report.refused.push(`Row ${at.row + 1} of ${at.on.sheet.getSheetName()}: ${result.error.message}`)
          continue
        }

        for (const [field, record] of Object.entries(sent)) {
          if (field === MOVED) entry.m = record
          else entry.sh[field] = record
        }

        report.sent += 1

        // Writing one field can move another — a total typed over changes the
        // minutes a garment — and those come back into the row.
        const matrix = back.get(at.on) ?? {}
        back.set(at.on, matrix)

        for (const field of this.fields) {
          const now = recordOfDb(result.row[field])
          if (now === (entry.db[field] ?? "")) continue

          entry.db[field] = now

          if (sent[field] === undefined && this.patch(at.on.ws, at.on.layout, at.row, field, result.row, matrix)) {
            settle.push({ po: result.po_id, on: at.on, row: at.row, field })
          }
        }
      }
    }

    for (const [on, matrix] of back) this.write(on.sheet, matrix)

    for (const { po, on, row, field } of settle) {
      const record = this.record(on.ws, on.layout, row, field)
      if (record !== undefined && this.state.rows[po]) this.state.rows[po].sh[field] = record
    }

    // 4. The order the rows stand in.
    for (const on of sheets) {
      const ids = [...where.entries()]
        .filter(([, at]) => at.on === on)
        .sort((a, b) => a[1].row - b[1].row)
        .map(([po]) => po)

      if (ids.join(",") !== (this.state.order[on.month] ?? []).join(",")) {
        await reorderMonth(on.month, ids)
        this.state.order[on.month] = ids
        report.reordered += 1
      }
    }

    // A row refused in part still has fields the order can take.
    if (partly && !report.pullAgain) {
      const again = await this.push()

      report.sent += again.sent
      report.refused.push(...again.refused)
    }

    return report
  }

  private isFormula(on: Scanned, row: number, field: string): boolean {
    const c = on.layout.at[field]
    const cell = c === undefined ? null : on.ws.getCellRaw(row, c)

    return Boolean(cell?.f || cell?.si)
  }

  private orderValue(on: Scanned, row: number, field: string, now: string): unknown | typeof SAY_NOTHING {
    if (field === HIGHLIGHT) return now === "" ? null : now
    if (field === AWARENESS) return now === "1"

    const column = this.columnOf.get(field)
    const c = on.layout.at[field]
    if (!column || c === undefined) return SAY_NOTHING

    const cell = on.ws.getCellRaw(row, c)

    // Typed over a total, it is a figure to keep; worked out by the sheet, it is not.
    if (field === "total_minutes" && cell?.f) return SAY_NOTHING

    const value = cell?.v ?? (this.text(cell) || null)
    const shown = column.type === "text" && typeof value === "number" ? on.sheet.getRange(row, c).getDisplayValue() : ""

    return orderValueOf(column, value, shown)
  }
}

/** A row moved to another month's sheet. Not a field; kept alongside them while it is being sent. */
const MOVED = "\u0000month"

/** The two the server names differently from the row it sends back. */
const API_NAME: Record<string, string> = {
  [HIGHLIGHT]: "schedule_highlight",
  [AWARENESS]: "schedule_awareness",
}
const FIELD_OF: Record<string, string> = {
  schedule_highlight: HIGHLIGHT,
  schedule_awareness: AWARENESS,
  schedule_month: MOVED,
}

function messageOf(error: unknown): string {
  const body = (error as { response?: { data?: { error?: { message?: string } } } })?.response?.data

  return body?.error?.message ?? (error instanceof Error ? error.message : "The server did not answer.")
}
