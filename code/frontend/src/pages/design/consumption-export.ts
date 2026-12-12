import type { DesignRequest, DesignYarnBreakdown } from "@/services/linkin-api"
import { breakdownWeights, sumBreakdownPieces } from "./yarn-sheet-math.ts"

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

/** Export the saved quantities only. An unreturned or unsaved quantity stays blank. */
export function consumptionExport(
  request: DesignRequest,
  breakdown?: DesignYarnBreakdown
): ConsumptionExport {
  const keys = [...new Set(request.lines.map((line) => line.quantity_key))]
  const quantities = breakdown?.quantities ?? {}
  const pieces = sumBreakdownPieces(keys, quantities)
  const metadata = request.sheet_details
  const detailRows = request.lines.map((line) => {
    const weight = breakdownWeights(
      line.consumption_per_unit,
      line.weight_to_kg,
      line.wastage_pct,
      quantities[line.quantity_key]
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
      Object.hasOwn(quantities, line.quantity_key)
        ? String(quantities[line.quantity_key])
        : "",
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
        quantities[key]
      )
    )
    const extended = Object.hasOwn(quantities, key)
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
          quantities[line.quantity_key]
        )?.gross ?? 0),
      0
    )
    rows.push([
      "TOTAL",
      "",
      "",
      "",
      pieces === null ? "" : String(pieces),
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
      `PO: ${breakdown?.po_number ?? ""} | Date: ${breakdown?.calculation_date ?? metadata?.sheet_date ?? ""} | Quantity (pcs): ${breakdown && pieces !== null ? pieces : ""}`,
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
  const widths = [37, 35, 65, 30, 20, 23, 23, 18, 26]
  const margin = 10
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
            (doc.splitTextToSize(value, widths[i] - 3) as string[]).length *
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
