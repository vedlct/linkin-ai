import { byGauge, gg, monthTitle, ratio, type Block, type Floor, type Goal, type GoalSection, type IeMonth, type MachineField, type MonthEfficiency } from "./ie-api"
import { at, C, SheetBuilder, todayIso, type Sheet, type St } from "./sheet-kit"

/**
 * The IE department's "All Summary" workbook, sheet for sheet — the same
 * document codes, columns, merges, fills and formulas — added up from what
 * the floor typed each day.
 */

const BUILDING = "B-02"
const EFFECTIVE = "EFFECTIVE DATE: 01-04-2025"

const B = (s: St): St => ({ border: true, ...s })

// ------------------------------------------------------------------ shared

function sum(values: number[]) {
  return values.reduce((t, v) => t + v, 0)
}

function avg(values: number[]) {
  return values.length ? sum(values) / values.length : 0
}

/** The day the report is read on: today inside the month, else its last day. */
function reportDate(month: string, days: number) {
  const t = todayIso()
  return t.startsWith(month) ? t : `${month}-${String(days).padStart(2, "0")}`
}

const dateOf = (month: string, day: number) => `${month}-${String(day).padStart(2, "0")}`

/** A floor's blocks for the month: the ones in use, and any switched off since that still have days. */
export function blocksOf(m: IeMonth, floorId: number): Block[] {
  const withDays = new Set(m.block_days.map((d) => d.block_id))
  return m.setup.blocks.filter((b) => b.floor_id === floorId && (b.is_active || withDays.has(b.block_id)))
}

/** The gauge most of the floor's blocks knit — the sheets total it first. */
function mainGauge(blocks: Block[]) {
  const count = new Map<string, number>()
  for (const b of blocks) count.set(gg(b.gauge), (count.get(gg(b.gauge)) ?? 0) + 1)
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ""
}

function splitBlocks(blocks: Block[]) {
  const main = mainGauge(blocks)
  return { main, mains: blocks.filter((b) => gg(b.gauge) === main), others: blocks.filter((b) => gg(b.gauge) !== main) }
}

const spaced = (gauge: string) => gauge.replace(/GG$/, " GG")

/** "Block - A" for the main gauge; "Block - A (9GG)" for the rest, as the sheet writes it. */
function blockLabel(b: Block, main: string) {
  const g = gg(b.gauge)
  return g === main || b.block_name.toUpperCase().includes(g) ? b.block_name : `${b.block_name} (${g})`
}

/** Who ran a block's shift this month: the last name typed, else the block's own. */
function supervisorOf(m: IeMonth, b: Block, shift: "A" | "B") {
  const typed = m.block_days.filter((d) => d.block_id === b.block_id && d.shift === shift && d.supervisor).at(-1)?.supervisor
  return typed ?? (shift === "A" ? b.supervisor_a : b.supervisor_b) ?? ""
}

function totalsOf(m: IeMonth, blockId: number, shift?: "A" | "B", date?: string) {
  const rows = m.block_days.filter((d) => d.block_id === blockId && (!shift || d.shift === shift) && (!date || d.date === date))
  return {
    any: rows.length > 0,
    t: sum(rows.map((d) => d.target)),
    a: sum(rows.map((d) => d.achieve)),
    avl: sum(rows.map((d) => d.avl_min)),
    earn: sum(rows.map((d) => d.earn_min)),
  }
}

/** The logo box, document code, title and the document-control line. */
function docHeader(
  b: SheetBuilder,
  o: { m: IeMonth; first: number; last: number; code: string; title: string; titleFill?: string; codeSize?: number; titleSize?: number; partSize?: number; parts?: [number, number][]; page?: string; revisionDate?: string; align?: "left" },
) {
  const span = o.last - o.first + 1
  b.set(1, 1, o.m.company.code ?? "", B({ size: 20, bold: true, color: "1F3864" }), { rows: 3, cols: o.first - 1 })
  b.set(1, o.first, `DOCUMENT CODE : ${o.code}`, B({ size: o.codeSize ?? 16, bold: true, align: o.align }), { cols: span }).h(1, 22)
  b.set(2, o.first, `TITLE : ${o.title}`, B({ size: o.titleSize ?? 18, bold: true, fill: o.titleFill, wrap: !o.align, align: o.align }), { cols: span }).h(2, 30)
  const texts = [EFFECTIVE, "REVISION STATUS: 00", `REVISION DATE: ${o.revisionDate ?? "00"}`, `BUILDING: ${BUILDING}`, `PAGE NO: ${o.page ?? "1 OF 1"}`]
  let parts = o.parts
  if (!parts) {
    parts = []
    let col = o.first
    for (let i = 0; i < 5; i++) {
      const w = Math.floor(span / 5) + (i < span % 5 ? 1 : 0)
      parts.push([col, w])
      col += w
    }
  }
  parts.forEach(([col, w], i) => b.set(3, col, texts[i], B({ size: o.partSize ?? 13, bold: true, wrap: !o.align, align: o.align }), { cols: w }))
  b.h(3, 22.5)
}

function signs(b: SheetBuilder, row: number, items: [string, number, number?][], size = 14) {
  for (const [text, col, cols] of items) b.set(row, col, text, { size, bold: true, align: "left" }, cols ? { cols } : {})
  b.h(row, 28.5)
}

// ------------------------------------------------------------------ Knitting Production Status

