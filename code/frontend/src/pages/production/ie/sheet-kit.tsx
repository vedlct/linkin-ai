/* eslint-disable react-refresh/only-export-components */
import { useMemo, type CSSProperties, type ReactNode } from "react"
import { toast } from "sonner"

/**
 * A sheet built once and drawn twice: as an HTML table on the page and as a
 * worksheet in the Excel download, so the two cannot drift apart.
 *
 * A builder places cells by row and column the way the factory's workbook
 * has them — merges, fills, borders, number formats and the formulas — and
 * the value shown on the page is the formula's result worked out here.
 */

export type Fmt = "0" | "0.0" | "0.00" | "0%" | "0.0%" | "0.00%" | "mc0" | "mc1" | "mc2" | "pcs" | "min" | "dmmm" | "dmmmyy" | "dev"

const EXCEL_FMT: Record<Fmt, string> = {
  "0": "0",
  "0.0": "0.0",
  "0.00": "0.00",
  "0%": "0%",
  "0.0%": "0.0%",
  "0.00%": "0.00%",
  mc0: '#,##0 "M/c."',
  mc1: '#,##0.0 "M/c."',
  mc2: '#,##0.00 "M/c."',
  pcs: '#,##0 "Pcs"',
  min: '#,##0 "Min."',
  dmmm: "d-mmm",
  dmmmyy: "d-mmm-yy",
  dev: '[Green]0" ▲";[Red]0" ▼";"NIL"',
}

export type St = {
  size?: number
  bold?: boolean
  italic?: boolean
  fill?: string
  color?: string
  border?: boolean
  wrap?: boolean
  align?: "left" | "center" | "right"
  fmt?: Fmt
}

export type Value = string | number | null

export type Cell = { col: number; v: Value; f?: string; s: St; cols?: number; rows?: number }
export type Row = { h: number; cells: Cell[] }
export type Sheet = {
  name: string
  widths: number[]
  rows: Row[]
  freeze?: { row: number; col: number }
  landscape?: boolean
}

