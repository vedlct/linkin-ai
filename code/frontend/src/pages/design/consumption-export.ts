import type { DesignRequest, DesignYarnBreakdown } from "@/services/linkin-api"
import type {
  SheetHandover,
  YarnInventoryReport,
} from "./consumption-handover-api"
import {
  breakdownPieceTotal,
  breakdownWeights,
  lineQuantity,
} from "./yarn-sheet-math.ts"

export type ConsumptionExport = {
  name: string
  title: string
  meta: string[]
  headers: string[]
  rows: string[][]
}
const number = (value: number | null | undefined) =>
  value == null ? "" : value.toFixed(2)
const plain = (value: unknown) => String(value ?? "").replace(/\p{Cc}/gu, " ")
export const safeSheetFilename = (value: string) =>
  value
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 100) || "consumption"

export function requestExport(request: DesignRequest): ConsumptionExport {
  return {
    name: safeSheetFilename(
      `consumption-request-${request.id}-rev${request.revision_no}`
    ),
    title: "CONSUMPTION SHEET REQUEST",
    meta: [
      `Buyer: ${request.buyer ?? ""} | Style: ${request.style_no ?? ""} ${request.style_name ?? ""}`,
      `PO: ${request.po_number ?? "Style request"} | Revision: ${request.revision_no}`,
      `Requested by: ${request.requested_by ?? ""} | Date: ${request.requested_at ?? ""}`,
    ].map(plain),
    headers: ["Request notes"],
    rows: [[request.remarks ?? ""]],
  }
}

export function sentBreakdownExport(
  handover: SheetHandover
): ConsumptionExport {
  const { snapshot } = handover
  return {
    name: safeSheetFilename(
      `yarn-breakdown-sent-${handover.po_number}-${handover.id}`
    ),
    title: "YARN BREAKDOWN SENT TO YARN",
    meta: [
      `PO: ${handover.po_number} | Buyer: ${snapshot.buyer ?? ""} | Style: ${snapshot.style ?? ""}`,
      `Order qty: ${snapshot.pieces} pcs | Revision: ${snapshot.revision} | Sent: ${handover.sent_at}`,
      `Yarn: ${snapshot.sheet_details?.yarn_type ?? ""}`,
    ].map(plain),
    headers: [
      "Combo",
      "Color name",
      "Composition",
      "Supplier",
      "QTY (PCS)",
      "WT / DZ (LBS)",
      "TTL WT (LBS)",
      "Wastage",
      "TTL QTY (LBS)",
    ],
    rows: snapshot.lines.map((line) => [
      line.combo ?? "",
      line.colour || line.name || "",
      line.composition ?? "",
      line.supplier ?? "",
      String(line.pieces),
      number(line.dozen_lbs),
      number(line.net_lbs),
      `${line.wastage_pct}%`,
      number(line.gross_lbs),
    ]),
  }
}

export function inventoryReportExports(
  handover: SheetHandover,
  report: YarnInventoryReport
): ConsumptionExport[] {
  const source = new Map(
    handover.snapshot.lines.map((line) => [line.source_item_id, line])
  )
  const chunks = Array.from(
    { length: Math.ceil(report.columns.length / 3) },
    (_, index) => report.columns.slice(index * 3, index * 3 + 3)
  )
  const quantity = (value: number, unit: string) =>
    `${Number(value.toFixed(5))} ${unit}`
  return chunks.map((columns, index) => ({
    name: safeSheetFilename(
      `yarn-inventory-${handover.po_number}-${handover.id}-${index + 1}`
    ),
    title: handover.shared_at
      ? "YARN INVENTORY REPORT"
      : "YARN INVENTORY REPORT - DRAFT",
    meta: [
      `PO: ${handover.po_number} | Buyer: ${handover.snapshot.buyer ?? ""} | Style: ${handover.snapshot.style ?? ""}`,
      `Order qty: ${handover.snapshot.pieces} pcs | Composition: ${handover.snapshot.sheet_details?.yarn_type ?? ""}`,
      `Shared: ${handover.shared_at ?? ""} | Movement columns ${index + 1} of ${chunks.length}`,
    ].map(plain),
    headers: [
      "Color",
      "Supplier",
      "Req/Qty",
      ...columns.map((column) =>
        [column.date, column.kind, column.reference].filter(Boolean).join(" ")
      ),
      "Total",
      "Balance",
      "Remarks",
    ],
    rows: report.rows.flatMap((entry) => {
      const line = source.get(entry.source_item_id)
      if (!line) return []
      const total = entry.quantities.reduce<number>(
        (sum, value) => sum + (value ?? 0),
        0
      )
      return [
        [
          line.colour || line.name,
          entry.supplier ?? "",
          quantity(line.required_qty, line.unit),
          ...entry.quantities
            .slice(index * 3, index * 3 + 3)
            .map((value) => (value == null ? "" : String(value))),
          quantity(total, line.unit),
          quantity(total - line.required_qty, line.unit),
          entry.remarks ?? "",
        ],
      ]
    }),
  }))
}

