import type { ICellData, IColorStyle, IRange, IStyleData, IWorkbookData } from "@univerjs/presets"
import type { FWorkbook } from "@univerjs/sheets/facade"
import type { Workbook, Worksheet } from "exceljs"

/**
 * Hand the schedule back as an Excel file.
 *
 * The workbook lives here now, but it still gets emailed to buyers and printed
 * for meetings, and both of those want a .xlsx — one that opens in Excel as
 * the same workbook, on the sheet somebody was looking at, and prints on the
 * one landscape page it has always printed on.
 *
 * So everything on the screen goes into the file: every sheet, hidden ones
 * still hidden; values, formulas, number formats, fonts, fills, borders,
 * merged cells, words formatted differently inside one cell, column widths,
 * row heights, frozen panes, filters, notes, pictures, conditional formatting
 * and input limits. The print settings ride along from the client's original.
 *
 * The library that writes the file is a megabyte, so it is fetched when
 * somebody asks for a download and not before.
 */

const BORDER = [
  undefined, "thin", "hair", "dotted", "dashed", "dashDot", "dashDotDot", "double",
  "medium", "mediumDashed", "mediumDashDot", "mediumDashDotDot", "slantDashDot", "thick",
] as const

const HORIZONTAL = [undefined, "left", "center", "right", "justify", "justify", "distributed"] as const
const VERTICAL = [undefined, "top", "middle", "bottom"] as const

/** Pixels on the screen to the unit a .xlsx measures a picture in. */
const EMU = 9525

type Notes = Record<string, Record<string, Record<string, { row: number; col: number; note: string; width?: number; height?: number }>>>
type Filters = Record<string, { ref?: IRange }>
type Pictures = Record<string, { data?: Record<string, Picture>; order?: string[] }>
type Picture = {
  source?: string
  transform?: { width?: number; height?: number }
  sheetTransform?: { from?: { column: number; columnOffset: number; row: number; rowOffset: number } }
}
type Conditions = Record<string, { ranges: IRange[]; stopIfTrue?: boolean; rule: Record<string, unknown> }[]>
type Limits = Record<string, { type: string; operator?: string; formula1?: string; formula2?: string | null; allowBlank?: boolean; ranges: IRange[] }[]>
type PrintSetup = {
  orientation?: "portrait" | "landscape"
  paperSize?: number
  scale?: number
  fitToPage?: boolean
  fitToWidth?: number
  fitToHeight?: number
  horizontalCentered?: boolean
  verticalCentered?: boolean
  printArea?: string
  printTitlesRow?: string
  printTitlesColumn?: string
  rowBreaks?: number[]
  colBreaks?: number[]
  margins?: { left: number; right: number; top: number; bottom: number; header: number; footer: number }
}

