import type {
  SheetHandover,
  YarnInventoryReport,
} from "./consumption-handover-api"
import { localSheetDate } from "./yarn-sheet-format"

export const inventorySources = (handover: SheetHandover) =>
  handover.snapshot.lines.filter(
    (line) => line.category === "Yarn" && line.pieces > 0
  )

export function inventoryForHandover(
  handover: SheetHandover
): YarnInventoryReport {
  if (handover.inventory) return handover.inventory

  const received = new Map(
    handover.receipt?.rows.map((line) => [line.source_item_id, line.received])
  )
  return {
    version: 0,
    columns: [
      {
        date: handover.received_at?.slice(0, 10) || localSheetDate(),
        kind: "receipt",
      },
    ],
    rows: inventorySources(handover).map((line) => ({
      source_item_id: line.source_item_id,
      supplier: line.supplier,
      quantities: [received.get(line.source_item_id) ?? null],
    })),
  }
}

export function inventoryTotal(quantities: (number | null)[]) {
  return quantities.reduce<number>(
    (total, quantity) => total + (quantity ?? 0),
    0
  )
}
