import assert from "node:assert/strict"
import { test } from "node:test"
import { consumptionExport, consumptionPdf, consumptionZip, safeSheetFilename } from "../src/pages/design/consumption-export.ts"

const request = {
  id: 21, style_no: "test", revision_no: 1, buyer: "Bestseller", requested_by: "Merchandiser", prepared_by: "Designer",
  lines: [{id: 1, quantity_key: "combo:blue", combo_name: "Blue", yarn_colour_name: "Skyway", yarn_composition: "65% Polyester", yarn_count: "1/12 Nm", consumption_per_unit: 2.48 / 12, weight_to_kg: 0.45359237, wastage_pct: 10}],
}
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