/** Date × gauge: target, achieve, variation — one floor, or several added together. */
export function statusSheet(m: IeMonth, floors: Floor[], label: string, name: string): Sheet {
  const { name: mon, year } = monthTitle(m.month)
  const blocks = floors.flatMap((f) => blocksOf(m, f.floor_id))
  const gauges = [...new Set(blocks.map((b) => gg(b.gauge)))].sort(byGauge)
  const gaugeOf = new Map(blocks.map((b) => [b.block_id, gg(b.gauge)]))
  const n = gauges.length
  const W = [2.3, 15.2, ...gauges.flatMap(() => [9.5, 9.5, 9.5]), 9.5, 9.5, 9.5, 11.5, 11.5]
  const last = W.length
  const T = 3 + 3 * n
  const b = new SheetBuilder(name, W)

  b.set(2, 2, `${m.company.name ?? ""}`, { size: 14, bold: true, align: "left" }, { cols: 3 })
  b.set(2, last - 4, "Industrial Engineering Dept.", { size: 14, bold: true, align: "right" }, { cols: 5 }).h(2, 18.75)
  b.set(3, 2, `Knitting Production Status (${mon}-${year})`, B({ size: 24, bold: true, fill: C.silverLight }), { cols: last - 1 }).h(3, 32.25)
  b.set(4, 2, label, B({ size: 14, bold: true, fill: C.grey }), { cols: last - 1 }).h(4, 17.25)
  b.set(5, 2, "Reporting Date:", { size: 12, bold: true, align: "right" }, { cols: last - 2 })
  b.set(5, last, reportDate(m.month, m.days), { size: 14, bold: true, fmt: "dmmmyy" }).h(5, 19)

  const head = B({ size: 12, bold: true })
  const fills = [C.silver, C.rose, C.lemon, C.rose]
  b.set(6, 2, "Date", { ...head, fill: C.stoneDark }, { rows: 2 })
  gauges.forEach((g, i) => {
    b.set(6, 3 + 3 * i, g, { ...head, fill: fills[i % fills.length] }, { cols: 3 })
    b.line(7, 3 + 3 * i, ["Target", "Achieve", "Variation"], head)
  })
  b.set(6, T, "Total", { ...head, fill: C.lime }, { cols: 3 })
  b.line(7, T, ["Target", "Achieve", "Variation"], { ...head, fill: C.peach })
  b.set(6, T + 3, "Achieve %", { ...head, fill: C.lime }, { rows: 2 })
  b.set(6, T + 4, "Remarks", head, { rows: 2 })
  b.h(6, 24).h(7, 18)

  const num = B({ size: 12, fmt: "0" })
  const first = 8
  const totals: number[] = []
  const add = (c: number, v: number) => (totals[c] = (totals[c] ?? 0) + v)
  for (let d = 1; d <= m.days; d++) {
    const r = first + d - 1
    const date = dateOf(m.month, d)
    const day = m.block_days.filter((x) => x.date === date && gaugeOf.has(x.block_id))
    b.set(r, 2, date, B({ size: 14, fmt: "dmmmyy" })).h(r, 19)
    let tt = 0
    let ta = 0
    gauges.forEach((g, i) => {
      const rows = day.filter((x) => gaugeOf.get(x.block_id) === g)
      const t = sum(rows.map((x) => x.target))
      const a = sum(rows.map((x) => x.achieve))
      tt += t
      ta += a
      const c = 3 + 3 * i
      add(c, t)
      add(c + 1, a)
      add(c + 2, a - t)
      b.set(r, c, rows.length ? t : null, { ...num, fill: C.lemon })
      b.set(r, c + 1, rows.length ? a : null, num)
      b.set(r, c + 2, a - t, { ...num, fill: C.rose }, { f: `${at(c + 1, r)}-${at(c, r)}` })
    })
    const ts = gauges.map((_, i) => at(3 + 3 * i, r)).join("+") || "0"
    const as = gauges.map((_, i) => at(4 + 3 * i, r)).join("+") || "0"
    add(T, tt)
    add(T + 1, ta)
    b.set(r, T, tt, { ...num, fill: C.lemon }, { f: ts })
    b.set(r, T + 1, ta, num, { f: as })
    b.set(r, T + 2, ta - tt, { ...num, fill: C.rose }, { f: `${at(T + 1, r)}-${at(T, r)}` })
    b.set(r, T + 3, ratio(ta, tt), B({ size: 12, fmt: "0%", fill: C.rose }), { f: `IFERROR(${at(T + 1, r)}/${at(T, r)},0)` })
    b.set(r, T + 4, null, B({ size: 12 }))
  }

  const tr = first + m.days
  const end = tr - 1
  b.set(tr, 2, "Total", B({ size: 12, bold: true, fill: C.stoneDark })).h(tr, 33)
  for (let c = 3; c <= T + 1; c++) {
    const v = totals[c] ?? 0
    const isVar = (c - 3) % 3 === 2 && c < T
    b.set(tr, c, v, B({ size: 12, bold: true, fmt: "0", fill: isVar ? C.rose : undefined }), { f: `SUM(${at(c, first)}:${at(c, end)})` })
  }
  b.set(tr, T + 2, totals[T + 1] - totals[T], B({ size: 12, bold: true, fmt: "0" }), { f: `${at(T + 1, tr)}-${at(T, tr)}` })
  b.set(tr, T + 3, ratio(totals[T + 1], totals[T]), B({ size: 12, bold: true, fmt: "0%" }), { f: `IFERROR(${at(T + 1, tr)}/${at(T, tr)},0)` })
  b.set(tr, T + 4, null, B({ size: 12 }))
  b.h(tr + 1, 6)
  signs(b, tr + 5, [["Prepared By", 2], ["Checked By", Math.max(4, Math.round(last * 0.35))], ["AGM", Math.max(6, Math.round(last * 0.7))], ["GM", last]], 12)
  b.freeze = { row: first, col: 3 }
  return b.build()
}

// ------------------------------------------------------------------ Block wise production & time analysis