/** Export the saved quantities only. An unreturned or unsaved quantity stays blank. */
export function consumptionExport(
  request: DesignRequest,
  breakdown?: DesignYarnBreakdown
): ConsumptionExport {
  const quantities = breakdown?.quantities ?? {}
  const pieces = breakdownPieceTotal(request.lines, quantities)
  const metadata = request.sheet_details
  const detailRows = request.lines.map((line) => {
    const quantity = lineQuantity(line, quantities)
    const weight = breakdownWeights(
      line.consumption_per_unit,
      line.weight_to_kg,
      line.wastage_pct,
      quantity
    )
    const colour = [line.yarn_colour_name || line.colour, line.yarn_colour_code]
      .filter(Boolean)
      .join(" / ")
    const composition = [
      line.yarn_composition || line.material,
      line.yarn_count,
    ]
      .filter(Boolean)
      .join(" / ")
    return [
      line.combo_name || "All",
      colour,
      composition,
      breakdown?.suppliers[line.id] ?? "",
      quantity === undefined ? "" : String(quantity),
      number(weight?.dozen),
      number(weight?.net),
      `${line.wastage_pct}%`,
      number(weight?.gross),
    ]
  })
  const rows = detailRows.flatMap((row, index) => {
    const key = request.lines[index].quantity_key
    if (request.lines[index + 1]?.quantity_key === key) return [row]
    const group = request.lines.filter((line) => line.quantity_key === key)
    const weights = group.map((line) =>
      breakdownWeights(
        line.consumption_per_unit,
        line.weight_to_kg,
        line.wastage_pct,
        lineQuantity(line, quantities)
      )
    )
    const extended = group.some(
      (line) => lineQuantity(line, quantities) !== undefined
    )
    return [
      row,
      [
        `${request.lines[index].combo_name || "All"} SUBTOTAL`,
        "",
        "",
        "",
        "",
        number(weights.reduce((sum, weight) => sum + (weight?.dozen ?? 0), 0)),
        extended
          ? number(weights.reduce((sum, weight) => sum + (weight?.net ?? 0), 0))
          : "",
        "",
        extended
          ? number(
              weights.reduce((sum, weight) => sum + (weight?.gross ?? 0), 0)
            )
          : "",
      ],
    ]
  })
  if (breakdown) {
    const total = request.lines.reduce(
      (sum, line) =>
        sum +
        (breakdownWeights(
          line.consumption_per_unit,
          line.weight_to_kg,
          line.wastage_pct,
          lineQuantity(line, quantities)
        )?.gross ?? 0),
      0
    )
    rows.push([
      "TOTAL",
      "",
      "",
      "",
      pieces == null ? "" : String(pieces),
      "",
      "",
      "",
      number(total),
    ])
  }
  return {
    name: safeSheetFilename(
      `${request.id}-${request.style_no || "sheet"}-${breakdown?.po_number || "designer"}-rev${request.revision_no}`
    ),
    title: breakdown
      ? "MERCHANDISER YARN BREAKDOWN"
      : "DESIGNER YARN CONSUMPTION",
    meta: [
      `Buyer: ${request.buyer ?? ""} | Style: ${request.style_no ?? ""} | Revision: ${request.revision_no}`,
      `PO: ${breakdown?.po_number ?? ""} | Date: ${breakdown?.calculation_date ?? metadata?.sheet_date ?? ""} | Quantity (pcs): ${pieces ?? ""}`,
      `Merchandiser: ${request.requested_by ?? ""} | Designer: ${request.prepared_by ?? ""}`,
      `Gauge & ply: ${metadata?.gauge_ply ?? ""} | Size ratio: ${metadata?.size_ratio ?? ""}`,
      `Yarn: ${metadata?.yarn_type ?? ""}`,
      breakdown
        ? "Net lbs = pcs x wt/dozen / 12; gross lbs = net x (1 + wastage/100)."
        : "Recipe for one garment; weights displayed per dozen. Order quantities are intentionally blank.",
    ].map(plain),
    headers: [
      "Combo",
      "Colour / Code",
      "Composition / Count",
      "Supplier",
      "Qty pcs",
      "Wt/dz lbs",
      "Net lbs",
      "Waste",
      "Gross lbs",
    ],
    rows: rows.map((row) => row.map(plain)),
  }
}

