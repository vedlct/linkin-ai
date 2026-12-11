import type { PoDocument, PoDocumentLine } from "@/services/linkin-api"

import { buyerLabel } from "@/lib/byr-name"

import type { ScheduleColumn } from "./schedule-fields"

/**
 * A buyer's purchase order, read by OCR, turned into rows of My PO.
 *
 * The reading knows a buyer PO's words — PO number, style, quantity, delivery
 * — and the order form's catalogue, which already carries every column of the
 * master schedule. This puts each where the sheet keeps it, and says what it
 * had to guess: an inspection date taken from the delivery date, a row with no
 * quantity.
 *
 * One PO can order several styles — KARIBAN's lists PK903 and PK910 on one
 * sheet. The master schedule gives every style its own row, so each style
 * becomes its own row here, with the quantity its own lines add up to.
 */

/** What the buyer PO itself said, kept beside the row so it can be checked against. */
export type ImportReading = {
  /** The reading in the buyer PO queue, where every field and line can be seen and corrected. */
  stagingId: number
  /** Everything else the PO said, by the catalogue's sections: brand, season, terms, shipping… */
  fields: { key: string; label: string; section: string; value: string; confidence: number | null }[]
  poNumber: string | null
  buyer: string | null
  orderDate: string | null
  deliveryDate: string | null
  unitPrice: string | null
  currency: string | null
  pages: number | null
  /** The colour and size lines this row's quantity comes from. */
  lines: PoDocumentLine[]
  /** What the reader itself warned about. */
  warnings: string[]
  /** How sure the reader was of each cell it filled, 0–100, by the sheet's column. */
  confidence: Record<string, number>
  /** The words in the document each cell was read from. */
  label: Record<string, string>
  /** This style out of how many on the same PO, where there were several. */
  styleOf?: { index: number; count: number }
}

/** One reading, ready to go onto My PO: a new order, or changes to one already there. */
export type ImportItem = {
  id: string
  fileName: string
  /** Changes to an order already on My PO, or a new order. */
  mode: "new" | "update"
  poId?: number
  /** The month sheet it goes on, as 2026-10. */
  month: string
  /** What goes in each column, by the sheet's own names. */
  cells: Record<string, string | null>
  /** For an update: each column that would change, and how. */
  changes: { column: string; head: string; was: string | null; now: string }[]
  /** What was guessed or is missing, in words. */
  notes: string[]
  reading?: ImportReading
}

/** An order already on My PO, as the reading is matched against it. */
export type KnownOrder = { poId: number; month: string; row: Record<string, unknown> }

/** The schedule's own columns that a buyer PO, or the order form's catalogue, can fill directly. */
const SAME_NAME = [
  "inspection_date",
  "yarn_local_status",
  "yarn_import_status",
  "linking_yarn_status",
  "trims_eta",
  "attachment_note",
  "elastic_note",
  "pp_status",
  "production_status_note",
  "projected_local_start",
  "projected_import_start",
  "lead_time_local_days",
  "lead_time_import_days",
  "certificate",
  "costing_minutes",
  "yarn_local_month",
  "yarn_import_month",
]

function clean(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  return text === "" ? null : text
}

/** 2026-10-02, or a date the reading wrote another way, as 2026-10-02. */
function isoDate(value: string | null): string | null {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)

  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10)
}

function sameText(a: unknown, b: unknown): boolean {
  const norm = (value: unknown) => {
    const text = clean(value)
    if (text === null) return ""
    return Number.isFinite(Number(text)) ? String(Number(text)) : text.toUpperCase()
  }

  return norm(a) === norm(b)
}

/** A quantity as the sheet writes it: 1575, not "1,575.00". */
function quantityOf(value: string | number | null): string | null {
  const text = clean(value)
  if (text === null) return null
  const number = Number(text.replace(/,/g, ""))
  return Number.isFinite(number) && number > 0 ? String(Math.round(number * 100) / 100) : null
}

/** Read one buyer PO into rows of My PO: one per style it orders. */
export function rowsFromReading(
  doc: PoDocument,
  merchandiser: string,
  known: KnownOrder[],
  columns: ScheduleColumn[],
  labels: string[] = []
): ImportItem[] {
  const styles = [...new Set(doc.lines.map((line) => clean(line.style_no)).filter((style): style is string => style !== null))]

  if (styles.length < 2) return [rowFromReading(doc, merchandiser, known, columns, labels)]

  return styles.map((style, index) => {
    const lines = doc.lines.filter((line) => clean(line.style_no) === style)
    const quantity = lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0)

    return rowFromReading(doc, merchandiser, known, columns, labels, {
      style,
      quantity: quantity > 0 ? String(quantity) : null,
      lines,
      index,
      count: styles.length,
    })
  })
}

