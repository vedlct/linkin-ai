import type {
  DesignConsumptionLine,
  ReferenceOption,
} from "@/services/linkin-api"

export const sheetNumber = (value: number, maximumFractionDigits = 6) =>
  value.toLocaleString("en-US", { maximumFractionDigits })

export function localSheetDate() {
  const date = new Date()
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")
}

export function legacyScope(
  line: Pick<DesignConsumptionLine, "colour" | "size" | "colour_id" | "size_id">
) {
  return [
    line.colour ??
      (line.colour_id ? `Colour #${line.colour_id}` : "Any colour"),
    line.size ?? (line.size_id ? `Size #${line.size_id}` : "Any size"),
  ].join(" / ")
}

export function referenceWeightFactor(unit: ReferenceOption | undefined) {
  const factor = Number(unit?.factor_to_base)
  return unit?.family === "weight" && Number.isFinite(factor) && factor > 0
    ? factor
    : null
}