/** BWSL/IE/03/018 — the month per block and shift, the block-wise and gauge-wise summaries. */
export function blockSheet(m: IeMonth, floor: Floor, name: string): Sheet {
  const { name: mon, year } = monthTitle(m.month)
  const blocks = blocksOf(m, floor.floor_id)
  const { main, mains, others } = splitBlocks(blocks)
  const otherGauges = [...new Set(others.map((x) => gg(x.gauge)))]
  const W = [19, 13, 13.5, 13, 11, 13.3, 13, 14.5, 4, 19.2, 13, 13, 13, 11, 13.5, 13, 14.7, 1.2]
  const b = new SheetBuilder(name, W)
  docHeader(b, {
    m,
    first: 3,
    last: 17,
    code: `${m.company.code ?? "BWSL"}/IE/03/018`,
    title: `KNITTING BLOCK WISE PRODUCTION & TIME ANALYSIS SUMMARY (${floor.floor_name.toUpperCase()})`,
    titleFill: C.gold,
    parts: [[3, 3], [6, 4], [10, 3], [13, 3], [16, 2]],
    revisionDate: "N/A",
  })
  b.set(4, 1, `Month of ${mon}, ${year}`, B({ size: 16, fill: C.silver }), { cols: 17 }).h(4, 21.75)

  const s14 = B({ size: 14 })
  const n0 = { ...s14, fmt: "0" as const }
  const p0 = { ...s14, fmt: "0%" as const }
  const first = 11
  const rowsOf: Record<number, number> = {}
  let sub1 = 0
  let sub2 = 0
  let grand = 0

  for (const [shift, bc] of [["A", 1], ["B", 10]] as const) {
    b.set(6, bc, `Shift-${shift}`, { ...s14, fill: C.cream })
    b.set(7, bc, "Incharge", s14)
    b.set(7, bc + 1, (shift === "A" ? floor.incharge_a : floor.incharge_b) ?? "", { ...s14, fill: C.goldLight }, { cols: 7 })
    b.set(8, bc, "Summary of the Month", { ...s14, fill: C.grey }, { cols: 8 })
    b.set(9, bc, "Block", s14, { rows: 2 })
    b.set(9, bc + 1, "Supervisor", s14, { rows: 2 })
    b.set(9, bc + 2, "Target", s14, { rows: 2 })
    b.set(9, bc + 3, "Achieve", s14, { rows: 2 })
    b.set(9, bc + 4, "Achieve %", s14, { rows: 2 })
    b.set(9, bc + 5, "Minutes", s14, { cols: 2 })
    b.set(10, bc + 5, "Avl. Mnt", s14)
    b.set(10, bc + 6, "Earn Mnt.", s14)
    b.set(9, bc + 7, "Efficiency", s14, { rows: 2 })

    let r = first
    const put = (x: Block) => {
      const t = totalsOf(m, x.block_id, shift)
      b.set(r, bc, blockLabel(x, main), s14)
      b.set(r, bc + 1, supervisorOf(m, x, shift), s14)
      b.set(r, bc + 2, t.t, n0)
      b.set(r, bc + 3, t.a, n0)
      b.set(r, bc + 4, ratio(t.a, t.t), p0, { f: `IFERROR(${at(bc + 3, r)}/${at(bc + 2, r)},0)` })
      b.set(r, bc + 5, t.avl, n0)
      b.set(r, bc + 6, t.earn, n0)
      b.set(r, bc + 7, ratio(t.earn, t.avl), p0, { f: `IFERROR(${at(bc + 6, r)}/${at(bc + 5, r)},0)` })
      if (shift === "A") rowsOf[x.block_id] = r
      r++
      return t
    }
    const subtotal = (label: string, from: number, list: ReturnType<typeof totalsOf>[], fill: string, height = 18.75) => {
      const st = { ...s14, fill }
      const v = { t: sum(list.map((x) => x.t)), a: sum(list.map((x) => x.a)), avl: sum(list.map((x) => x.avl)), earn: sum(list.map((x) => x.earn)) }
      b.set(r, bc, label, st, { cols: 2 })
      const f = (c: number) => `SUM(${at(c, from)}:${at(c, r - 1)})`
      b.set(r, bc + 2, v.t, { ...st, fmt: "0" }, { f: f(bc + 2) })
      b.set(r, bc + 3, v.a, { ...st, fmt: "0" }, { f: f(bc + 3) })
      b.set(r, bc + 4, ratio(v.a, v.t), { ...st, fmt: "0%" }, { f: `IFERROR(${at(bc + 3, r)}/${at(bc + 2, r)},0)` })
      b.set(r, bc + 5, v.avl, { ...st, fmt: "0" }, { f: f(bc + 5) })
      b.set(r, bc + 6, v.earn, { ...st, fmt: "0" }, { f: f(bc + 6) })
      b.set(r, bc + 7, ratio(v.earn, v.avl), { ...st, fmt: "0%" }, { f: `IFERROR(${at(bc + 6, r)}/${at(bc + 5, r)},0)` })
      b.h(r, height)
      r++
      return v
    }

    const mainRows = mains.map(put)
    const s1 = subtotal(spaced(main), first, mainRows, C.yellow)
    sub1 = r - 1
    let s2: typeof s1 | null = null
    if (others.length) {
      const from = r
      const otherRows = others.map(put)
      s2 = subtotal(otherGauges.join(", "), from, otherRows, C.yellow)
      sub2 = r - 1
    }
    // Grand total.
    const gt = { ...s14, fill: C.gold }
    const v = { t: s1.t + (s2?.t ?? 0), a: s1.a + (s2?.a ?? 0), avl: s1.avl + (s2?.avl ?? 0), earn: s1.earn + (s2?.earn ?? 0) }
    const plus = (c: number) => (s2 ? `${at(c, sub2)}+${at(c, sub1)}` : at(c, sub1))
    b.set(r, bc, "Grand Total", gt, { cols: 2 })
    b.set(r, bc + 2, v.t, { ...gt, fmt: "0" }, { f: plus(bc + 2) })
    b.set(r, bc + 3, v.a, { ...gt, fmt: "0" }, { f: plus(bc + 3) })
    b.set(r, bc + 4, ratio(v.a, v.t), { ...gt, fmt: "0%" }, { f: `IFERROR(${at(bc + 3, r)}/${at(bc + 2, r)},0)` })
    b.set(r, bc + 5, v.avl, { ...gt, fmt: "0" }, { f: plus(bc + 5) })
    b.set(r, bc + 6, v.earn, { ...gt, fmt: "0" }, { f: plus(bc + 6) })
    b.set(r, bc + 7, ratio(v.earn, v.avl), { ...gt, fmt: "0%" }, { f: `IFERROR(${at(bc + 6, r)}/${at(bc + 5, r)},0)` })
    b.h(r, 23.25)
    grand = r
  }
  for (let r = 6; r < grand; r++) b.h(r, 18.75)

  // ---- Block wise summary (A + B) and the gauge-wise short summary.
  const R0 = grand + 3
  b.set(R0, 1, "Block Wise Summary", { ...s14, fill: C.blush }, { cols: 8 })
  b.set(R0, 10, "Gauge Wise Short Summary (Production & Time Analysis)", { ...s14, fill: C.blush }, { cols: 8 })
  b.set(R0 + 1, 1, "Block", s14, { rows: 2, cols: 2 })
  b.set(R0 + 1, 3, "Target", s14, { rows: 2 })
  b.set(R0 + 1, 4, "Achieve", s14, { rows: 2 })
  b.set(R0 + 1, 5, "Achieve %", s14, { rows: 2 })
  b.set(R0 + 1, 6, "Minutes", s14, { cols: 2 })
  b.set(R0 + 2, 6, "Avl. Mnt", s14)
  b.set(R0 + 2, 7, "Earn Mnt.", s14)
  b.set(R0 + 1, 8, "Efficiency", s14, { rows: 2 })
  b.line(R0 + 1, 10, ["Gauge", "Target", "Achieve", "Variation", "Achieve %", "Avl. Mnt", "Earn Mnt.", "Efficiency"], s14)

  let r = R0 + 3
  const both = new Map<number, { row: number; t: number; a: number; avl: number; earn: number }>()
  const putBoth = (x: Block) => {
    const t = totalsOf(m, x.block_id)
    const src = rowsOf[x.block_id]
    b.set(r, 1, blockLabel(x, main), s14, { cols: 2 })
    b.set(r, 3, t.t, n0, { f: `${at(3, src)}+${at(12, src)}` })
    b.set(r, 4, t.a, n0, { f: `${at(4, src)}+${at(13, src)}` })
    b.set(r, 5, ratio(t.a, t.t), p0, { f: `IFERROR(${at(4, r)}/${at(3, r)},0)` })
    b.set(r, 6, t.avl, n0, { f: `${at(6, src)}+${at(15, src)}` })
    b.set(r, 7, t.earn, n0, { f: `${at(7, src)}+${at(16, src)}` })
    b.set(r, 8, ratio(t.earn, t.avl), p0, { f: `IFERROR(${at(7, r)}/${at(6, r)},0)` })
    b.h(r, 18.75)
    both.set(x.block_id, { row: r, ...t })
    r++
    return t
  }
  const totalRow = (label: string, from: number, list: { t: number; a: number; avl: number; earn: number }[], fill: string, f?: (c: number) => string) => {
    const st = { ...s14, fill }
    const v = { t: sum(list.map((x) => x.t)), a: sum(list.map((x) => x.a)), avl: sum(list.map((x) => x.avl)), earn: sum(list.map((x) => x.earn)) }
    const fx = f ?? ((c: number) => `SUM(${at(c, from)}:${at(c, r - 1)})`)
    b.set(r, 1, label, st, { cols: 2 })
    b.set(r, 3, v.t, { ...st, fmt: "0" }, { f: fx(3) })
    b.set(r, 4, v.a, { ...st, fmt: "0" }, { f: fx(4) })
    b.set(r, 5, ratio(v.a, v.t), { ...st, fmt: "0%" }, { f: `IFERROR(${at(4, r)}/${at(3, r)},0)` })
    b.set(r, 6, v.avl, { ...st, fmt: "0" }, { f: fx(6) })
    b.set(r, 7, v.earn, { ...st, fmt: "0" }, { f: fx(7) })
    b.set(r, 8, ratio(v.earn, v.avl), { ...st, fmt: "0%" }, { f: `IFERROR(${at(7, r)}/${at(6, r)},0)` })
    b.h(r, 18.75)
    r++
    return { row: r - 1, ...v }
  }
  const mainFrom = r
  const mt = totalRow(`${spaced(main)} Total`, mainFrom, mains.map(putBoth), C.yellow)
  let ot: typeof mt | null = null
  if (others.length) {
    const from = r
    ot = totalRow(`${otherGauges.join(", ")} Total`, from, others.map(putBoth), C.yellow)
  }
  const gt = totalRow("Grand Total ", 0, ot ? [mt, ot] : [mt], C.gold, (c) => (ot ? `${at(c, ot.row)}+${at(c, mt.row)}` : at(c, mt.row)))
  b.h(gt.row, 23.25)
  const leftEnd = r - 1

  // Gauge-wise: the main gauge's total, then each other gauge's blocks.
  let g = R0 + 2
  const gaugeRows: { t: number; a: number; avl: number; earn: number }[] = []
  const gaugeLine = (label: string, srcRows: number[], v: { t: number; a: number; avl: number; earn: number }) => {
    const ref = (c: number) => srcRows.map((x) => at(c, x)).join("+")
    b.set(g, 10, label, s14)
    b.set(g, 11, v.t, n0, { f: ref(3) })
    b.set(g, 12, v.a, n0, { f: ref(4) })
    b.set(g, 13, v.a - v.t, n0, { f: `${at(12, g)}-${at(11, g)}` })
    b.set(g, 14, ratio(v.a, v.t), p0, { f: `IFERROR(${at(12, g)}/${at(11, g)},0)` })
    b.set(g, 15, v.avl, n0, { f: ref(6) })
    b.set(g, 16, v.earn, n0, { f: ref(7) })
    b.set(g, 17, ratio(v.earn, v.avl), p0, { f: `IFERROR(${at(16, g)}/${at(15, g)},0)` })
    gaugeRows.push(v)
    g++
  }
  gaugeLine(main, [mt.row], mt)
  for (const og of otherGauges) {
    const list = others.filter((x) => gg(x.gauge) === og).map((x) => both.get(x.block_id)!)
    gaugeLine(og, list.map((x) => x.row), { t: sum(list.map((x) => x.t)), a: sum(list.map((x) => x.a)), avl: sum(list.map((x) => x.avl)), earn: sum(list.map((x) => x.earn)) })
  }
  const gFrom = R0 + 2
  const gv = { t: sum(gaugeRows.map((x) => x.t)), a: sum(gaugeRows.map((x) => x.a)), avl: sum(gaugeRows.map((x) => x.avl)), earn: sum(gaugeRows.map((x) => x.earn)) }
  const gsum = (c: number) => `SUM(${at(c, gFrom)}:${at(c, g - 1)})`
  b.set(g, 10, "Grand Total ", s14)
  b.set(g, 11, gv.t, n0, { f: gsum(11) })
  b.set(g, 12, gv.a, n0, { f: gsum(12) })
  b.set(g, 13, gv.a - gv.t, n0, { f: `${at(12, g)}-${at(11, g)}` })
  b.set(g, 14, ratio(gv.a, gv.t), p0, { f: `IFERROR(${at(12, g)}/${at(11, g)},0)` })
  b.set(g, 15, gv.avl, n0, { f: gsum(15) })
  b.set(g, 16, gv.earn, n0, { f: gsum(16) })
  b.set(g, 17, ratio(gv.earn, gv.avl), p0, { f: `IFERROR(${at(16, g)}/${at(15, g)},0)` })

  const P = g + 3
  b.set(P, 10, "Production Summary", s14, { rows: 2, cols: 8 })
  b.set(P + 2, 10, "Total Production Target", s14, { cols: 2 })
  b.set(P + 2, 12, gt.t, n0, { cols: 6, f: at(3, gt.row) })
  b.set(P + 3, 10, "Total Production Achieve", s14, { cols: 2 })
  b.set(P + 3, 12, gt.a, n0, { cols: 6, f: at(4, gt.row) })
  b.set(P + 4, 10, "Achieve %", { ...s14, fill: C.goldPale }, { cols: 2 })
  b.set(P + 4, 12, ratio(gt.a, gt.t), { ...p0, fill: C.goldPale }, { cols: 6, f: at(5, gt.row) })
  for (let x = R0; x <= P + 4; x++) b.h(x, x === gt.row ? 23.25 : 18.75)

  signs(b, Math.max(leftEnd, P + 4) + 5, [["Prepared By", 1], ["Checked By", 3, 2], ["PM", 8, 2], ["AGM", 12, 2], ["GM", 16, 2]])
  return b.build()
}

