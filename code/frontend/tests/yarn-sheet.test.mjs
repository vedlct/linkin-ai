import assert from "node:assert/strict"
import { test } from "node:test"

import {
  breakdownWeights,
  designerSheetWeight,
  consumptionFromDesignerWeight,
  sumBreakdownPieces,
} from "../src/pages/design/yarn-sheet-math.ts"

test("converts a per-piece weight to pounds and extends it by actual PO pieces", () => {
  const weights = breakdownWeights(2.48 / 12, 0.45359237, 10, 1071)
  assert.equal(weights.dozen.toFixed(2), "2.48")
  assert.equal(weights.net.toFixed(2), "221.34")
  assert.equal(weights.gross.toFixed(2), "243.47")
  assert.equal(breakdownWeights(2.48, null, 10, 1071), null)
})

test("counts each combo once and withholds the total for overlapping legacy scopes", () => {
  assert.equal(
    sumBreakdownPieces(["combo:red", "combo:red", "combo:blue"], {
      "combo:red": 1071,
      "combo:blue": 500,
    }),
    1571
  )
  assert.equal(
    sumBreakdownPieces(["legacy:2:8", "legacy:2:9"], {
      "legacy:2:8": 100,
      "legacy:2:9": 120,
    }),
    220
  )
  assert.equal(
    sumBreakdownPieces(["legacy:2:", "legacy::8"], {
      "legacy:2:": 100,
      "legacy::8": 120,
    }),
    null
  )
  assert.equal(
    sumBreakdownPieces(["legacy::", "combo:red"], {
      "legacy::": 50,
      "combo:red": 50,
    }),
    null
  )
})

test("leaves the quantity blank until merchandising enters a number", () => {
  assert.equal(sumBreakdownPieces(["combo:red"], {}), undefined)
  assert.equal(sumBreakdownPieces(["combo:red"], { "combo:red": 0 }), 0)
  const weights = breakdownWeights(2.48 / 12, 0.45359237, 10, undefined)
  assert.equal(weights.net, null)
  assert.equal(weights.gross, null)
})

test("the photographed weight entry is lbs per dozen and saves consumption per piece", () => {
  const savedKilogramsPerPiece = consumptionFromDesignerWeight(4.06, 1)
  assert.ok(Math.abs(savedKilogramsPerPiece - 0.15346541851666667) < 1e-12)
  assert.equal(
    designerSheetWeight(savedKilogramsPerPiece, 1).toFixed(2),
    "4.06"
  )
  assert.equal(designerSheetWeight(0.11 / 12, 0.45359237).toFixed(2), "0.11")
  assert.equal(designerSheetWeight(4.06, null), 4.06)
})