export async function consumptionPdf(sheets: ConsumptionExport[]) {
  const { jsPDF } = await import("jspdf")
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
  const margin = 10
  let widths: number[] = []
  const row = (cells: string[], y: number, heading = false) => {
    doc.setFont("helvetica", heading ? "bold" : "normal").setFontSize(7)
    const wrapped = cells.map(
      (cell, i) =>
        doc.splitTextToSize(
          plain(cell).slice(0, 1000),
          widths[i] - 3
        ) as string[]
    )
    const height = Math.max(
      8,
      ...wrapped.map((lines) => lines.length * 3.2 + 3)
    )
    let x = margin
    cells.forEach((_, i) => {
      if (heading) {
        doc.setFillColor(232, 237, 244)
        doc.rect(x, y, widths[i], height, "F")
      }
      doc.setDrawColor(130).rect(x, y, widths[i], height)
      doc.text(wrapped[i], x + 1.5, y + 4)
      x += widths[i]
    })
    return height
  }
  sheets.forEach((sheet, index) => {
    widths =
      sheet.headers.length === 9
        ? [37, 35, 65, 30, 20, 23, 23, 18, 26]
        : sheet.headers.map(() => 277 / sheet.headers.length)
    if (index) doc.addPage()
    doc
      .setFont("helvetica", "bold")
      .setFontSize(12)
      .text(sheet.title, margin, 12)
    doc.setFont("helvetica", "normal").setFontSize(8)
    let y = 18
    for (const line of sheet.meta) {
      const wrapped = doc.splitTextToSize(line, 277) as string[]
      doc.text(wrapped, margin, y)
      y += wrapped.length * 3.5 + 1
    }
    y += 2
    y += row(sheet.headers, y, true)
    for (const cells of sheet.rows) {
      const estimate = Math.max(
        8,
        ...cells.map(
          (value, i) =>
            (doc.splitTextToSize(plain(value), widths[i] - 3) as string[])
              .length *
              3.2 +
            3
        )
      )
      if (y + estimate > 195) {
        doc.addPage()
        doc.setFontSize(9).text(`${sheet.title} — continued`, margin, 12)
        y = 17
        y += row(sheet.headers, y, true)
      }
      y += row(cells, y)
    }
  })
  return doc.output("arraybuffer")
}

export async function consumptionZip(sheets: ConsumptionExport[]) {
  const [{ default: JSZip }, { default: ExcelJS }] = await Promise.all([
    import("jszip"),
    import("exceljs"),
  ])
  const zip = new JSZip()
  for (const sheet of sheets) {
    zip.file(`${sheet.name}.pdf`, await consumptionPdf([sheet]))
    const book = new ExcelJS.Workbook()
    const page = book.addWorksheet("Consumption")
    page.addRow([sheet.title])
    for (const line of sheet.meta) page.addRow([line])
    page.addRow(sheet.headers)
    for (const cells of sheet.rows) page.addRow(cells)
    page.columns.forEach((column, index) => {
      column.width = index < 4 ? 28 : 15
    })
    page.pageSetup = {
      orientation: "landscape",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    }
    zip.file(`${sheet.name}.xlsx`, await book.xlsx.writeBuffer())
  }
  return zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" })
}

export function downloadConsumption(
  data: ArrayBuffer,
  filename: string,
  mime: string
) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }))
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