// ------------------------------------------------------------------ Knitting performance evaluation

/** BWSL/IE/03/019 — each supervisor's day: target, achieve, available and earned minutes. */
export function perfSheet(m: IeMonth, floor: Floor, name: string): Sheet {
  const { name: mon, short, year } = monthTitle(m.month)
  const blocks = blocksOf(m, floor.floor_id)
  const { mains, others } = splitBlocks(blocks)
  const order = [...mains, ...others]
  const D = m.days
  const S = 5 + 4 * D
  const W = [9.5, 7.7, 11.8, 13.2, ...Array.from({ length: D }).flatMap(() => [9.3, 8.6, 9, 9]), 11.1, 11.1, 11.1, 11.1, 11.1, 11.1, 11.1]
  const last = W.length
  const b = new SheetBuilder(name, W)
  docHeader(b, { m, first: 4, last, code: `${m.company.code ?? "BWSL"}/IE/03/019`, title: "KNITTING PERFORMANCE EVALUATION (PRODUCTION, MAN POWER & MACHINE) SUMMARY", titleFill: C.sage, partSize: 14, align: "left", parts: [[4, S - 4], [S, 2], [S + 2, 2], [S + 4, 2], [S + 6, 1]] })
  b.set(4, S, `Month of ${mon}-${year}`, { size: 12, bold: true }, { cols: 3 })
  b.set(4, S + 3, "Working Date: ", { size: 12, bold: true, align: "right" }, { cols: 2 })
  b.set(4, S + 5, `1-${short} To ${D}-${short}`, { size: 12, bold: true }, { cols: 2 }).h(4, 20)
  b.set(5, 1, null, B({ fill: C.goldMid }), { cols: 2 })
  b.set(5, 3, floor.floor_name, B({ size: 16, bold: true, fill: C.goldMid, align: "left" }), { cols: last - 2 }).h(5, 22.5)

  b.set(6, 1, null, B({ fill: C.goldPale }), { cols: 4 })
  for (let d = 1; d <= D; d++) {
    const date = dateOf(m.month, d)
    const friday = new Date(`${date}T00:00:00`).getDay() === 5
    b.set(6, 5 + 4 * (d - 1), date, B({ size: 11, bold: true, fmt: "dmmm", fill: friday ? C.yellow : undefined }), { cols: 4 })
  }
  b.set(6, S, "Month Total", B({ size: 11, bold: true, fill: C.goldPale }), { cols: 7 }).h(6, 20)

  const head = B({ size: 12, bold: true, wrap: true })
  b.line(7, 1, ["Section", "GG", "Section Responsible", "Designation"], head)
  for (let d = 0; d < D; d++) {
    const c = 5 + 4 * d
    b.set(7, c, "Target", head).set(7, c + 1, "Achieve", head).set(7, c + 2, "Avl. Mnt", { ...head, fill: C.yellow }).set(7, c + 3, "Earn Mnt.", { ...head, fill: C.yellow })
  }
  b.line(7, S, ["Target", "Achieve", "Avl. Mnt", "Earn Mnt.", "Variation", "Achieve %", "Efficiency"], head)
  b.h(7, 45)

  const cell = B({ size: 12 })
  const n0 = { ...cell, fmt: "0" as const }
  const first = 8
  let r = first
  const values = new Map<number, number[]>() // row → per column values (index = col)

  const summary = (row: number, v: number[], st: St) => {
    const pick = (k: number) => Array.from({ length: D }, (_, d) => 5 + 4 * d + k)
    const tot = [0, 1, 2, 3].map((k) => sum(pick(k).map((c) => v[c] ?? 0)))
    ;[0, 1, 2, 3].forEach((k) => b.set(row, S + k, tot[k], { ...st, fmt: "0" }, { f: pick(k).map((c) => at(c, row)).join("+") }))
    b.set(row, S + 4, tot[1] - tot[0], { ...st, fmt: "0" }, { f: `${at(S + 1, row)}-${at(S, row)}` })
    b.set(row, S + 5, ratio(tot[1], tot[0]), { ...st, fmt: "0%" }, { f: `IFERROR(${at(S + 1, row)}/${at(S, row)},0)` })
    b.set(row, S + 6, ratio(tot[3], tot[2]), { ...st, fmt: "0%" }, { f: `IFERROR(${at(S + 3, row)}/${at(S + 2, row)},0)` })
  }

  const subRows: number[] = []
  for (const shift of ["A", "B"] as const) {
    const from = r
    let runStart = r
    let runGauge = ""
    for (const x of order) {
      const g = gg(x.gauge)
      if (g !== runGauge) {
        runStart = r
        runGauge = g
      }
      const span = r - runStart + 1
      b.set(runStart, 2, Number(g.replace(/GG$/, "")) || g, B({ size: 12, bold: true }), span > 1 ? { rows: span } : {})
      b.set(r, 3, supervisorOf(m, x, shift), cell)
      b.set(r, 4, "Supervisor", cell)
      const v: number[] = []
      for (let d = 1; d <= D; d++) {
        const c = 5 + 4 * (d - 1)
        const t = totalsOf(m, x.block_id, shift, dateOf(m.month, d))
        const nums = [t.t, t.a, t.avl, t.earn]
        nums.forEach((n, k) => {
          v[c + k] = n
          b.set(r, c + k, t.any ? n : null, n0)
        })
      }
      values.set(r, v)
      summary(r, v, cell)
      b.h(r, 22.5)
      r++
    }
    // The shift's incharge line.
    const st = B({ size: 12, bold: true, fill: C.goldPale })
    b.set(r, 2, "All", st).set(r, 3, (shift === "A" ? floor.incharge_a : floor.incharge_b) ?? "", st).set(r, 4, "Incharge", st)
    const v: number[] = []
    for (let c = 5; c < S; c++) {
      v[c] = sum(Array.from({ length: r - from }, (_, i) => values.get(from + i)?.[c] ?? 0))
      b.set(r, c, v[c], { ...st, fmt: "0" }, { f: `SUM(${at(c, from)}:${at(c, r - 1)})` })
    }
    values.set(r, v)
    summary(r, v, st)
    b.h(r, 22.5)
    subRows.push(r)
    r++
  }
  b.set(first, 1, "Jacquard", B({ size: 12, bold: true, wrap: true }), { rows: r - first })

  const st = B({ size: 12, bold: true, fill: C.goldLight })
  b.set(r, 1, "G. Total", st, { cols: 4 })
  const gv: number[] = []
  for (let c = 5; c < S; c++) {
    gv[c] = sum(subRows.map((x) => values.get(x)?.[c] ?? 0))
    b.set(r, c, gv[c], { ...st, fmt: "0" }, { f: subRows.map((x) => at(c, x)).join("+") })
  }
  summary(r, gv, st)
  b.h(r, 22.5)

  signs(b, r + 5, [["Prepared By", 1, 3], ["Checked By", S, 2], ["PM", S + 2, 2], ["AGM", S + 4, 2], ["GM", S + 6]])
  b.freeze = { row: first, col: 5 }
  return b.build()
}

