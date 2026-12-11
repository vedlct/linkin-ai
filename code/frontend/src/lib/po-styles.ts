import type { PoDocument } from "@/services/linkin-api"

/** The styles a reading holds: one order form each. */
export function stylesOf(reading: PoDocument): string[] {
  return [
    ...new Set(
      reading.lines
        .filter((line) => (line.quantity ?? 0) > 0)
        .map((line) => (line.style_no ?? "").trim())
        .filter(Boolean)
    ),
  ]
}
