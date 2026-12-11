export const KILOGRAMS_PER_POUND = 0.45359237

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
  const populated = [...new Set(keys)].filter((key) => quantities[key] > 0)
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