// ------------------------------------------------------------------ Machine utilization

const MC_HEAD: [MachineField, string, string][] = [
  ["body", "Body M/C", "Body M/c %"],
  ["size_set", "Size Set M/c", "Size Set M/c %"],
  ["inline_mc", "In\nLine", "In\nLine %"],
  ["lab_test", "Lab Test", "Lab Test %"],
  ["development", "Development M/c", "Develop. M/c %"],
  ["sms", "SMS M/c", "SMS M/c %"],
  ["component", "Component M/c", "Component M/c %"],
  ["alter_mc", "Alter Machine", "Alter Machine %"],
  ["off_mc", "OFF M/C", "M/c Unutilized %"],
  ["servicing", "Servicing", "Servicing %"],
]

/** BWSL/IE/03/021 — one floor, day by day. */
export function machineSheet(m: IeMonth, floor: Floor, name: string): Sheet {
  const { name: mon, year } = monthTitle(m.month)
  const W = [6.2, 15.9, 17.2, 15.2, 12.5, 12.8, 18, 17.8, 13, 13, 13, 13, 17.1, 11.2, 11.5, 11, 11, 11, 11, 15.2, 12, 16.8, 12.5]
  const b = new SheetBuilder(name, W)
  b.set(1, 1, `${m.company.name ?? ""} (${BUILDING})`, { size: 20, bold: true }, { cols: 23 }).h(1, 23.25)
  b.set(2, 1, m.company.address ?? "", { size: 20, bold: true }, { cols: 23 }).h(2, 15.75 + 8)
  b.set(3, 1, `Date wise Jacquard Machine Utilization KPI for the Month ${mon}-${year}`, { size: 20, bold: true }, { cols: 23 }).h(3, 28.5)
  b.set(4, 1, "Section:", B({ size: 16, bold: true, fill: C.aqua }), { cols: 2 })
  b.set(4, 3, "Jacquard", B({ size: 16, bold: true, fill: C.aqua }))
  b.set(4, 4, "Floor:", B({ size: 16, bold: true, fill: C.pink }))
  b.set(4, 5, floor.floor_name, B({ size: 16, bold: true, fill: C.pink }), { cols: 2 })
  b.set(4, 20, "Reporting Date:", B({ size: 16, bold: true, fill: C.stone }), { cols: 2 })
  b.set(4, 22, reportDate(m.month, m.days), B({ size: 16, bold: true, fill: C.stone, fmt: "dmmm" }), { cols: 2 }).h(4, 24.5)

  const head = B({ size: 14, bold: true, fill: C.goldPale, wrap: true })
  b.line(5, 1, ["S/L No.", "Date", ...MC_HEAD.map((x) => x[1]), "Total", ...MC_HEAD.map((x) => x[2])], head).h(5, 51)

  const days = m.machine_days.filter((d) => d.floor_id === floor.floor_id)
  const first = 6
  days.forEach((d, i) => {
    const r = first + i
    const total = sum(MC_HEAD.map(([k]) => d[k]))
    b.set(r, 1, i + 1, B({ size: 16, bold: true }))
    b.set(r, 2, d.date, B({ size: 16, bold: true, fmt: "dmmmyy" }))
    MC_HEAD.forEach(([k], j) => b.set(r, 3 + j, d[k], B({ size: 16, fmt: "mc0" })))
    b.set(r, 13, total, B({ size: 16, fmt: "mc0", fill: C.sage }), { f: `SUM(C${r}:L${r})` })
    MC_HEAD.forEach(([k], j) => b.set(r, 14 + j, ratio(d[k], total), B({ size: 16, fmt: "0%" }), { f: `IFERROR(${at(3 + j, r)}/M${r},0)` }))
    b.h(r, 24)
  })
  const ar = first + days.length
  const st = B({ size: 16, bold: true, fill: C.sky })
  b.set(ar, 1, days.length ? "Avg. Machine/Day" : "No machine entries this month", st, { cols: 2 })
  const means = MC_HEAD.map(([k]) => avg(days.map((d) => d[k])))
  const meanTotal = sum(means)
  if (days.length) {
    MC_HEAD.forEach((_, j) => b.set(ar, 3 + j, means[j], { ...st, fmt: "mc1" }, { f: `AVERAGE(${at(3 + j, first)}:${at(3 + j, ar - 1)})` }))
    b.set(ar, 13, meanTotal, { ...st, fmt: "mc1" }, { f: `AVERAGE(M${first}:M${ar - 1})` })
    MC_HEAD.forEach((_, j) => b.set(ar, 14 + j, ratio(means[j], meanTotal), { ...st, fmt: "0.00%" }, { f: `IFERROR(${at(3 + j, ar)}/M${ar},0)` }))
  } else {
    b.box(ar, 3, 1, 21, st)
  }
  b.h(ar, 21)
  signs(b, ar + 5, [["Prepared By", 1, 3], ["Checked By", 11, 3], ["PM", 21, 3]], 18)
  b.freeze = { row: first, col: 3 }
  return b.build()
}

