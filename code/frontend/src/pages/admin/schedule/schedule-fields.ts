/**
 * How a cell on a month sheet and a field of an order are the same thing.
 *
 * A spreadsheet cell holds whatever was typed: a number, some words, a date
 * that is really a day count with a format on top, a formula. A field of an
 * order is one definite kind of thing. Everything here is the translation
 * between the two, in both directions, and the way each side is written down
 * so that a change can be told from two spellings of the same value.
 */

export type ScheduleColumn = {
  key: string
  head: string
  width: number
  type: "row-number" | "text" | "number" | "date"
  /** The longest text the field behind the column will hold. */
  max?: number
  /** How the column's heading starts, on one sheet or another. */
  headed: string[]
}

export type ScheduleRow = {
  po_id: number
  po_number: string
  highlight: string | null
  awareness: boolean
  [field: string]: unknown
}

export type HighlightKey = {
  highlight: string
  meaning: string
  fill_hex: string
  text_hex: string
  /** The order the sheet's key lists them in; the later one wins where a row carries two. */
  sort_order: number
}

/**
 * What a tied row and its order last agreed on.
 *
 * Two records per row, one for each side, each in that side's own spelling.
 * A side has changed when it no longer matches its own record — which is the
 * only comparison that is safe, because the sheet writes 46052 where the order
 * writes 2026-01-30 and the two are never going to look alike.
 */
export type SyncState = {
  rows: Record<string, { m: string; db: Record<string, string>; sh: Record<string, string> }>
  /** The order ids of each month, in the order the server last heard. */
  order: Record<string, number[]>
  /** Month sheets that have been opened once, and had their plain rows marked as such. */
  seen: Record<string, 1>
}

/** The two things a row says with colour rather than with a cell. */
export const HIGHLIGHT = "highlight"
export const AWARENESS = "awareness"

/** Worked out by a formula on the sheet; the order only follows. */
export const WORKED_OUT = new Set(["total_minutes", "lead_time_local_days", "lead_time_import_days"])

const MONTHS = [
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
]

/** JANUARY 2026 → 2026-01. A sheet named anything else is nobody's month. */
export function monthOfSheet(name: string): string | null {
  const found = /^([A-Za-z]+)\s+(\d{4})$/.exec(name.trim())
  if (!found) return null

  const index = MONTHS.indexOf(found[1].toUpperCase())
  if (index < 0) return null

  return `${found[2]}-${String(index + 1).padStart(2, "0")}`
}

export function sheetNameOfMonth(month: string): string {
  const [year, number] = month.split("-")
  return `${MONTHS[Number(number) - 1]} ${year}`
}

/* ------------------------------------------------------------------ dates */

const DAY = 86400000
const EPOCH = Date.UTC(1899, 11, 30)

/** 2026-01-30 → 46052, the day count a spreadsheet keeps a date as. */
export function serialOfDate(iso: string): number | null {
  const found = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!found) return null

  return Math.round((Date.UTC(+found[1], +found[2] - 1, +found[3]) - EPOCH) / DAY)
}

export function dateOfSerial(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null

  return new Date(EPOCH + Math.floor(serial) * DAY).toISOString().slice(0, 10)
}

const SHORT_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

function fullYear(year: number): number {
  return year < 100 ? 2000 + year : year
}

/** A date somebody typed as words: 30-Jan-26, 30/01/2026, 30.1.26. */
export function dateOfText(text: string): string | null {
  const value = text.trim()
  if (value === "") return null

  let found = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value)
  if (found) return iso(+found[1], +found[2], +found[3])

  found = /^(\d{1,2})[-/ .]([A-Za-z]{3,9})[-/ .,]+(\d{2,4})$/.exec(value)
  if (found) {
    const month = SHORT_MONTHS.indexOf(found[2].slice(0, 3).toLowerCase())
    return month < 0 ? null : iso(fullYear(+found[3]), month + 1, +found[1])
  }

  found = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/.exec(value)
  if (found) return iso(fullYear(+found[3]), +found[2], +found[1])

  return null
}

function iso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/* ------------------------------------------------------- writing it down */

/** A value from the order, written down for comparing with itself later. */
export function recordOfDb(value: unknown): string {
  if (value === null || value === undefined || value === "") return ""
  if (typeof value === "boolean") return value ? "1" : "0"
  if (typeof value === "number") return String(Number(value.toFixed(6)))

  return String(value)
}

/** A cell's value, written down for comparing with itself later. */
export function recordOfCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return ""
  if (typeof value === "boolean") return value ? "1" : "0"
  if (typeof value === "number") return String(Number(value.toFixed(6)))

  return String(value)
}

/** #DIV/0!, #REF! and the rest: a formula that has nothing to say yet. */
export function isError(record: string): boolean {
  return /^#(REF|DIV\/0|VALUE|NAME\?|N\/A|NUM|NULL|SPILL|CALC)/.test(record)
}

/* ------------------------------------------------------ sheet → order */

/** Returned where a cell says nothing the order can be told. */
export const SAY_NOTHING = Symbol("say nothing")

