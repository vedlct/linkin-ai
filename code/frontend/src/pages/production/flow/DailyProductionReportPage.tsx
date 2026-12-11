import { Check, ChevronLeft, ChevronRight, Download, Pencil, X } from "lucide-react"
import { useMemo, useState, type CSSProperties, type ReactNode } from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { buildSheet, STYLES, WIDTHS, type Cell, type Input, type Sheet } from "./daily-sheet"
import { errorText, today, useGetDailyProductionReportQuery, useSaveReportExtrasMutation, type DailyReport, type ExtraCode } from "./flow-api"
import { field } from "./flow-bits"

/**
 * The Daily Production Report, drawn as the factory's sheet
 * (BWSL/PRD(LIN)/03/004) and downloadable as the same workbook.
 *
 * The section columns come from the production flow. The additional report,
 * G.P.Q. sample, linking side joint, out rec and remarks are typed here.
 */

/** Screen size of the sheet against Excel at 100%. */
const SCALE = 0.74
const px = (pt: number) => Math.round(pt * 1.333 * SCALE * 10) / 10
const colPx = (chars: number) => Math.round((chars * 7 + 5) * SCALE)

function shiftDay(date: string, by: number) {
  const d = new Date(`${date}T00:00:00`)
  d.setDate(d.getDate() + by)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

const keyOf = (input: Input) => (input.kind === "extra" ? `x:${input.code}` : `r:${input.poId}`)

export function DailyProductionReportPage() {
  const [date, setDate] = useState(today())
  const report = useGetDailyProductionReportQuery(date)
  const sheet = useMemo(() => (report.data ? buildSheet(report.data) : null), [report.data])
  const { canWrite } = useAuth()
  const writable = canWrite("production")
  const [save, saving] = useSaveReportExtrasMutation()
  const [draft, setDraft] = useState<Record<string, string> | null>(null)

  const go = (to: string) => {
    setDraft(null)
    setDate(to)
  }

  const startEdit = () => {
    if (!sheet) return
    const start: Record<string, string> = {}
    for (const row of sheet.rows) {
      for (const c of row.cells) {
        if (c.input) start[keyOf(c.input)] = c.v === null || c.v === 0 ? "" : String(c.v)
      }
    }
    setDraft(start)
  }

  const submit = async () => {
    if (!draft) return
    const items: Partial<Record<ExtraCode, number>> = {}
    const remarks: Record<number, string> = {}
    for (const [k, value] of Object.entries(draft)) {
      if (k.startsWith("x:")) items[k.slice(2) as ExtraCode] = Number(value) || 0
      else remarks[Number(k.slice(2))] = value
    }
    try {
      await save({ date, items, remarks }).unwrap()
      toast.success("Report saved.")
      setDraft(null)
    } catch (error) {
      toast.error(errorText(error, "The report could not be saved."))
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Daily Production Report"
        actions={
          draft ? (
            <>
              <Button variant="outline" onClick={() => setDraft(null)}>
                <X /> Cancel
              </Button>
              <Button onClick={submit} disabled={saving.isLoading}>
                <Check /> Save
              </Button>
            </>
          ) : (
            <>
              {writable ? (
                <Button variant="outline" onClick={startEdit} disabled={!sheet}>
                  <Pencil /> Fill in the extra boxes
                </Button>
              ) : null}
              <Button variant="outline" disabled={!sheet} onClick={() => void exportExcel(report.data!, sheet!)}>
                <Download /> Export to Excel
              </Button>
            </>
          )
        }
      />

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="dpr-date">
            Production date
          </label>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Day before" onClick={() => go(shiftDay(date, -1))}>
              <ChevronLeft />
            </Button>
            <input id="dpr-date" type="date" max={today()} className={cn(field, "w-44")} value={date} onChange={(e) => e.target.value && go(e.target.value)} />
            <Button variant="outline" size="icon" aria-label="Day after" disabled={date >= today()} onClick={() => go(shiftDay(date, 1))}>
              <ChevronRight />
            </Button>
          </div>
        </div>
        <p className="max-w-3xl pb-1 text-xs text-muted-foreground">
          {draft ? (
            "Type the day's additional report, G.P.Q. sample, linking side joint, out rec and remarks in the white boxes, then Save. The TOTAL beside each adds up the month."
          ) : (
            <>
              The section figures come from what each section enters in{" "}
              <Link to="/production/flow" className="underline">
                Production Flow
              </Link>
              : knitting received at linking, linking accepted, trimming and mending QI OK, wash accepted. TOTAL is everything up to this date; BAL. is TOTAL minus the section before.
            </>
          )}
        </p>
      </div>

      {report.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : report.error || !sheet ? (
        <p className="text-sm text-destructive">{errorText(report.error, "The report could not be read.")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-white p-4 shadow-sm">
          <SheetView sheet={sheet} draft={draft} onChange={(k, value) => setDraft((d) => (d ? { ...d, [k]: value } : d))} />
          {report.data!.rows.length === 0 ? <p className="mt-3 text-sm text-zinc-600">No style was running on this day.</p> : null}
        </div>
      )}
    </div>
  )
}

function cellStyle(c: Cell, height: number): CSSProperties {
  const s = STYLES[c.s]
  return {
    fontFamily: "Calibri, Carlito, 'Segoe UI', Arial, sans-serif",
    fontSize: px(s.size),
    fontWeight: s.bold ? 700 : 400,
    color: s.color ? `#${s.color}` : "#000",
    background: s.fill ? `#${s.fill}` : undefined,
    border: s.border ? "1px solid #000" : undefined,
    textAlign: "center",
    verticalAlign: "middle",
    whiteSpace: s.wrap ? "normal" : "nowrap",
    lineHeight: 1.1,
    padding: "0 2px",
    height,
  }
}

/** The sheet as an HTML table: the workbook's columns, merges and fills. */
function SheetView({ sheet, draft, onChange }: { sheet: Sheet; draft: Record<string, string> | null; onChange: (key: string, value: string) => void }) {
  // Cells hidden under a merge, as "row:col".
  const covered = new Set<string>()
  sheet.rows.forEach((row, ri) => {
    for (const c of row.cells) {
      for (let dr = 0; dr < (c.rows ?? 1); dr++) {
        for (let dc = 0; dc < (c.cols ?? 1); dc++) {
          if (dr || dc) covered.add(`${ri + dr}:${c.col + dc}`)
        }
      }
    }
  })

  return (
    <table className="border-collapse text-black" style={{ tableLayout: "fixed", width: WIDTHS.reduce((t, w) => t + colPx(w), 0) }}>
      <colgroup>
        {WIDTHS.map((w, i) => (
          <col key={i} style={{ width: colPx(w) }} />
        ))}
      </colgroup>
      <tbody>
        {sheet.rows.map((row, ri) => {
          const at = new Map(row.cells.map((c) => [c.col, c]))
          const h = px(row.gap ? Math.min(row.height, 8) : row.height)
          const tds: ReactNode[] = []
          for (let ci = 1; ci <= WIDTHS.length; ci++) {
            if (covered.has(`${ri}:${ci}`)) continue
            const c = at.get(ci)
            tds.push(c ? <SheetCell key={ci} cell={c} height={h} draft={draft} onChange={onChange} /> : <td key={ci} style={{ height: h }} />)
          }
          return (
            <tr key={ri} style={{ height: h }} className={cn(sheet.pageBreakAfter === ri + 1 && "border-b-2 border-dashed border-zinc-300")}>
              {tds}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function SheetCell({ cell: c, height, draft, onChange }: { cell: Cell; height: number; draft: Record<string, string> | null; onChange: (key: string, value: string) => void }) {
  let content: ReactNode = c.v ?? ""
  if (draft && c.input) {
    const input = c.input
    const k = keyOf(input)
    content = (
      <input
        value={draft[k] ?? ""}
        onChange={(e) => onChange(k, input.kind === "extra" ? e.target.value.replace(/[^\d]/g, "") : e.target.value)}
        inputMode={input.kind === "extra" ? "numeric" : undefined}
        maxLength={input.kind === "remark" ? 120 : 8}
        className="w-full rounded-sm border border-sky-600 bg-white px-1 text-center outline-none focus:ring-2 focus:ring-sky-400"
        style={{ font: "inherit", height: Math.max(height - 6, 18) }}
        aria-label={input.kind === "remark" ? "Remark" : input.code}
      />
    )
  } else if (c.link) {
    content = (
      <Link to={`/production/flow/order/${c.link}`} className="hover:underline">
        {c.v}
      </Link>
    )
  }
  return (
    <td colSpan={c.cols} rowSpan={c.rows} style={cellStyle(c, height)}>
      {content}
    </td>
  )
}

// ------------------------------------------------------------------ Excel

async function exportExcel(report: DailyReport, sheet: Sheet) {
  try {
    const { default: ExcelJS } = await import("exceljs")
    const book = new ExcelJS.Workbook()
    const ws = book.addWorksheet(report.date, {
      pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true },
      views: [{ state: "frozen", xSplit: sheet.freeze.col, ySplit: sheet.freeze.row }],
    })
    ws.columns = WIDTHS.map((w) => ({ width: w }))

    sheet.rows.forEach((row, ri) => {
      const r = ri + 1
      ws.getRow(r).height = row.height
      for (const c of row.cells) {
        const s = STYLES[c.s]
        ws.getCell(r, c.col).value = c.f ? { formula: c.f, result: typeof c.v === "number" ? c.v : 0 } : c.v
        const style = {
          font: { name: "Calibri", size: s.size, bold: !!s.bold, color: { argb: `FF${s.color ?? "000000"}` } },
          alignment: { horizontal: "center" as const, vertical: "middle" as const, wrapText: !!s.wrap },
          ...(s.fill ? { fill: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: `FF${s.fill}` } } } : {}),
          ...(s.border ? { border: { top: { style: "thin" as const }, left: { style: "thin" as const }, bottom: { style: "thin" as const }, right: { style: "thin" as const } } } : {}),
        }
        const rows = c.rows ?? 1
        const cols = c.cols ?? 1
        for (let dr = 0; dr < rows; dr++) {
          for (let dc = 0; dc < cols; dc++) Object.assign(ws.getCell(r + dr, c.col + dc), style)
        }
        if (rows > 1 || cols > 1) ws.mergeCells(r, c.col, r + rows - 1, c.col + cols - 1)
      }
    })

    if (sheet.pageBreakAfter) ws.getRow(sheet.pageBreakAfter).addPageBreak()
    ws.pageSetup.printArea = `A1:U${sheet.rows.length}`

    const blob = new Blob([await book.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.download = `DAILY PRODUCTION REPORT-${report.date}.xlsx`
    link.click()
    URL.revokeObjectURL(link.href)
  } catch {
    toast.error("The Excel file could not be made.")
  }
}
