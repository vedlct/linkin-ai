export const KILOGRAMS_PER_POUND = 0.45359237

type QuantityLine = { id: number; quantity_key: string }

export function lineQuantity(
  line: QuantityLine,
  quantities: Record<string, number>
): number | undefined {
  return quantities[`line:${line.id}`] ?? quantities[line.quantity_key]
}

export function breakdownPieceTotal(
  lines: QuantityLine[],
  quantities: Record<string, number>
) {
  const byGroup: Record<string, number> = {}
  for (const line of lines) {
    const pieces = lineQuantity(line, quantities)
    if (pieces !== undefined) {
      byGroup[line.quantity_key] = Math.max(
        byGroup[line.quantity_key] ?? 0,
        pieces
      )
    }
  }
  return sumBreakdownPieces(Object.keys(byGroup), byGroup)
}

export function designerSheetWeight(
  perPiece: number,
  kilogramsPerUnit: number | null
) {
  return kilogramsPerUnit === null
    ? perPiece
    : (perPiece * kilogramsPerUnit * 12) / KILOGRAMS_PER_POUND
}

export function consumptionFromDesignerWeight(
  weight: number,
  kilogramsPerUnit: number | null
) {
  return kilogramsPerUnit === null
    ? weight
    : (weight * KILOGRAMS_PER_POUND) / (kilogramsPerUnit * 12)
}

export function breakdownWeights(
  perPiece: number,
  kilogramsPerUnit: number | null,
  waste: number,
  pieces: number | undefined
) {
  if (
    kilogramsPerUnit === null ||
    !Number.isFinite(kilogramsPerUnit) ||
    kilogramsPerUnit <= 0
  )
    return null

  const poundsPerPiece = (perPiece * kilogramsPerUnit) / KILOGRAMS_PER_POUND
  const net = pieces === undefined ? null : poundsPerPiece * pieces

  return {
    dozen: poundsPerPiece * 12,
    net,
    gross: net === null ? null : net * (1 + waste / 100),
  }
}

export function sumBreakdownPieces(
  keys: string[],
  quantities: Record<string, number>
) {
  const entered = [...new Set(keys)].filter((key) =>
    Object.hasOwn(quantities, key)
  )
  if (!entered.length) return undefined

  const populated = entered.filter((key) => quantities[key] > 0)
  const legacy = populated.filter((key) => key.startsWith("legacy:"))

  if (legacy.length && legacy.length !== populated.length) return null

  const scopes = legacy.map((key) => key.split(":").slice(1))
  for (const [index, [colour, size]] of scopes.entries()) {
    const overlaps = scopes
      .slice(index + 1)
      .some(([otherColour, otherSize]) => {
        return (
          (!colour || !otherColour || colour === otherColour) &&
          (!size || !otherSize || size === otherSize)
        )
      })
    if (overlaps) return null
  }

  return populated.reduce((total, key) => total + quantities[key], 0)
}