/** BWSL/IE/03/021 summary — each floor's average day, and the floors together. */
export function machineSummarySheet(m: IeMonth, floors: Floor[], name: string): Sheet {
  const { name: mon, year } = monthTitle(m.month)
  const W = [18.2, 13.2, 15.3, 13.2, 12, 13, 12, 13.7, 13.2, 16.2, 13.2, 12, 12.4, 12, 12, 12, 12, 12, 12, 12, 12, 12.5]
  const b = new SheetBuilder(name, W)
  docHeader(b, { m, first: 2, last: 22, code: `${m.company.code ?? "BWSL"}/IE/03/021`, title: `KNITTING MACHINE UTILIZATION (%) SUMMARY, MONTH OF ${mon}-${year}`, codeSize: 14, titleSize: 16, partSize: 11 })
  b.set(4, 1, "Reporting Date:", B({ size: 16, bold: true, fill: C.stone, align: "right" }), { cols: 13 })
  b.set(4, 14, reportDate(m.month, m.days), B({ size: 16, bold: true, fill: C.stone, fmt: "dmmm" }), { cols: 9 }).h(4, 31.5)
  const head = B({ size: 14, bold: true, fill: C.goldPale, wrap: true })
  b.line(5, 1, ["Floor", "Average Body M/C Used", ...MC_HEAD.slice(1).map((x) => x[1]), "Total", ...MC_HEAD.map((x) => x[2])], head).h(5, 70)

  let r = 6
  const floorRows: number[] = []
  const allMeans: number[][] = []
  const pair = (label: string, means: number[], labelFill: string, valueFill: string | undefined, f?: (c: number) => string) => {
    const total = sum(means)
    const st = B({ size: 16, bold: true, fill: valueFill })
    b.set(r, 1, label, B({ size: 16, bold: true, fill: labelFill }), { rows: 2 })
    means.forEach((v, j) => b.set(r, 2 + j, v, { ...st, fmt: j === 0 ? "mc0" : "mc1" }, { rows: 2, ...(f ? { f: f(2 + j) } : {}) }))
    b.set(r, 12, total, { ...st, fmt: "mc0" }, { rows: 2, f: f ? f(12) : `SUM(B${r}:K${r})` })
    means.forEach((v, j) => b.set(r, 13 + j, ratio(v, total), { ...st, fmt: j === 0 ? "0.0%" : "0.00%" }, { f: `IFERROR(${at(2 + j, r)}/L${r},0)` }))
    const planned = means[1] + means[4] + means[5] + means[2] + means[3]
    b.set(r + 1, 13, null, st)
    b.set(r + 1, 14, ratio(planned, total), { ...st, fmt: "0.00%" }, { cols: 5, f: `IFERROR((C${r}+F${r}+G${r}+D${r}+E${r})/L${r},0)` })
    b.box(r + 1, 19, 1, 4, st)
    b.h(r, 45).h(r + 1, 30)
    r += 2
  }
  for (const fl of floors) {
    const days = m.machine_days.filter((d) => d.floor_id === fl.floor_id)
    const means = MC_HEAD.map(([k]) => avg(days.map((d) => d[k])))
    allMeans.push(means)
    floorRows.push(r)
    pair(fl.floor_name, means, C.yellow, undefined)
  }
  const tot = MC_HEAD.map((_, j) => sum(allMeans.map((x) => x[j])))
  const totalF = (c: number) => (floorRows.length ? floorRows.map((x) => at(c, x)).join("+") : "0")
  pair("Total", tot, C.grey, C.stone, totalF)
  signs(b, r + 5, [["Prepared by", 1], ["Checked By", 15, 2], ["AGM", 19, 2], ["GM", 22]], 18)
  return b.build()
}

// ------------------------------------------------------------------ Idle machines

/** Date-wise and gauge-wise idle machine status: the month's idle machine-days, their minutes and the pieces lost. */
export function idleSheet(m: IeMonth, floors: Floor[], name: string): Sheet {
  const { name: mon, year } = monthTitle(m.month)
  const set = new Set<string>()
  for (const fl of floors) for (const x of blocksOf(m, fl.floor_id)) set.add(gg(x.gauge))
  for (const d of m.machine_days) for (const k of Object.keys(d.idle_by_gauge ?? {})) set.add(gg(k))
  const gauges = [...set].sort(byGauge)
  const n = gauges.length
  const cT = 2 + n
  const cN = 3 + n
  const cL = 4 + n
  const cS = 6 + n
  const W = [18.5, ...gauges.map(() => 11.5), 11.5, 13.3, 17.2, 4, ...gauges.map(() => 10)]
  const b = new SheetBuilder(name, W, false)
  b.set(1, 1, `${m.company.name ?? ""} (${BUILDING})`, { size: 20, bold: true }, { cols: cL }).h(1, 24.75)
  b.set(2, 1, m.company.address ?? "", { size: 12, bold: true }, { cols: cL }).h(2, 15.5)
  b.set(3, 1, `Date Wise & Gauge Wise Idle Machine Status-${mon}-${year}`, { size: 16, bold: true }, { cols: cL }).h(3, 24.75)
  const head = B({ size: 14, bold: true, fill: C.grey, wrap: true })
  b.line(5, 1, ["Floor", ...gauges, "Total"], head)
  b.set(5, cN, "NPT (Min)", head)
  b.set(5, cL, "Lose Qty.", { ...head, fill: C.yellow })
  b.line(5, cS, gauges, head)
  b.h(5, 52)

  const first = 6
  const sums: number[][] = []
  floors.forEach((fl, i) => {
    const r = first + i
    const days = m.machine_days.filter((d) => d.floor_id === fl.floor_id)
    const per = gauges.map((g) => sum(days.map((d) => Object.entries(d.idle_by_gauge ?? {}).filter(([k]) => gg(k) === g).reduce((t, [, v]) => t + Number(v), 0))))
    sums.push(per)
    const total = sum(per)
    const npt = total * 23 * 60
    b.set(r, 1, fl.floor_name, B({ size: 14, bold: true }))
    per.forEach((v, j) => b.set(r, 2 + j, v, B({ size: 12, bold: true, fmt: "0" })))
    b.set(r, cT, total, B({ size: 14, bold: true, fmt: "0" }), { f: per.map((_, j) => at(2 + j, r)).join("+") || "0" })
    b.set(r, cN, npt, B({ size: 14, bold: true, fmt: "0" }), { f: `${at(cT, r)}*23*60` })
    if (fl.avg_smv) b.set(r, cL, -npt / fl.avg_smv, B({ size: 12, bold: true, fmt: "pcs" }), { f: `-${at(cN, r)}/${fl.avg_smv}` })
    else b.set(r, cL, "Set avg SMV", B({ size: 10, italic: true, color: "7F7F7F" }))
    b.h(r, 30)
  })
  const tr = first + floors.length
  const st = B({ size: 14, bold: true, fill: C.mint })
  b.set(tr, 1, "Total/Average", st)
  const colTotals = gauges.map((_, j) => sum(sums.map((x) => x[j])))
  const grand = sum(colTotals)
  const sub = (c: number) => `SUBTOTAL(9,${at(c, first)}:${at(c, tr - 1)})`
  colTotals.forEach((v, j) => b.set(tr, 2 + j, v, { ...st, fmt: "0" }, { f: sub(2 + j) }))
  b.set(tr, cT, grand, { ...st, fmt: "0" }, { f: sub(cT) })
  b.set(tr, cN, grand * 23 * 60, { ...st, fmt: "0" }, { f: sub(cN) })
  const lost = sum(floors.map((fl, i) => (fl.avg_smv ? (-sum(sums[i]) * 23 * 60) / fl.avg_smv : 0)))
  b.set(tr, cL, lost, { ...st, fmt: "pcs" }, { f: `SUM(${at(cL, first)}:${at(cL, tr - 1)})` })
  b.h(tr, 40.9)
  colTotals.forEach((v, j) => b.set(first, cS + j, ratio(v, grand), B({ size: 11, fmt: "0.00%" }), { f: `IFERROR(${at(2 + j, tr)}/${at(cT, tr)},0)` }))

  b.set(tr + 3, 1, "Note: Due to No Work & Technical Problem in Knitting Section above given Machine was Idle", B({ size: 14, bold: true, fill: C.yellow, wrap: true }), { cols: cL }).h(tr + 3, 34)
  signs(b, tr + 8, [["Prepared By", 1], ["Checked By", 2, 2], ["PM", Math.max(4, cT - 1), 2], ["AGM", cN], ["GM", cL]])
  return b.build()
}

// ------------------------------------------------------------------ Inspection KPI

