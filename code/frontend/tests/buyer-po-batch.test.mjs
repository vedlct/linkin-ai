import assert from "node:assert/strict"
import { test } from "node:test"
import { groupBuyerPoReadings } from "../src/lib/buyer-po-batch.ts"

const source = (file_id, changes = {}) => ({
  file_id, buyer_id: 1, style_no: "CARDI-01", po_number: `BUYER-${file_id}`,
  shipment_date: "2027-02-15", ccd: "2027-02-10", order_qty: 100,
  fields: [], lines: [], warnings: [], ...changes,
})

test("merges POs with the same style, shipment date and CCD, regardless of inspection or composition", () => {
  const readings = [
    source(1, { fields: [{ field_key: "inspection_date", value: "2027-02-07" }] }),
    source(2, { style_no: "cardi-01", order_qty: 150, fields: [{ field_key: "composition", value: "Cotton" }] }),
  ]
  const [merged, ...others] = groupBuyerPoReadings(readings)
  assert.equal(others.length, 0)
  assert.deepEqual(merged.poNumbers, ["BUYER-1", "BUYER-2"])
  assert.equal(merged.quantity, 250)
  assert.equal(merged.shipmentDate, "2027-02-15")
  assert.equal(merged.ccdDate, "2027-02-10")
})

test("does not merge mismatched dates, different buyers, or a missing date", () => {
  const readings = [source(1), source(2, { shipment_date: "2027-02-16" }),
    source(3, { ccd: "2027-02-11" }), source(4, { buyer_id: 2 }),
    source(5, { ccd: null })]
  assert.equal(groupBuyerPoReadings(readings).length, 5)
})
