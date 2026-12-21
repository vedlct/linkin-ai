import assert from "node:assert/strict"
import { test } from "node:test"
import { consumptionExport, consumptionPdf, consumptionZip, inventoryReportExports, requestExport, safeSheetFilename, sentBreakdownExport } from "../src/pages/design/consumption-export.ts"

const request = {
  id: 21, style_no: "test", revision_no: 1, buyer: "Bestseller", requested_by: "Merchandiser", prepared_by: "Designer",
  lines: [{id: 1, quantity_key: "combo:blue", combo_name: "Blue", yarn_colour_name: "Skyway", yarn_composition: "65% Polyester", yarn_count: "1/12 Nm", consumption_per_unit: 2.48 / 12, weight_to_kg: 0.45359237, wastage_pct: 10}],
}

test("PDFs cover the request, design recipe, the sent snapshot, and all inventory dates", async () => {
  const handover = {
    id: 12, po_number: "PO-123", sent_at: "2026-12-22", shared_at: "2026-12-23",
    snapshot: { buyer: "Buyer", style: "Cardigan", pieces: 1071, revision: 1, lines: [
      { source_item_id: 2, colour: "Birch", pieces: 1071, unit: "LBS", required_qty: 240, gross_lbs: 240, wastage_pct: 12 },
    ] },
  }
  const report = {
    columns: ["01", "02", "03", "04"].map((day) => ({ date: `2026-12-${day}`, kind: "receipt" })),
    rows: [{ source_item_id: 2, quantities: [100, 70, 30, 40] }],
  }
  const inventory = inventoryReportExports(handover, report)
  assert.equal(inventory.length, 2)
  assert.ok(inventory[1].headers.some((header) => header.includes("2026-12-04")))
  assert.ok(inventory[1].rows[0].includes("240 LBS"))
  const bytes = await consumptionPdf([
    requestExport({ ...request, remarks: "Confirm sample size" }),
    consumptionExport(request),
    sentBreakdownExport(handover),
    ...inventory,
  ])
  const pdf = new TextDecoder().decode(bytes)
  for (const title of ["CONSUMPTION SHEET REQUEST", "DESIGNER YARN CONSUMPTION", "YARN BREAKDOWN SENT TO YARN", "YARN INVENTORY REPORT"]) {
    assert.ok(pdf.includes(title), title)
  }
  assert.match(pdf, /\/Count 5/)
})
test("designer quantities remain blank; saved merchant quantities calculate the photographed values", () => {
  const designer = consumptionExport(request)
  assert.equal(designer.rows[0][4], "")
  assert.equal(designer.rows[0][5], "2.48")
  assert.equal(designer.rows[0][6], "")
  const merchant = consumptionExport(request, {po_number: "PO-TEST", quantities: {"combo:blue": 1071}, suppliers: {}})
  assert.equal(merchant.rows[0][6], "221.34")
  assert.equal(merchant.rows[0][8], "243.47")
  assert.equal(merchant.rows.at(-1)[4], "1071")
  assert.equal(safeSheetFilename("../../unsafe/name"), "_.._unsafe_name")
})

test("exports each colour's saved quantity and counts a combo once", () => {
  const sheet = {
    ...request,
    lines: [
      request.lines[0],
      { ...request.lines[0], id: 2, yarn_colour_name: "Birch" },
    ],
  }
  const result = consumptionExport(sheet, {
    po_number: "ROW-QTY",
    quantities: { "line:1": 1071, "line:2": 900 },
    suppliers: {},
  })
  assert.equal(result.rows[0][4], "1071")
  assert.equal(result.rows[1][4], "900")
  assert.equal(result.rows[1][6], "186.00")
  assert.equal(result.rows.at(-1)[4], "1071")
})

test("multiple sheets export into a real PDF and a ZIP containing PDF and Excel files", async () => {
  const { default: JSZip } = await import("jszip")
  const { default: ExcelJS } = await import("exceljs")
  const first = consumptionExport(request)
  const second = consumptionExport({...request, id: 22, style_no: "=HYPERLINK(test)"})
  const pdf = await consumptionPdf([first, second])
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-")
  assert.match(new TextDecoder().decode(pdf), /\/Count 2/)
  const bytes = await consumptionZip([first, second])
  const zip = await JSZip.loadAsync(bytes)
  assert.equal(Object.keys(zip.files).length, 4)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await zip.file(`${second.name}.xlsx`).async("uint8array"))
  assert.equal(typeof book.worksheets[0].getRow(2).getCell(1).value, "string")
  assert.ok((await zip.file(`${first.name}.pdf`).async("uint8array")).length > 1000)
})