/** Read one buyer PO, or one style of it, into a row of My PO. */
export function rowFromReading(
  doc: PoDocument,
  merchandiser: string,
  known: KnownOrder[],
  columns: ScheduleColumn[],
  labels: string[] = [],
  only?: { style: string; quantity: string | null; lines: PoDocumentLine[]; index: number; count: number }
): ImportItem {
  const entry = (key: string) => doc.fields.find((field) => field.field_key === key)
  const field = (key: string) => clean(entry(key)?.value)
  const notes: string[] = []
  const cells: Record<string, string | null> = {}
  const confidence: Record<string, number> = {}
  const label: Record<string, string> = {}

  /** Where a cell came from: a field of the reading, with how sure it was. */
  const from = (column: string, key: string) => {
    const found = entry(key)
    if (found?.confidence !== null && found?.confidence !== undefined) confidence[column] = Number(found.confidence)
    if (found?.source_label) label[column] = found.source_label
  }

  // BYR NAME the way the sheet writes it: the brand, then whose order it is.
  const brand = field("brand")
  const house = clean(doc.buyer) ?? brand ?? clean(doc.detected_buyer_text)
  const named = buyerLabel([brand, doc.buyer, doc.detected_buyer_text], merchandiser, labels)
  if (named) cells.buyer_name = named
  else if (house) cells.buyer_name = `${house.split("/")[0].trim().toUpperCase()}- ${merchandiser.toUpperCase()}`
  if (house && !doc.buyer) from("buyer_name", "brand")
  if (!house) notes.push("No brand or buyer found — fill in BYR NAME.")

  const style = only?.style ?? clean(doc.style_no) ?? field("style_no") ?? field("customer_po_number")
  cells.style_no = style
  if (!only) from("style_no", "style_no")
  if (!style) notes.push("No style number found — fill in STY/ART/ORD#.")
  if (!only && style?.includes(" / ")) notes.push("This PO orders more than one style. Give each its own row on the sheet.")

  const gauge = field("gauge")
  if (gauge) {
    cells.gauge = gauge.replace(/\s*GG$/i, "")
    from("gauge", "gauge")
  }

  const quantity = only
    ? only.quantity
    : quantityOf(doc.order_qty) ?? quantityOf(field("order_qty")) ?? (doc.line_qty_total > 0 ? String(doc.line_qty_total) : null)
  cells.order_qty = quantity
  if (!only) from("order_qty", "order_qty")
  if (!quantity) notes.push("No order quantity found.")

  const delivery = isoDate(clean(doc.delivery_date) ?? field("delivery_date"))
  const inspection = isoDate(field("inspection_date"))
  cells.inspection_date = inspection ?? delivery
  from("inspection_date", inspection ? "inspection_date" : "delivery_date")
  if (!inspection && delivery) notes.push("PRPSED INSP DT taken from the delivery date on the PO — change it if inspection is earlier.")
  if (!inspection && !delivery) notes.push("No inspection or delivery date found — fill in PRPSED INSP DT.")

  cells.yarn_composition = field("schedule_yarn_composition") ?? field("composition")
  from("yarn_composition", field("schedule_yarn_composition") ? "schedule_yarn_composition" : "composition")

  const details = field("style_details") ? "style_details" : field("style_name") ? "style_name" : "product_category"
  cells.style_details = field(details)
  from("style_details", details)

  for (const key of SAME_NAME) {
    const value = field(key)
    if (value !== null && cells[key] == null) {
      cells[key] = /date|start/.test(key) ? isoDate(value) ?? value : value
      from(key, key)
    }
  }

  if (field("factory")?.toUpperCase().includes("DSIL") || field("factory")?.toUpperCase().includes("DYNAMIC")) cells.dsil_order = "DSIL"

  const po = clean(doc.po_number)
  if (po && po !== style) cells.remarks = `BUYER PO ${po}`

  // Which month sheet: the schedule month if the PO says one, else the month
  // it is to be inspected or delivered in, else this month.
  const month = (isoDate(field("schedule_month")) ?? cells.inspection_date ?? new Date().toISOString().slice(0, 10)).slice(0, 7)

  // Drop what the sheet does not have a column for, and the empties.
  const keys = new Set(columns.map((column) => column.key))
  for (const key of Object.keys(cells)) {
    if (!keys.has(key) || cells[key] === null) delete cells[key]
  }

  const reading: ImportReading = {
    stagingId: doc.staging_id,
    fields: doc.fields
      .filter((entry) => entry.section !== "schedule" && clean(entry.value) !== null)
      .map((entry) => ({
        key: entry.field_key,
        label: entry.label,
        section: entry.section,
        value: clean(entry.value) as string,
        confidence: entry.confidence === null ? null : Number(entry.confidence),
      })),
    poNumber: po,
    buyer: clean(doc.buyer) ?? clean(doc.detected_buyer_text),
    orderDate: isoDate(clean(doc.order_date) ?? field("order_date")),
    deliveryDate: delivery,
    unitPrice: ((price) => (price !== null && Number.isFinite(Number(price)) ? String(Number(price)) : price))(clean(doc.unit_price) ?? field("unit_price")),
    currency: clean(doc.currency_code) ?? field("currency"),
    pages: doc.page_count,
    lines: only?.lines ?? doc.lines,
    warnings: doc.warnings ?? [],
    confidence,
    label,
    styleOf: only ? { index: only.index, count: only.count } : undefined,
  }

  const id = only ? `doc-${doc.staging_id}-${only.index}` : `doc-${doc.staging_id}`

  // An order of theirs with this style already: change it, do not add it twice.
  const matches = style ? known.filter((order) => sameText(order.row.style_no, style)) : []
  const match = matches.find((order) => order.month === month) ?? (matches.length === 1 ? matches[0] : undefined)

  if (match) {
    const heads = new Map(columns.map((column) => [column.key, column.head]))
    const changes = Object.entries(cells)
      .filter(([column, now]) => column !== "buyer_name" && column !== "remarks" && now !== null && !sameText(match.row[column], now))
      .map(([column, now]) => ({ column, head: heads.get(column) ?? column, was: clean(match.row[column]), now: now as string }))

    return {
      id,
      fileName: doc.file_name ?? "",
      mode: "update",
      poId: match.poId,
      month: match.month,
      cells,
      changes,
      notes: changes.length === 0 ? ["Already on My PO as it is — nothing to change."] : notes,
      reading,
    }
  }

  return { id, fileName: doc.file_name ?? "", mode: "new", month, cells, changes: [], notes, reading }
}
