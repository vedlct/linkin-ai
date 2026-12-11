import type { DailyReport, ExtraCode, MeasureKey } from "./flow-api"

/**
 * The Daily Production Report sheet (BWSL/PRD(LIN)/03/004), cell for cell.
 *
 * The factory's workbook is the model: the same columns A–Y with the same
 * widths, the same merged headings, the same fills (cyan headings and TODAY
 * columns, green GG and grand total, red balances, navy totals), the same
 * two gauge groups (8GG, then 12GG and finer) each closed by its TOTAL row
 * and the P.M / A.G.M / G.M signatures.
 *
 * Built once here and drawn twice — as the page and as the Excel download —
 * so the two cannot drift apart.
 */

export type StyleKey =
  | "title" | "code" | "addr" | "heading"
  | "mHead" | "cyanHead" | "cyanTiny" | "cyan10" | "cyan12b"
  | "yellow" | "cyanVal" | "limeVal" | "greenLabel" | "greenVal" | "plainVal" | "greenSmallHead" | "greyLabel"
  | "out" | "date" | "head" | "head10" | "head12"
  | "buyer" | "sl" | "styleName" | "gg" | "num" | "today" | "bal" | "remark"
  | "totalLabel" | "totalNum" | "totalBlank" | "grandLabel" | "grandNum" | "sign"
  | "blank" | "val14" | "cyanSmall" | "greenLabel14" | "greenVal14" | "outY" | "outVal" | "ditto" | "buyerSm" | "styleSm" | "ggSm"

export type Style = { size: number; bold?: boolean; color?: string; fill?: string; border?: boolean; wrap?: boolean; align?: "left" | "center" }

export const STYLES: Record<StyleKey, Style> = {
  title: { size: 36, bold: true },
  code: { size: 12, bold: true },
  addr: { size: 16 },
  heading: { size: 24, bold: true },
  mHead: { size: 14, bold: true, fill: "C5E0B4", border: true, wrap: true },
  cyanHead: { size: 14, fill: "00B0F0", border: true, wrap: true },
  cyanTiny: { size: 8, fill: "00B0F0", border: true, wrap: true },
  cyan10: { size: 10, fill: "00B0F0", border: true, wrap: true },
  cyan12b: { size: 12, bold: true, fill: "00B0F0", border: true },
  yellow: { size: 14, bold: true, fill: "FFFF00", border: true },
  cyanVal: { size: 14, bold: true, fill: "00B0F0", border: true },
  limeVal: { size: 14, bold: true, fill: "92D050", border: true },
  greenLabel: { size: 12, fill: "00B050", border: true, wrap: true },
  greenVal: { size: 12, bold: true, fill: "00B050", border: true },
  plainVal: { size: 12, bold: true, border: true },
  greenSmallHead: { size: 11, bold: true, fill: "00B050", border: true },
  greyLabel: { size: 14, bold: true, fill: "D6DCE4", border: true },
  out: { size: 10, border: true, wrap: true },
  date: { size: 18, bold: true, fill: "00B0F0", border: true },
  head: { size: 13, bold: true, fill: "00B0F0", border: true, wrap: true },
  head10: { size: 10, bold: true, fill: "00B0F0", border: true, wrap: true },
  head12: { size: 12, bold: true, fill: "00B0F0", border: true },
  buyer: { size: 16, bold: true, border: true, wrap: true },
  sl: { size: 14, bold: true, border: true },
  styleName: { size: 12, bold: true, border: true, wrap: true },
  gg: { size: 12, bold: true, fill: "00B050", border: true },
  num: { size: 12, bold: true, border: true },
  today: { size: 12, bold: true, fill: "00B0F0", border: true },
  bal: { size: 12, bold: true, color: "C00000", border: true },
  remark: { size: 11, bold: true, border: true, wrap: true },
  totalLabel: { size: 18, bold: true, fill: "00B0F0", border: true },
  totalNum: { size: 12, bold: true, color: "002060", fill: "00B0F0", border: true },
  totalBlank: { size: 12, bold: true, fill: "00B0F0", border: true },
  grandLabel: { size: 18, bold: true, fill: "00B050", border: true },
  grandNum: { size: 12, bold: true, fill: "00B050", border: true },
  sign: { size: 14, bold: true },
  blank: { size: 14 },
  val14: { size: 14, bold: true, border: true },
  cyanSmall: { size: 10, fill: "00B0F0", border: true, wrap: true },
  greenLabel14: { size: 14, fill: "00B050", border: true },
  greenVal14: { size: 14, bold: true, fill: "00B050", border: true },
  outY: { size: 11, border: true, wrap: true },
  outVal: { size: 12, border: true },
  ditto: { size: 22, bold: true, border: true },
  buyerSm: { size: 12, bold: true, border: true, wrap: true },
  styleSm: { size: 10, bold: true, border: true, wrap: true },
  ggSm: { size: 10, bold: true, fill: "00B050", border: true },
}

