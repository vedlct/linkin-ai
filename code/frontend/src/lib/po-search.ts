/**
 * The PO numbers a row carries, wherever it keeps them.
 *
 * Every list in the system is searched by PO number, whether or not it shows
 * one in a column: a shipment keeps them on its lines, a stock lot on the
 * order it was bought for, a floor entry on its order. The field is called
 * po_number almost everywhere, so it is read by name — on the row, on any
 * object it holds, and on any list of objects it holds (a shipment's items).
 */
const PO_FIELD = /^(po_?numbers?|sample_po_number|poNumbers?)$/i

export function poNumbersOf(row: unknown, depth = 0): string[] {
  if (row === null || typeof row !== "object" || depth > 2) return []

  if (Array.isArray(row)) {
    return row.flatMap((item) => poNumbersOf(item, depth + 1))
  }

  const found: string[] = []

  for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
    if (PO_FIELD.test(key)) {
      if (typeof value === "string" && value !== "") found.push(value)
      if (Array.isArray(value)) found.push(...value.filter((v): v is string => typeof v === "string"))
    } else if (value !== null && typeof value === "object") {
      found.push(...poNumbersOf(value, depth + 1))
    }
  }

  return found
}