/**
 * What to send to the order for what a cell now holds.
 *
 * `value` is what the cell works out to and `shown` is what it displays — a
 * date cell works out to 46052 and displays 30-Jan-26, and a words column
 * wants the second.
 */
export function orderValueOf(
  column: ScheduleColumn,
  value: unknown,
  shown: string
): unknown | typeof SAY_NOTHING {
  const empty = value === null || value === undefined || value === ""

  // Infinity is what a spreadsheet makes of text like 72E8820 when it takes it
  // for a number. Whatever was meant, it was not that, and no order is told it.
  if (typeof value === "number" && !Number.isFinite(value)) return SAY_NOTHING

  if (column.type === "number") {
    if (empty) return column.key === "order_qty" ? 0 : null

    const number = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim())

    if (!Number.isFinite(number)) return column.key === "order_qty" ? 0 : null

    if (column.key.startsWith("lead_time")) {
      // A lead time below nought is two dates the wrong way round, not a fact.
      return number < 0 || number > 999 ? null : Math.round(number)
    }

    return number < 0 ? SAY_NOTHING : Number(number.toFixed(2))
  }

  if (column.type === "date") {
    if (empty) return null
    if (typeof value === "number") return dateOfSerial(value)

    return dateOfText(String(value))
  }

  if (empty) return null

  const text = shown.trim() !== "" ? shown.trim() : String(value).trim()

  // A date typed into a words column — the yarn in-house columns hold IN-HOUSE
  // on one row and 25-Dec-25 on the next — is kept as the date it is, which is
  // how the import keeps it.
  if (typeof value === "number" && shown !== "") {
    const date = dateOfText(shown)
    if (date) return date
  }

  if (column.key === "dsil_order") {
    // The sheet writes DSIL for the second factory and nothing for the first.
    return /D[SI]{2}L/i.test(text) ? "DSIL" : text === "" ? null : text
  }

  return column.max ? text.slice(0, column.max) : text
}

/* ------------------------------------------------------ order → sheet */

export type CellPatch = { v: string | number | null; t: number | null; f: null; si: null; p: null }

/** The cell to write for what the order now holds. */
export function cellOf(column: ScheduleColumn, value: unknown): CellPatch {
  const blank: CellPatch = { v: null, t: null, f: null, si: null, p: null }

  if (value === null || value === undefined || value === "") return blank

  if (column.type === "date") {
    const serial = typeof value === "string" ? serialOfDate(value) : null

    return serial === null ? { ...blank, v: String(value), t: 1 } : { ...blank, v: serial, t: 2 }
  }

  if (column.type === "number") {
    const number = Number(value)

    return Number.isFinite(number) ? { ...blank, v: number, t: 2 } : { ...blank, v: String(value), t: 1 }
  }

  // The gauge column holds 5, 7, 12 as numbers on the client's own sheets.
  if (column.key === "gauge" && /^\d+(\.\d+)?$/.test(String(value))) {
    return { ...blank, v: Number(value), t: 2 }
  }

  return { ...blank, v: String(value), t: 1 }
}

/* --------------------------------------------------------------- colour */

export function normaliseHex(hex: string | null | undefined): string {
  if (!hex) return ""

  const value = hex.trim().toUpperCase()

  if (/^#[0-9A-F]{6}$/.test(value)) return value
  if (/^#[0-9A-F]{3}$/.test(value)) return "#" + [...value.slice(1)].map((c) => c + c).join("")

  const rgb = /^RGBA?\((\d+),\s*(\d+),\s*(\d+)/.exec(value)
  if (rgb) return "#" + [rgb[1], rgb[2], rgb[3]].map((n) => (+n).toString(16).padStart(2, "0")).join("").toUpperCase()

  return value
}

/**
 * Which of the sheet's five meanings a fill colour carries, if any.
 *
 * By closeness rather than by exact match: the workbook has three greys in use
 * for pre-booking and a planner picking "yellow" from a palette will not pick
 * the workbook's yellow to the digit.
 */
export function highlightOfFill(hex: string, key: HighlightKey[]): string {
  const colour = normaliseHex(hex)

  if (colour === "" || colour === "#FFFFFF") return ""

  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16))
  if ([r, g, b].some(Number.isNaN)) return ""

  let nearest = ""
  let nearestDistance = 60 * 60 * 3 + 1

  for (const entry of key) {
    if (entry.highlight === AWARENESS) continue

    const fill = normaliseHex(entry.fill_hex)
    const [kr, kg, kb] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16))
    const distance = (r - kr) ** 2 + (g - kg) ** 2 + (b - kb) ** 2

    if (distance < nearestDistance) {
      nearest = entry.highlight
      nearestDistance = distance
    }
  }

  return nearest
}

/** Red lettering: read this row before acting on it. */
export function isAwarenessRed(hex: string): boolean {
  const colour = normaliseHex(hex)
  if (!/^#[0-9A-F]{6}$/.test(colour)) return false

  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16))

  return r >= 200 && g <= 60 && b <= 60
}

/** Headings are compared the way the import compares them: letters and digits only. */
export function normaliseHeading(text: unknown): string {
  return String(text ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "")
}