/** Column widths of the workbook, A to Y, in Excel character units. */
export const WIDTHS = [12.7, 3.6, 22.6, 4.6, 8.9, 8.1, 9.6, 8.7, 8.0, 9.6, 9.1, 8.3, 9.4, 9.1, 9.0, 8.9, 9.1, 8.0, 9.6, 11.1, 11.3, 3.0, 9.7, 9.1, 9.1]

export type Input = { kind: "extra"; code: ExtraCode } | { kind: "remark"; poId: number }

export type Cell = {
  col: number // 1 = A
  v: string | number | null
  f?: string // the workbook's formula, for the download
  s: StyleKey
  cols?: number // merged across
  rows?: number // merged down
  input?: Input
  link?: number // po_id
}

export type SheetRow = { height: number; cells: Cell[]; gap?: boolean }

export type Sheet = { rows: SheetRow[]; pageBreakAfter: number | null; freeze: { row: number; col: number } }

type Row = DailyReport["rows"][number]

const col = (letter: string) => letter.charCodeAt(0) - 64
const L = (n: number) => String.fromCharCode(64 + n)

const v = (r: Row, k: MeasureKey, f: "today" | "total" | "month") => r.measures[k][f]
const sum = (rows: Row[], pick: (r: Row) => number) => rows.reduce((t, r) => t + pick(r), 0)

/** The workbook writes the date as 28-10-2026. */
export const sheetDate = (iso: string) => iso.split("-").reverse().join("-")