/** BWSL/IE/03/022 — each inspector's month: target, achieve, difference, efficiency. */
export function inspectionSheet(m: IeMonth, floor: Floor, name: string): Sheet {
  const { name: mon, year } = monthTitle(m.month)
  const W = [18.8, 17.6, 13, 13, 16.8, 13]
  const b = new SheetBuilder(name, W, false)
  docHeader(b, { m, first: 2, last: 6, code: `${m.company.code ?? "BWSL"}/IE/03/022`, title: `KNITTING INSPECTION KPI REPORT, ${mon}-${year}`, titleFill: C.goldMid, partSize: 11, parts: [[2, 1], [3, 1], [4, 1], [5, 1], [6, 1]] })
  b.h(2, 45).h(3, 32)
  b.set(4, 1, floor.floor_name.toUpperCase(), B({ size: 14, bold: true, fill: C.peach }), { cols: 6 }).h(4, 23)
  b.line(5, 1, ["AUDITOR NAME", "ID NO.", "TARGET", "ACHIEVE", "DIFFERENCE", "EFFICIENCY"], B({ size: 12, bold: true, fill: C.stoneDark })).h(5, 20.25)
  const rows = m.inspection.filter((x) => x.floor_id === floor.floor_id)
  const first = 6
  const cell = B({ size: 11 })
  rows.forEach((x, i) => {
    const r = first + i
    b.set(r, 1, x.auditor_name, cell)
    b.set(r, 2, /^\d+$/.test(x.auditor_no) ? Number(x.auditor_no) : x.auditor_no, cell)
    b.set(r, 3, x.target, { ...cell, fmt: "0" })
    b.set(r, 4, x.achieve, { ...cell, fmt: "0" })
    b.set(r, 5, x.achieve - x.target, { ...cell, fmt: "0" }, { f: `D${r}-C${r}` })
    b.set(r, 6, ratio(x.achieve, x.target), { ...cell, fmt: "0%" }, { f: `IFERROR(D${r}/C${r},0)` })
    b.h(r, 17.25)
  })
  const tr = first + rows.length
  const st = B({ size: 12, bold: true, fill: C.goldLight })
  const t = sum(rows.map((x) => x.target))
  const a = sum(rows.map((x) => x.achieve))
  const span = (c: number) => (rows.length ? `SUM(${at(c, first)}:${at(c, tr - 1)})` : "0")
  b.set(tr, 1, "Total", st, { cols: 2 })
  b.set(tr, 3, t, { ...st, fmt: "0" }, { f: span(3) })
  b.set(tr, 4, a, { ...st, fmt: "0" }, { f: span(4) })
  b.set(tr, 5, a - t, { ...st, fmt: "0" }, { f: span(5) })
  b.set(tr, 6, ratio(a, t), { ...st, fmt: "0%" }, { f: `IFERROR(D${tr}/C${tr},0)` }).h(tr, 19.5)
  signs(b, tr + 5, [["Prepared By ", 1], ["Checked By", 2], ["Supervisor", 4], ["APM/PM", 6]], 11)
  return b.build()
}

// ------------------------------------------------------------------ Costing SMV vs production SMV

/** BWSL/IE/03/015 — the recent and running styles, by floor. */
export function smvSheet(m: IeMonth, name: string): Sheet {
  const { name: mon, year } = monthTitle(m.month)
  const W = [3, 5.7, 23.1, 34, 13.5, 10.7, 13.9, 11.3, 12.5, 10.7, 12.3, 20.8, 31.2]
  const b = new SheetBuilder(name, W)
  b.set(1, 2, m.company.code ?? "", B({ size: 20, bold: true, color: "1F3864" }), { rows: 3, cols: 2 })
  b.set(1, 4, `DOCUMENT CODE : ${m.company.code ?? "BWSL"}/IE/03/015`, B({ size: 14, bold: true }), { cols: 10 }).h(1, 22)
  b.set(2, 4, `TITLE : COSTING SMV VS PRODUCTION SMV ANALYSIS (RECENTLY + RUNNING STYLE) ${mon}-${year}`, B({ size: 16, bold: true }), { cols: 10 }).h(2, 30)
  const p = B({ size: 12, bold: true, wrap: true })
  b.set(3, 4, EFFECTIVE, p).set(3, 5, "REVISION STATUS: 00", p, { cols: 3 }).set(3, 8, "REVISION DATE: 00", p, { cols: 3 }).set(3, 11, `BUILDING: ${BUILDING}`, p, { cols: 2 }).set(3, 13, "PAGE NO: 1-2", p).h(3, 22.5)
  b.set(5, 2, "Update Date", { size: 12, bold: true, align: "left" }, { cols: 2 })
  b.set(5, 4, reportDate(m.month, m.days), { size: 12, bold: true, fmt: "dmmmyy", align: "left" }).h(5, 19.5)
  b.line(6, 2, ["S/L No.", "Buyer Name", "Style No.", "Quantity", "GG", "Production MC Brand", "Sample SMV", "Production SMV", "Deviation", "Improve %", "Save Times", "Remarks"], B({ size: 12, fill: C.stone, wrap: true })).h(6, 39.5)

  const floorIds = new Set(m.setup.floors.map((f) => f.floor_id))
  const groups = [
    ...m.setup.floors.map((f) => ({ label: f.floor_name, rows: m.smv.filter((x) => x.floor_id === f.floor_id) })),
    { label: "Floor not set", rows: m.smv.filter((x) => x.floor_id === null || !floorIds.has(x.floor_id)) },
  ].filter((g) => g.rows.length)

  let r = 7
  let sl = 1
  const cell = B({ size: 12 })
  const footers: { row: number; h: number; i: number; save: number }[] = []
  for (const g of groups) {
    const from = r
    for (const x of g.rows) {
      const has = x.sample_smv !== null && x.production_smv !== null
      const dev = has ? x.sample_smv! - x.production_smv! : null
      b.set(r, 2, sl++, cell)
      b.set(r, 3, x.buyer ?? "", cell)
      b.set(r, 4, x.style || x.po_number, B({ size: 12, wrap: true }))
      b.set(r, 5, x.order_qty, { ...cell, fmt: "pcs" })
      b.set(r, 6, gg(x.gauge), { ...cell, fill: C.peach })
      b.set(r, 7, x.mc_brand ?? "", cell)
      b.set(r, 8, x.sample_smv, { ...cell, fmt: "0" })
      b.set(r, 9, x.production_smv, { ...cell, fmt: "0" })
      if (has) {
        b.set(r, 10, dev, { ...cell, bold: true, fmt: "dev" }, { f: `H${r}-I${r}` })
        b.set(r, 11, ratio(x.sample_smv! - x.production_smv!, x.sample_smv!), { ...cell, fmt: "0%" }, { f: `IFERROR(1-(I${r}/H${r}),0)` })
        b.set(r, 12, dev! * x.order_qty, { ...cell, fmt: "min" }, { f: `J${r}*E${r}` })
      } else {
        b.box(r, 10, 1, 3, cell)
      }
      b.set(r, 13, x.remarks ?? "", B({ size: 9, bold: true, wrap: true, align: "left" }))
      b.h(r, 27.5)
      r++
    }
    const withSmv = g.rows.filter((x) => x.sample_smv !== null && x.production_smv !== null)
    const h = avg(withSmv.map((x) => x.sample_smv!))
    const i = avg(withSmv.map((x) => x.production_smv!))
    const save = sum(withSmv.map((x) => (x.sample_smv! - x.production_smv!) * x.order_qty))
    const st = B({ size: 12, bold: true, fill: C.goldPale })
    b.set(r, 2, `${g.label} Total/Average`, st, { cols: 6 })
    b.set(r, 8, h, { ...st, fmt: "0" }, { f: `IFERROR(SUBTOTAL(1,H${from}:H${r - 1}),0)` })
    b.set(r, 9, i, { ...st, fmt: "0" }, { f: `IFERROR(SUBTOTAL(1,I${from}:I${r - 1}),0)` })
    b.set(r, 10, h - i, { ...st, fmt: "dev" }, { f: `H${r}-I${r}` })
    b.set(r, 11, ratio(h - i, h), { ...st, fmt: "0%" }, { f: `IFERROR(1-(I${r}/H${r}),0)` })
    b.set(r, 12, save, { ...st, fmt: "min" }, { f: `SUBTOTAL(9,L${from}:L${r - 1})` })
    b.set(r, 13, null, st)
    b.h(r, 24)
    footers.push({ row: r, h, i, save })
    r += 2
  }
  if (footers.length > 1) {
    const st = B({ size: 12, bold: true, fill: C.goldLight })
    const h = avg(footers.map((x) => x.h))
    const i = avg(footers.map((x) => x.i))
    const save = sum(footers.map((x) => x.save))
    b.set(r, 2, "All Floors Total/Average", st, { cols: 6 })
    b.set(r, 8, h, { ...st, fmt: "0" }, { f: `(${footers.map((x) => `H${x.row}`).join("+")})/${footers.length}` })
    b.set(r, 9, i, { ...st, fmt: "0" }, { f: `(${footers.map((x) => `I${x.row}`).join("+")})/${footers.length}` })
    b.set(r, 10, h - i, { ...st, fmt: "dev" }, { f: `H${r}-I${r}` })
    b.set(r, 11, ratio(h - i, h), { ...st, fmt: "0%" }, { f: `IFERROR(1-(I${r}/H${r}),0)` })
    b.set(r, 12, save, { ...st, fmt: "min" }, { f: footers.map((x) => `L${x.row}`).join("+") })
    b.set(r, 13, null, st)
    b.h(r, 24)
    r += 2
  }
  if (!groups.length) {
    b.set(r, 2, "No style knitted or given SMV this month.", { size: 12, italic: true, align: "left" }, { cols: 8 })
    r += 2
  }
  signs(b, r + 2, [["Prepared By", 2, 2], ["Checked By", 4], ["PM", 7], ["AGM", 11, 2], ["GM", 13]], 12)
  return b.build()
}