/** Column number → letter: 1 → A, 27 → AA. */
export function L(n: number): string {
  let s = ""
  while (n > 0) {
    const m = (n - 1) % 26
    s = String.fromCharCode(65 + m) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

export const at = (col: number, row: number) => `${L(col)}${row}`

/** Places cells on a grid; rows grow as cells land on them. */
export class SheetBuilder {
  private grid = new Map<number, Map<number, Cell>>()
  private heights = new Map<number, number>()
  freeze?: { row: number; col: number }
  name: string
  widths: number[]
  landscape: boolean
  constructor(name: string, widths: number[], landscape = true) {
    this.name = name
    this.widths = widths
    this.landscape = landscape
  }

  /** The last row that holds anything. */
  get last() {
    return Math.max(0, ...this.grid.keys(), ...this.heights.keys())
  }

  h(row: number, height: number) {
    this.heights.set(row, height)
    return this
  }

  set(row: number, col: number, v: Value, s: St, opts: { f?: string; cols?: number; rows?: number } = {}) {
    if (!this.grid.has(row)) this.grid.set(row, new Map())
    this.grid.get(row)!.set(col, { col, v, s, ...opts })
    return this
  }

  /** A run of cells across a row, one per column from `col`. */
  line(row: number, col: number, values: Value[], s: St) {
    values.forEach((v, i) => this.set(row, col + i, v, s))
    return this
  }

  /** Every cell of a block gets the style — the borders of an empty table. */
  box(row: number, col: number, rows: number, cols: number, s: St) {
    for (let r = row; r < row + rows; r++) {
      for (let c = col; c < col + cols; c++) {
        if (!this.grid.get(r)?.has(c)) this.set(r, c, null, s)
      }
    }
    return this
  }

  build(): Sheet {
    const last = this.last
    const rows: Row[] = []
    for (let r = 1; r <= last; r++) {
      const cells = [...(this.grid.get(r)?.values() ?? [])].sort((a, b) => a.col - b.col)
      rows.push({ h: this.heights.get(r) ?? 15, cells })
    }
    return { name: this.name, widths: this.widths, rows, freeze: this.freeze, landscape: this.landscape }
  }
}

// ------------------------------------------------------------------ shared pieces

/** Office theme colours the workbook uses, with their tints worked out. */
export const C = {
  white: "FFFFFF",
  grey: "D9D9D9",
  stone: "E7E6E6",
  stoneDark: "D0CECE",
  silver: "DBDBDB",
  silverLight: "EDEDED",
  gold: "FFC000",
  goldLight: "FFE699",
  goldPale: "FFF2CC",
  goldMid: "FFD966",
  peach: "F8CBAD",
  sage: "C6E0B4",
  sky: "BDD7EE",
  yellow: "FFFF00",
  lemon: "FFFF9B",
  cream: "FFFF8B",
  rose: "FFDDDD",
  blush: "FFD1D1",
  lime: "92D050",
  mint: "99FF99",
  aqua: "00FF99",
  pink: "FFCCFF",
} as const

const pad = (n: number) => String(n).padStart(2, "0")

/** "2026-07-01" → "01-07-2026". */
export const dmy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`

export function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// ------------------------------------------------------------------ display

const group = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** The cell as Excel would show it with the same number format. */
export function show(v: Value, fmt?: Fmt): { text: string; color?: string } {
  if (v === null || v === undefined || v === "") return { text: "" }
  if (typeof v === "string") {
    if ((fmt === "dmmm" || fmt === "dmmmyy") && /^\d{4}-\d{2}-\d{2}/.test(v)) {
      const d = Number(v.slice(8, 10))
      const m = MON[Number(v.slice(5, 7)) - 1]
      return { text: fmt === "dmmm" ? `${d}-${m}` : `${d}-${m}-${v.slice(2, 4)}` }
    }
    return { text: v }
  }
  if (!Number.isFinite(v)) return { text: "#DIV/0!" }
  switch (fmt) {
    case "0":
      return { text: String(Math.round(v)) }
    case "0.0":
      return { text: v.toFixed(1) }
    case "0.00":
      return { text: v.toFixed(2) }
    case "0%":
      return { text: `${(v * 100).toFixed(0)}%` }
    case "0.0%":
      return { text: `${(v * 100).toFixed(1)}%` }
    case "0.00%":
      return { text: `${(v * 100).toFixed(2)}%` }
    case "mc0":
      return { text: `${group.format(v)} M/c.` }
    case "mc1":
      return { text: `${v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M/c.` }
    case "mc2":
      return { text: `${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} M/c.` }
    case "pcs":
      return { text: `${group.format(v)} Pcs` }
    case "min":
      return { text: `${group.format(v)} Min.` }
    case "dev": {
      const r = Math.round(v)
      if (r === 0) return { text: "NIL" }
      return r > 0 ? { text: `${r} ▲`, color: "#00B050" } : { text: `${Math.abs(r)} ▼`, color: "#FF0000" }
    }
    default:
      return { text: Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100) }
  }
}

// ------------------------------------------------------------------ the page

const pt = (size: number, scale: number) => Math.round(size * 1.333 * scale * 10) / 10
const colPx = (chars: number, scale: number) => Math.round((chars * 7 + 5) * scale)

function cellStyle(s: St, height: number, scale: number): CSSProperties {
  return {
    fontFamily: "Calibri, Carlito, 'Segoe UI', Arial, sans-serif",
    fontSize: pt(s.size ?? 11, scale),
    fontWeight: s.bold ? 700 : 400,
    fontStyle: s.italic ? "italic" : undefined,
    color: s.color ? `#${s.color}` : "#000",
    background: s.fill ? `#${s.fill}` : undefined,
    border: s.border ? "1px solid #000" : undefined,
    textAlign: s.align ?? "center",
    verticalAlign: "middle",
    whiteSpace: s.wrap ? "normal" : "nowrap",
    overflow: "hidden",
    lineHeight: 1.1,
    padding: "0 3px",
    height,
  }
}

/** The sheet as an HTML table: the workbook's columns, merges and fills. */
export function SheetView({ sheet, scale = 0.74 }: { sheet: Sheet; scale?: number }) {
  // Cells hidden under a merge, as "row:col".
  const covered = useMemo(() => {
    const out = new Set<string>()
    sheet.rows.forEach((row, ri) => {
      for (const c of row.cells) {
        for (let dr = 0; dr < (c.rows ?? 1); dr++) {
          for (let dc = 0; dc < (c.cols ?? 1); dc++) if (dr || dc) out.add(`${ri + dr}:${c.col + dc}`)
        }
      }
    })
    return out
  }, [sheet])

  const width = sheet.widths.reduce((t, w) => t + colPx(w, scale), 0)

  return (
    <table className="border-collapse text-black" style={{ tableLayout: "fixed", width }}>
      <colgroup>
        {sheet.widths.map((w, i) => (
          <col key={i} style={{ width: colPx(w, scale) }} />
        ))}
      </colgroup>
      <tbody>
        {sheet.rows.map((row, ri) => {
          const byCol = new Map(row.cells.map((c) => [c.col, c]))
          const h = pt(row.h, scale)
          const tds: ReactNode[] = []
          for (let ci = 1; ci <= sheet.widths.length; ci++) {
            if (covered.has(`${ri}:${ci}`)) continue
            const c = byCol.get(ci)
            if (!c) {
              tds.push(<td key={ci} style={{ height: h }} />)
              continue
            }
            const shown = show(c.v, c.s.fmt)
            const style = cellStyle(c.s, h, scale)
            if (shown.color) style.color = shown.color
            tds.push(
              <td key={ci} colSpan={c.cols} rowSpan={c.rows} style={style} title={shown.text.length > 18 ? shown.text : undefined}>
                {shown.text}
              </td>,
            )
          }
          return (
            <tr key={ri} style={{ height: h }}>
              {tds}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// ------------------------------------------------------------------ Excel

const SAFE = /[\\/?*[\]:]/g

/** One workbook, a worksheet per sheet, downloaded under `fileName`. */
export async function exportBook(fileName: string, sheets: Sheet[]) {
  try {
    const { default: ExcelJS } = await import("exceljs")
    const book = new ExcelJS.Workbook()
    const used = new Set<string>()

    for (const sheet of sheets) {
      let name = sheet.name.replace(SAFE, "-").slice(0, 31) || "Sheet"
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${sheet.name.replace(SAFE, "-").slice(0, 28)} ${i}`
      used.add(name.toLowerCase())

      const ws = book.addWorksheet(name, {
        pageSetup: { orientation: sheet.landscape === false ? "portrait" : "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true },
        views: sheet.freeze ? [{ state: "frozen", xSplit: sheet.freeze.col - 1, ySplit: sheet.freeze.row - 1 }] : undefined,
      })
      ws.columns = sheet.widths.map((w) => ({ width: w }))

      sheet.rows.forEach((row, ri) => {
        const r = ri + 1
        ws.getRow(r).height = row.h
        for (const c of row.cells) {
          const s = c.s
          let value: unknown = c.v
          if (typeof c.v === "string" && (s.fmt === "dmmm" || s.fmt === "dmmmyy") && /^\d{4}-\d{2}-\d{2}$/.test(c.v)) {
            value = new Date(`${c.v}T00:00:00Z`)
          }
          if (c.f) value = { formula: c.f, result: typeof c.v === "number" && Number.isFinite(c.v) ? c.v : undefined }
          const style = {
            font: { name: "Calibri", size: s.size ?? 11, bold: !!s.bold, italic: !!s.italic, color: { argb: `FF${s.color ?? "000000"}` } },
            alignment: { horizontal: s.align ?? ("center" as const), vertical: "middle" as const, wrapText: !!s.wrap },
            ...(s.fmt ? { numFmt: EXCEL_FMT[s.fmt] } : {}),
            ...(s.fill ? { fill: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: `FF${s.fill}` } } } : {}),
            ...(s.border ? { border: { top: { style: "thin" as const }, left: { style: "thin" as const }, bottom: { style: "thin" as const }, right: { style: "thin" as const } } } : {}),
          }
          const rows = c.rows ?? 1
          const cols = c.cols ?? 1
          for (let dr = 0; dr < rows; dr++) {
            for (let dc = 0; dc < cols; dc++) Object.assign(ws.getCell(r + dr, c.col + dc), style)
          }
          ws.getCell(r, c.col).value = value as never
          if (rows > 1 || cols > 1) ws.mergeCells(r, c.col, r + rows - 1, c.col + cols - 1)
        }
      })
      ws.pageSetup.printArea = `A1:${L(sheet.widths.length)}${sheet.rows.length}`
    }

    const blob = new Blob([await book.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.download = fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`
    link.click()
    URL.revokeObjectURL(link.href)
  } catch {
    toast.error("The Excel file could not be made.")
  }
}