export function buildSheet(report: DailyReport): Sheet {
  const rows: SheetRow[] = []
  const x = report.extras
  const today = (c: ExtraCode) => x[c]?.today ?? 0
  const month = (c: ExtraCode) => x[c]?.month ?? 0
  const blankIfZero = (n: number) => (n === 0 ? null : n)

  const groups: { label: "8GG" | "12GG"; rows: Row[] }[] = [
    { label: "8GG", rows: report.rows.filter((r) => r.group === "8GG") },
    { label: "12GG", rows: report.rows.filter((r) => r.group === "12GG") },
  ]

  // Where the two TOTAL rows and the grand total will land, for the
  // formulas in the heading (the sheet's T5 is =I19, its T8 is =L46 …).
  const FIRST = 13
  const t1 = FIRST + groups[0].rows.length
  const g2Start = t1 + 4 // TOTAL, two blank lines, the signatures
  const t2 = g2Start + groups[1].rows.length
  const grand = t2 + 1

  const linkToday = (g: number) => sum(groups[g].rows, (r) => v(r, "linking", "today"))
  const linkMonth = (g: number) => sum(groups[g].rows, (r) => v(r, "linking", "month"))
  const trimToday = sum(report.rows, (r) => v(r, "trimming", "today"))
  const mendToday = sum(report.rows, (r) => v(r, "mending", "today"))
  const trimMonth = sum(report.rows, (r) => v(r, "trimming", "month"))
  const mendMonth = sum(report.rows, (r) => v(r, "mending", "month"))
  const add4 = (p: "trim" | "mend", pick: (c: ExtraCode) => number) =>
    pick(`${p}_fatlock` as ExtraCode) + pick(`${p}_zipper` as ExtraCode) + pick(`${p}_hidding` as ExtraCode) + pick(`${p}_ov` as ExtraCode)

  const company = (report.company.name ?? "").toUpperCase()
  const code = report.company.code ? `${report.company.code}/PRD(LIN)/03/004` : "PRD(LIN)/03/004"

  // ---------------------------------------------------------------- 1 – 10
  rows.push({ height: 28, cells: [{ col: col("F"), v: company, s: "title", cols: 11 }, { col: col("S"), v: code, s: "code", cols: 3 }] })
  rows.push({ height: 16, cells: [{ col: col("C"), v: (report.company.address ?? "").toUpperCase(), s: "addr", cols: 18 }] })
  rows.push({ height: 22.5, cells: [{ col: col("C"), v: "DAILY PRODUCTION REPORT", s: "heading", cols: 14 }, { col: col("Q"), v: "MONTHLY TOTAL PRODUCTION.QTY", s: "mHead", cols: 5 }] })
  rows.push({
    height: 25.5,
    cells: [
      { col: col("G"), v: null, s: "blank", cols: 8 },
      { col: col("O"), v: "LINKING.SIDE JOINT.REPORT", s: "cyan10", cols: 2 },
      { col: col("Q"), v: "SECTION", s: "mHead", cols: 3 },
      { col: col("T"), v: "TODAY", s: "mHead" },
      { col: col("U"), v: "G.TOTAL", s: "mHead" },
    ],
  })
  rows.push({
    height: 26.25,
    cells: [
      { col: col("G"), v: "TRIMMING.MENDING ADITIONAL REPORT", s: "cyanHead", cols: 6 },
      { col: col("M"), v: "G.P.Q.SAMPLE", s: "cyanHead", cols: 2 },
      { col: col("O"), v: "TODAY", s: "cyan12b" },
      { col: col("P"), v: "TOTAL", s: "cyan12b" },
      { col: col("Q"), v: "LINKING ", s: "yellow", cols: 2 },
      { col: col("S"), v: "8GG", s: "yellow" },
      { col: col("T"), v: linkToday(0), f: `I${t1}`, s: "cyanVal" },
      { col: col("U"), v: linkMonth(0), s: "limeVal" },
      { col: col("X"), v: "OUT REC FOR TRIMMING", s: "out", rows: 4 },
      { col: col("Y"), v: "OUT REC FOR MENDING", s: "outY", rows: 4 },
    ],
  })
  rows.push({
    height: 33.75,
    cells: [
      { col: col("G"), v: "SECTION", s: "cyanHead", cols: 2 },
      { col: col("I"), v: "FATLOCK/N.K SHELY", s: "cyanTiny" },
      { col: col("J"), v: "ZIPPER.TAK", s: "cyanSmall" },
      { col: col("K"), v: "HIDDING", s: "cyanSmall" },
      { col: col("L"), v: "OV.TAK", s: "cyanSmall" },
      { col: col("M"), v: "TODAY", s: "cyan12b" },
      { col: col("N"), v: "TOTAL", s: "cyan12b" },
      { col: col("O"), v: today("side_joint"), s: "val14", input: { kind: "extra", code: "side_joint" } },
      { col: col("P"), v: month("side_joint"), s: "val14" },
      { col: col("Q"), v: "LINKING ", s: "yellow", cols: 2 },
      { col: col("S"), v: "12GG", s: "yellow" },
      { col: col("T"), v: linkToday(1), f: `I${t2}`, s: "cyanVal" },
      { col: col("U"), v: linkMonth(1), s: "limeVal" },
    ],
  })
  const extraRow = (label: string, p: "link" | "trim" | "mend"): Cell[] => [
    { col: col("G"), v: label, s: p === "link" ? "greenLabel" : "greenLabel14", cols: 2 },
    ...(["fatlock", "zipper", "hidding", "ov"] as const).map((k, i) => ({ col: col("I") + i, v: today(`${p}_${k}` as ExtraCode), s: "val14" as const, input: { kind: "extra" as const, code: `${p}_${k}` as ExtraCode } })),
    { col: col("M"), v: today(`${p}_gpq` as ExtraCode), s: p === "link" ? "greenVal" : "greenVal14", input: { kind: "extra", code: `${p}_gpq` as ExtraCode } },
    { col: col("N"), v: month(`${p}_gpq` as ExtraCode), s: "greenVal14" },
  ]
  rows.push({
    height: 21.75,
    cells: [
      ...extraRow("LINKING.8G-12G", "link"),
      { col: col("O"), v: "TRIM.G.TOTAL", s: "greenSmallHead", cols: 2 },
      { col: col("Q"), v: "GG.TOTAL>>>", s: "greenVal14", cols: 3 },
      { col: col("T"), v: linkToday(0) + linkToday(1), f: "SUM(T5:T6)", s: "greenVal14" },
      { col: col("U"), v: linkMonth(0) + linkMonth(1), f: "U6+U5", s: "greenVal14" },
    ],
  })
  rows.push({
    height: 21.75,
    cells: [
      ...extraRow("TRIMMING", "trim"),
      { col: col("O"), v: add4("trim", today), f: "L8+K8+J8+I8", s: "val14" },
      { col: col("P"), v: add4("trim", month), s: "val14" },
      { col: col("Q"), v: "TRIMMING ", s: "greyLabel", cols: 3 },
      { col: col("T"), v: trimToday, f: `L${grand}`, s: "cyanVal" },
      { col: col("U"), v: trimMonth, s: "limeVal" },
    ],
  })
  rows.push({
    height: 21,
    cells: [
      { col: col("A"), v: "PRODUCTION DATE :", s: "date", cols: 3 },
      { col: col("D"), v: sheetDate(report.date), s: "date", cols: 3 },
      ...extraRow("MENDING", "mend"),
      { col: col("O"), v: add4("mend", today), f: "L9+K9+J9+I9", s: "val14" },
      { col: col("P"), v: add4("mend", month), s: "val14" },
      { col: col("Q"), v: "MENDING ", s: "greyLabel", cols: 3 },
      { col: col("T"), v: mendToday, f: `O${grand}`, s: "cyanVal" },
      { col: col("U"), v: mendMonth, s: "limeVal" },
      { col: col("X"), v: blankIfZero(today("out_rec_trim")), s: "outVal", input: { kind: "extra", code: "out_rec_trim" } },
      { col: col("Y"), v: blankIfZero(today("out_rec_mend")), s: "outVal", input: { kind: "extra", code: "out_rec_mend" } },
    ],
  })
  rows.push({ height: 5.25, cells: [] })

  // ---------------------------------------------------------------- 11 – 12
  rows.push({
    height: 20.1,
    cells: [
      { col: 1, v: "BUYER", s: "head", rows: 2 },
      { col: 2, v: "SL ", s: "head", rows: 2 },
      { col: 3, v: "STYLE", s: "head", rows: 2 },
      { col: 4, v: "GG", s: "head", rows: 2 },
      { col: 5, v: "ORDER QTY", s: "head", rows: 2 },
      { col: col("F"), v: "KNITTING RECEIVED", s: "head", cols: 3 },
      { col: col("I"), v: "LINKING ", s: "head", cols: 3 },
      { col: col("L"), v: "TRIMMING", s: "head", cols: 3 },
      { col: col("O"), v: "MENDING", s: "head", cols: 3 },
      { col: col("R"), v: "WASH DELIVERY", s: "head", cols: 2 },
      { col: col("T"), v: "DELIVERY BAL. FROM KNITTING RCVD", s: "head10", rows: 2 },
      { col: col("U"), v: "REMARK'S", s: "head12", rows: 2 },
    ],
  })
  rows.push({
    height: 20.1,
    cells: ["TODAY", "TOTAL", "BAL.", "TODAY", "TOTAL", "BAL.", "TODAY", "TOTAL", "BAL.", "TODAY", "TOTAL", "BAL.", "TODAY", "TOTAL"].map((t, i) => ({ col: col("F") + i, v: t, s: "head" as const })),
  })

  // ---------------------------------------------------------------- the styles
  let sl = 0
  // The first group writes buyer and style larger than the second, as the sheet does.
  const dataRow = (r: Row, n: number, buyerSpan: number | null, gauge: string | null, big: boolean): SheetRow => {
    sl += 1
    const kt = v(r, "knit_rcvd", "total")
    const lt = v(r, "linking", "total")
    const tt = v(r, "trimming", "total")
    const mt = v(r, "mending", "total")
    const wt = v(r, "wash", "total")
    const cells: Cell[] = []
    if (buyerSpan !== null) cells.push({ col: 1, v: (r.buyer ?? "").toUpperCase(), s: big ? "buyer" : "buyerSm", rows: buyerSpan > 1 ? buyerSpan : undefined })
    cells.push(
      { col: 2, v: sl, s: "sl" },
      { col: 3, v: (r.style_name || r.style || r.po_number).toUpperCase(), s: big ? "styleName" : "styleSm", link: r.po_id },
      { col: 4, v: gauge ?? '"', s: gauge ? (big ? "gg" : "ggSm") : "ditto" },
      { col: 5, v: r.order_qty, s: "num" },
      { col: 6, v: blankIfZero(v(r, "knit_rcvd", "today")), s: "today" },
      { col: 7, v: kt, s: "num" },
      { col: 8, v: kt - r.order_qty, f: `G${n}-E${n}`, s: "bal" },
      { col: 9, v: blankIfZero(v(r, "linking", "today")), s: "today" },
      { col: 10, v: lt, s: "num" },
      { col: 11, v: lt - kt, f: `J${n}-G${n}`, s: "bal" },
      { col: 12, v: blankIfZero(v(r, "trimming", "today")), s: "today" },
      { col: 13, v: tt, s: "num" },
      { col: 14, v: tt - lt, f: `M${n}-J${n}`, s: "bal" },
      { col: 15, v: blankIfZero(v(r, "mending", "today")), s: "today" },
      { col: 16, v: mt, s: "num" },
      { col: 17, v: mt - tt, f: `P${n}-M${n}`, s: "bal" },
      { col: 18, v: blankIfZero(v(r, "wash", "today")), s: "today" },
      { col: 19, v: wt, s: "num" },
      { col: 20, v: wt - kt, f: `S${n}-G${n}`, s: "bal" },
      { col: 21, v: r.remark, s: "remark", input: { kind: "remark", poId: r.po_id } }
    )
    return { height: 0, cells }
  }

  /** Figures of a TOTAL row: E to T added up over the group. */
  const totals = (of: Row[]) => {
    const pick: ((r: Row) => number)[] = [
      (r) => r.order_qty,
      (r) => v(r, "knit_rcvd", "today"), (r) => v(r, "knit_rcvd", "total"), (r) => v(r, "knit_rcvd", "total") - r.order_qty,
      (r) => v(r, "linking", "today"), (r) => v(r, "linking", "total"), (r) => v(r, "linking", "total") - v(r, "knit_rcvd", "total"),
      (r) => v(r, "trimming", "today"), (r) => v(r, "trimming", "total"), (r) => v(r, "trimming", "total") - v(r, "linking", "total"),
      (r) => v(r, "mending", "today"), (r) => v(r, "mending", "total"), (r) => v(r, "mending", "total") - v(r, "trimming", "total"),
      (r) => v(r, "wash", "today"), (r) => v(r, "wash", "total"),
      (r) => v(r, "wash", "total") - v(r, "knit_rcvd", "total"),
    ]
    return pick.map((p) => sum(of, p))
  }

  const signatures = (): SheetRow => ({
    height: 15,
    cells: [
      { col: col("C"), v: "P.M", s: "sign" },
      { col: col("K"), v: "A.G.M", s: "sign", cols: 3 },
      { col: col("S"), v: "G.M", s: "sign", cols: 2 },
    ],
  })

  let pageBreakAfter: number | null = null
  groups.forEach((g, gi) => {
    const start = gi === 0 ? FIRST : g2Start
    const height = gi === 0 ? 42 : 30
    g.rows.forEach((r, i) => {
      let span: number | null = null
      if (i === 0 || g.rows[i - 1].buyer !== r.buyer) {
        span = 1
        while (i + span < g.rows.length && g.rows[i + span].buyer === r.buyer) span += 1
      }
      const gauge = i === 0 || g.rows[i - 1].gauge !== r.gauge ? (r.gauge ?? "") : null
      rows.push({ ...dataRow(r, start + i, span, gauge, gi === 0), height })
    })
    const end = start + g.rows.length - 1
    const t = totals(g.rows)
    rows.push({
      height: gi === 0 ? 48 : 30,
      cells: [
        { col: 1, v: "TOTAL >>>", s: "totalLabel", cols: 3 },
        { col: 4, v: null, s: "totalBlank" },
        ...t.map((n, i) => ({ col: 5 + i, v: n, f: g.rows.length ? `SUM(${L(5 + i)}${start}:${L(5 + i)}${end})` : undefined, s: "totalNum" as const })),
        { col: 21, v: null, s: "totalBlank" },
      ],
    })
    if (gi === 0) {
      rows.push({ height: 25.5, cells: [], gap: true })
      rows.push({ height: 25.5, cells: [], gap: true })
      rows.push(signatures())
      pageBreakAfter = rows.length
    }
  })

  const all = totals(report.rows)
  rows.push({
    height: 30,
    cells: [
      { col: 1, v: "8G.12G.G.G.TOTAL>>>", s: "grandLabel", cols: 3 },
      { col: 4, v: null, s: "grandNum" },
      ...all.map((n, i) => ({ col: 5 + i, v: n, f: `${L(5 + i)}${t2}+${L(5 + i)}${t1}`, s: "grandNum" as const })),
      { col: 21, v: null, s: "grandNum" },
    ],
  })
  rows.push({ height: 18.75, cells: [], gap: true })
  rows.push({ height: 18.75, cells: [], gap: true })
  rows.push(signatures())

  return { rows, pageBreakAfter, freeze: { row: 12, col: 1 } }
}