// ------------------------------------------------------------------ Efficiency goal

const SECTION_NAME: Record<GoalSection, string> = { jacquard: "Jacquard", linking: "Linking", finishing: "Finishing" }

/** Each month's efficiency for a goal: typed by hand, else (knitting) earned ÷ available minutes. */
export function monthlyEfficiency(goal: Goal | undefined, section: GoalSection, floorId: number | null, efficiency: MonthEfficiency[]) {
  return Array.from({ length: 12 }, (_, i) => {
    const typed = goal?.monthly?.[String(i + 1)]
    if (typed !== undefined && typed !== null) return Number(typed) / 100
    if (section !== "jacquard") return null
    const rows = efficiency.filter((e) => e.month === i + 1 && (floorId === null || e.floor_id === floorId))
    const avl = sum(rows.map((e) => e.avl))
    return avl ? sum(rows.map((e) => e.earn)) / avl : null
  })
}

/** The three weakest months — below the goal when there is one. */
export function weakestMonths(values: (number | null)[], goalPct: number | null) {
  return values
    .map((v, i) => ({ month: i + 1, v }))
    .filter((x): x is { month: number; v: number } => x.v !== null && (goalPct === null || x.v * 100 < goalPct))
    .sort((a, b) => a.v - b.v)
    .slice(0, 3)
}

/** BWSL/QMS(GOAL)/03/002 — the year's efficiency by month, the weak months and what is done about them. */
export function goalSheet(o: { company: IeMonth["company"]; year: number; section: GoalSection; floor: Floor | null; goal: Goal | undefined; efficiency: MonthEfficiency[]; name: string }): Sheet {
  const W = [12.8, 4.5, 12.8, 9, 3.7, 9, 13.8, 11.5, 9, 9, 13.5, 17.7, 21.8]
  const b = new SheetBuilder(o.name, W, false)
  const sec = SECTION_NAME[o.section]
  const values = monthlyEfficiency(o.goal, o.section, o.floor?.floor_id ?? null, o.efficiency)
  const known = values.filter((v): v is number => v !== null)
  const mean = avg(known)
  const goalPct = o.goal?.goal_pct ?? null

  const s14 = B({ size: 14, bold: true })
  const s11 = B({ size: 11, bold: true })
  b.set(1, 1, o.company.code ?? "", B({ size: 20, bold: true, color: "1F3864" }), { rows: 3, cols: 2 })
  b.set(1, 3, `DOCUMENT CODE : ${o.company.code ?? "BWSL"}/QMS(GOAL)/03/002`, B({ size: 18, bold: true }), { cols: 11 }).h(1, 30)
  b.set(2, 3, `TITLE : INDUSTRIAL ENGINEERING (IE) GOAL FOR ${sec.toUpperCase()} EFFICIENCY % IMPROVEMENT`, B({ size: 13, bold: true, wrap: true }), { cols: 11 }).h(2, 30)
  b.set(3, 3, "Effective Date : 21-01-2025", B({ size: 12, bold: true }), { cols: 5 }).set(3, 8, "Revision Status :    00", B({ size: 12, bold: true }), { cols: 4 }).set(3, 12, "Page No :1 Of 1", B({ size: 12, bold: true }), { cols: 2 }).h(3, 30)
  b.set(4, 1, (o.floor?.floor_name ?? "All floors").toUpperCase(), s14, { cols: 11 }).set(4, 12, "Building", B({ size: 12, bold: true })).set(4, 13, BUILDING, B({ size: 12, bold: true })).h(4, 21.65)
  b.set(5, 1, `Monthly Data Analysis ${o.year}`, s14, { cols: 4 })
  b.set(5, 8, "Top Three Month Less than Expected Efficiency %", s11, { cols: 6 }).h(5, 31.15)
  b.set(6, 1, "Month ", s14, { cols: 2 }).set(6, 3, "Efficiency %", s14, { cols: 2 })
  b.set(6, 8, "SL No", s11).set(6, 9, "Month", s11, { cols: 2 }).set(6, 11, "Efficiency %", s11).set(6, 12, "Root Causes", s11, { cols: 2 }).h(6, 27)

  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  MONTHS.forEach((mn, i) => {
    const r = 7 + i
    b.set(r, 1, mn, s14, { cols: 2 }).set(r, 3, values[i], { ...s14, fmt: "0.00%" }, { cols: 2 }).h(r, 25.9)
  })
  weakestMonths(values, goalPct).forEach((x, i) => {
    const r = 7 + i * 2
    b.set(r, 8, i + 1, s11, { rows: 2 })
    b.set(r, 9, MONTHS[x.month - 1], s11, { rows: 2, cols: 2 })
    b.set(r, 11, x.v, { ...s11, fmt: "0.00%" }, { rows: 2 })
    b.set(r, 12, o.goal?.causes?.[String(x.month)] ?? "", { ...s11, wrap: true, align: "left" }, { rows: 2, cols: 2 })
  })
  b.box(7, 8, 6, 6, s11)
  b.set(19, 1, "Average", B({ size: 16, bold: true }), { cols: 2 }).set(19, 3, known.length ? mean : null, B({ size: 16, bold: true, fmt: "0.00%" }), { cols: 2 }).h(19, 27.65)

  const avgP = Math.round(mean * 10000) / 100
  if (goalPct !== null && known.length) {
    const inc = Math.round((goalPct - avgP) * 100) / 100
    b.set(20, 1, `Our Target is to increase the ${sec} Efficiency to ${inc}% in ${o.year}`, B({ size: 14, bold: true, align: "left" }), { cols: 13 }).h(20, 35.5)
    b.set(21, 1, `Our ${sec} Efficiency Goal is to keep ${avgP}+${inc} = ${goalPct}% in ${o.year}`, B({ size: 14, bold: true, align: "left" }), { cols: 13 }).h(21, 35.5)
  } else {
    b.set(20, 1, goalPct === null ? "Set the efficiency goal % on the IE Efficiency Goals screen." : "No month has an efficiency yet.", B({ size: 12, italic: true, align: "left" }), { cols: 13 }).h(20, 30)
    b.box(21, 1, 1, 13, s14)
  }
  b.set(22, 1, "Steps to achieve our goal:", { ...s14, align: "left" }, { cols: 7 })
  b.set(22, 8, "Responsible", s14, { cols: 2 }).set(22, 10, "Signature", s14, { cols: 2 }).set(22, 12, "Follow up Person", s14).set(22, 13, "Signature", s14).h(22, 36)
  const steps = o.goal?.steps?.length ? o.goal.steps : [{ step: "", responsible: "", follow_up: "" }]
  steps.forEach((s, i) => {
    const r = 23 + i
    b.set(r, 1, s.step, { ...s14, wrap: true, align: "left" }, { cols: 7 })
    b.set(r, 8, s.responsible ?? "", s14, { cols: 2 }).set(r, 10, null, s14, { cols: 2 }).set(r, 12, s.follow_up ?? "", s14).set(r, 13, null, s14).h(r, 30)
  })
  signs(b, 23 + steps.length + 4, [["Prepared by", 1, 3], ["Approved by", 11, 2]])
  return b.build()
}