function argb(colour: IColorStyle | string | null | undefined | void): { argb: string } | undefined {
  const hex = (typeof colour === "string" ? colour : colour?.rgb)?.trim()
  if (!hex) return undefined

  if (/^#[0-9a-f]{6}$/i.test(hex)) return { argb: "FF" + hex.slice(1).toUpperCase() }

  const found = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(hex)
  if (!found) return undefined

  return { argb: "FF" + [found[1], found[2], found[3]].map((n) => (+n).toString(16).padStart(2, "0")).join("").toUpperCase() }
}

function fontOf(style: IStyleData | Record<string, unknown> | null | undefined) {
  const s = (style ?? {}) as IStyleData

  return {
    name: s.ff ?? "Calibri",
    size: s.fs ?? 11,
    bold: s.bl === 1,
    italic: s.it === 1,
    underline: s.ul?.s === 1,
    strike: s.st?.s === 1,
    color: argb(s.cl),
  }
}

function letters(column: number): string {
  let name = ""
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name

  return name
}

function a1(range: IRange): string {
  const from = `${letters(range.startColumn)}${range.startRow + 1}`
  const to = `${letters(range.endColumn)}${range.endRow + 1}`

  return from === to ? from : `${from}:${to}`
}

function held<T>(snapshot: IWorkbookData, name: string): T {
  const kept = snapshot.resources?.find((resource) => resource.name === name)?.data

  try {
    return kept ? (JSON.parse(kept) as T) : ({} as T)
  } catch {
    return {} as T
  }
}

export async function downloadAsExcel(book: FWorkbook, fileName: string): Promise<void> {
  const { default: ExcelJS } = await import("exceljs")

  const snapshot: IWorkbookData = book.save()
  const out = new ExcelJS.Workbook()

  const notes = held<Notes>(snapshot, "SHEET_NOTE_PLUGIN")
  const filters = held<Filters>(snapshot, "SHEET_FILTER_PLUGIN")
  const pictures = held<Pictures>(snapshot, "SHEET_DRAWING_PLUGIN")
  const conditions = held<Conditions>(snapshot, "SHEET_CONDITIONAL_FORMATTING_PLUGIN")
  const limits = held<Limits>(snapshot, "SHEET_DATA_VALIDATION_PLUGIN")

  const styleOf = (cell: ICellData): IStyleData | null => {
    if (!cell.s) return null
    return typeof cell.s === "string" ? (snapshot.styles[cell.s] ?? null) : cell.s
  }

  const sheets = snapshot.sheetOrder.filter((id) => snapshot.sheets[id])

  // Excel opens a workbook on its "active" sheet and will not keep that sheet
  // hidden. Left unsaid, the active sheet is the first one — which in this
  // workbook is hidden, and Excel would unhide it and open there.
  const looking = book.getActiveSheet()?.getSheetId()
  const firstShown = sheets.findIndex((id) => !snapshot.sheets[id].hidden)
  const opensOn = Math.max(0, looking && !snapshot.sheets[looking]?.hidden ? sheets.indexOf(looking) : firstShown)

  out.views = [{ x: 0, y: 0, width: 28000, height: 16000, firstSheet: Math.max(0, firstShown), activeTab: opensOn, visibility: "visible" }]

  const breaks: { rows: number[]; columns: number[] }[] = []

  for (const id of sheets) {
    const sheet = snapshot.sheets[id]
    const live = book.getSheetBySheetId(id)
    const freeze = sheet.freeze
    const frozen = freeze && (freeze.xSplit > 0 || freeze.ySplit > 0)

    const ws = out.addWorksheet((sheet.name ?? id).slice(0, 31), {
      properties: sheet.tabColor ? { tabColor: argb(sheet.tabColor) } : undefined,
      views: [{
        state: frozen ? "frozen" : "normal",
        xSplit: frozen ? freeze.xSplit : undefined,
        ySplit: frozen ? freeze.ySplit : undefined,
        zoomScale: Math.round((sheet.zoomRatio ?? 1) * 100),
        showGridLines: sheet.showGridlines !== 0,
      }],
      state: sheet.hidden ? "hidden" : "visible",
    })

    if (sheet.defaultColumnWidth) ws.properties.defaultColWidth = (sheet.defaultColumnWidth - 5) / 7
    if (sheet.defaultRowHeight) ws.properties.defaultRowHeight = sheet.defaultRowHeight * 0.75

    for (const [c, column] of Object.entries(sheet.columnData ?? {})) {
      const target = ws.getColumn(Number(c) + 1)
      if (column?.w) target.width = Math.max(0, (column.w - 5) / 7)
      if (column?.hd) target.hidden = true
    }

    for (const [r, row] of Object.entries(sheet.rowData ?? {})) {
      const target = ws.getRow(Number(r) + 1)
      const height = row?.ah ?? row?.h
      if (height) target.height = height * 0.75
      if (row?.hd) target.hidden = true
    }

    for (const [r, row] of Object.entries(sheet.cellData ?? {})) {
      for (const [c, kept] of Object.entries(row ?? {})) {
        const cell = kept as ICellData | null
        if (!cell) continue

        const target = ws.getCell(Number(r) + 1, Number(c) + 1)
        const style = styleOf(cell)

        // A formula filled down is kept once and pointed at by the cells below it.
        const formula = cell.f ?? (cell.si && live ? live.getRange(Number(r), Number(c)).getFormula() : null)
        const body = cell.p?.body
        const runs = body?.textRuns ?? []

        if (formula) {
          const result = cell.t === 3 ? Boolean(cell.v) : (cell.v ?? undefined)
          target.value = { formula: formula.replace(/^=/, ""), result } as never
        } else if (body && runs.length > 1) {
          // Words formatted differently inside the one cell.
          const text = body.dataStream.replace(/\r\n$/, "").replace(/\r/g, "\n")
          const parts: { text: string; font?: ReturnType<typeof fontOf> }[] = []
          let at = 0

          for (const run of runs) {
            if (run.st > at) parts.push({ text: text.slice(at, run.st), font: fontOf(style) })
            parts.push({ text: text.slice(run.st, run.ed), font: fontOf({ ...style, ...run.ts } as IStyleData) })
            at = run.ed
          }

          if (at < text.length) parts.push({ text: text.slice(at), font: fontOf(style) })

          target.value = { richText: parts.filter((part) => part.text !== "") } as never
        } else {
          const words = cell.v ?? body?.dataStream?.replace(/\r\n$/, "").replace(/\r/g, "\n") ?? null
          const value = cell.t === 3 ? Boolean(words) : words

          if (value !== null && value !== "") target.value = value as never
        }

        if (!style) continue

        if (style.ff || style.fs || style.bl || style.it || style.ul?.s || style.st?.s || style.cl) {
          target.font = fontOf(style)
        }

        const fill = argb(style.bg)
        if (fill) target.fill = { type: "pattern", pattern: "solid", fgColor: fill }

        if (style.bd) {
          const side = (key: "t" | "r" | "b" | "l") => {
            const line = style.bd?.[key]
            const kind = line ? BORDER[line.s] : undefined
            return kind ? { style: kind, color: argb(line?.cl) ?? { argb: "FF000000" } } : undefined
          }

          target.border = { top: side("t"), right: side("r"), bottom: side("b"), left: side("l") }
        }

        if (style.ht || style.vt || style.tb === 3 || style.tr) {
          target.alignment = {
            horizontal: style.ht ? HORIZONTAL[style.ht] : undefined,
            vertical: style.vt ? VERTICAL[style.vt] : undefined,
            wrapText: style.tb === 3,
            textRotation: style.tr?.v ? "vertical" : style.tr?.a ? -style.tr.a : undefined,
          }
        }

        if (style.n?.pattern) target.numFmt = style.n.pattern
      }
    }

    for (const merge of sheet.mergeData ?? []) {
      try {
        ws.mergeCells(merge.startRow + 1, merge.startColumn + 1, merge.endRow + 1, merge.endColumn + 1)
      } catch {
        // Two merges that overlap: Excel would not have let it happen either.
      }
    }

    for (const row of Object.values(notes[id] ?? {})) {
      for (const note of Object.values(row)) {
        if (note.note) ws.getCell(note.row + 1, note.col + 1).note = note.note
      }
    }

    const filtered = filters[id]?.ref
    if (filtered) {
      ws.autoFilter = {
        from: { row: filtered.startRow + 1, column: filtered.startColumn + 1 },
        to: { row: filtered.endRow + 1, column: filtered.endColumn + 1 },
      }
    }

    addPictures(out, ws, pictures[id])
    addConditions(ws, conditions[id] ?? [])
    const custom = sheet.custom as { print?: PrintSetup; validation?: Limits[string] } | undefined
    addLimits(ws, [...(limits[id] ?? []), ...(custom?.validation ?? [])])
    applyPrintSetup(ws, custom?.print)
    breaks.push({ rows: custom?.print?.rowBreaks ?? [], columns: custom?.print?.colBreaks ?? [] })
  }

  const bytes = await finishFile(await out.xlsx.writeBuffer(), sheets.map((id) => snapshot.sheets[id].name ?? ""), breaks)
  const link = document.createElement("a")

  link.href = URL.createObjectURL(
    new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
  )
  link.download = fileName
  link.click()

  window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

/**
 * Put right what the file writer gets wrong or leaves out.
 *
 * A print area and a filter are recorded in the file against the sheet's name,
 * and a name with an apostrophe in it — 20 DEC'25-10 MAR'26 YARN ETA — has to
 * have the apostrophe doubled there. The writer does not double it, and Excel
 * refuses the whole workbook as damaged. The writer also has no way to say
 * where a page break goes. So the file is opened again, the names are mended,
 * the page breaks put in, and it is closed.
 */
async function finishFile(
  bytes: ArrayBuffer,
  names: string[],
  breaks: { rows: number[]; columns: number[] }[]
): Promise<ArrayBuffer> {
  const { default: JSZip } = await import("jszip")
  const file = await JSZip.loadAsync(bytes)
  const workbook = file.file("xl/workbook.xml")
  if (!workbook) return bytes

  for (const [index, sheetBreaks] of breaks.entries()) {
    if (sheetBreaks.rows.length === 0 && sheetBreaks.columns.length === 0) continue

    const path = `xl/worksheets/sheet${index + 1}.xml`
    const part = file.file(path)
    if (!part) continue

    const list = (tag: string, ids: number[], max: number) =>
      ids.length === 0
        ? ""
        : `<${tag} count="${ids.length}" manualBreakCount="${ids.length}">` +
          ids.map((id) => `<brk id="${id}" max="${max}" man="1"/>`).join("") +
          `</${tag}>`

    const xml = await part.async("string")
    const insert = list("rowBreaks", sheetBreaks.rows, 16383) + list("colBreaks", sheetBreaks.columns, 1048575)
    // After the page set-up, before any drawing or note: the order Excel insists on.
    const at = xml.search(/<(drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[\s/>]|<\/worksheet>/)

    if (at > 0) file.file(path, xml.slice(0, at) + insert + xml.slice(at))
  }

  if (!names.some((name) => name.includes("'"))) {
    return file.generateAsync({ type: "arraybuffer", compression: "DEFLATE" })
  }

  const quote = "&apos;"
  const mended = (await workbook.async("string")).replace(
    /(<definedName [^>]*>)([\s\S]*?)(<\/definedName>)/g,
    (_whole, open: string, body: string, close: string) => {
      const end = body.lastIndexOf(quote + "!")
      if (!body.startsWith(quote) || end <= 0) return open + body + close

      const name = body.slice(quote.length, end).split(quote).join(quote + quote)

      return open + quote + name + body.slice(end) + close
    }
  )

  file.file("xl/workbook.xml", mended)

  return file.generateAsync({ type: "arraybuffer", compression: "DEFLATE" })
}

function addPictures(out: Workbook, ws: Worksheet, kept: Pictures[string] | undefined): void {
  for (const pictureId of kept?.order ?? Object.keys(kept?.data ?? {})) {
    const picture = kept?.data?.[pictureId]
    const found = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(picture?.source ?? "")
    const from = picture?.sheetTransform?.from

    if (!picture || !found || !from) continue

    const kind = found[1].toLowerCase() === "jpg" ? "jpeg" : found[1].toLowerCase()
    if (kind !== "jpeg" && kind !== "png" && kind !== "gif") continue

    const image = out.addImage({ base64: picture.source as string, extension: kind })

    ws.addImage(image, {
      tl: {
        nativeCol: from.column,
        nativeColOff: Math.round(from.columnOffset * EMU),
        nativeRow: from.row,
        nativeRowOff: Math.round(from.rowOffset * EMU),
      } as never,
      ext: { width: picture.transform?.width ?? 200, height: picture.transform?.height ?? 150 },
    })
  }
}

function addConditions(ws: Worksheet, rules: Conditions[string]): void {
  // The screen keeps the rule that applies first last; Excel numbers them from one.
  ;[...rules].reverse().forEach((entry, index) => {
    const rule = entry.rule as { type?: string; subType?: string; operator?: string; value?: unknown; style?: IStyleData }
    if (rule.type !== "highlightCell" || entry.ranges.length === 0) return

    const fill = argb(rule.style?.bg)
    const style = {
      fill: fill ? ({ type: "pattern", pattern: "solid", bgColor: fill } as never) : undefined,
      font: rule.style?.cl || rule.style?.bl ? { color: argb(rule.style?.cl), bold: rule.style?.bl === 1 || undefined } : undefined,
    }

    const shared = { priority: index + 1, style, stopIfTrue: entry.stopIfTrue || undefined }
    const ref = entry.ranges.map(a1).join(" ")

    if (rule.subType === "number" && rule.operator) {
      const numbers = Array.isArray(rule.value) ? rule.value : [rule.value]
      ws.addConditionalFormatting({ ref, rules: [{ type: "cellIs", operator: rule.operator, formulae: numbers, ...shared } as never] })
    } else if (rule.subType === "formula" && typeof rule.value === "string") {
      ws.addConditionalFormatting({ ref, rules: [{ type: "expression", formulae: [rule.value.replace(/^=/, "")], ...shared } as never] })
    }
  })
}

function addLimits(ws: Worksheet, rules: Limits[string]): void {
  for (const rule of rules) {
    if (!["whole", "decimal", "textLength", "list", "date"].includes(rule.type)) continue

    const formulae =
      rule.type === "list"
        ? [`"${(rule.formula1 ?? "").replace(/"/g, '""')}"`]
        : [rule.formula1, rule.formula2].filter((f) => f !== null && f !== undefined && f !== "").map((f) => (Number.isFinite(Number(f)) ? Number(f) : f))

    // Each range once, as a range, as Excel keeps it.
    const rules = (ws as unknown as { dataValidations: { add: (address: string, rule: unknown) => void } }).dataValidations

    for (const range of rule.ranges) {
      rules.add(a1(range), {
        type: rule.type,
        operator: rule.type === "list" ? undefined : (rule.operator ?? "between"),
        allowBlank: rule.allowBlank !== false,
        showErrorMessage: true,
        formulae,
      })
    }
  }
}

function applyPrintSetup(ws: Worksheet, print: PrintSetup | undefined): void {
  if (!print) return

  ws.pageSetup = {
    ...ws.pageSetup,
    orientation: print.orientation ?? "portrait",
    paperSize: print.paperSize ?? 9,
    fitToPage: print.fitToPage ?? false,
    fitToWidth: print.fitToWidth ?? 1,
    fitToHeight: print.fitToHeight ?? 1,
    scale: print.scale ?? 100,
    horizontalCentered: print.horizontalCentered ?? false,
    verticalCentered: print.verticalCentered ?? false,
    printArea: print.printArea,
    printTitlesRow: print.printTitlesRow,
    printTitlesColumn: print.printTitlesColumn,
    margins: print.margins ?? ws.pageSetup.margins,
  }
}
