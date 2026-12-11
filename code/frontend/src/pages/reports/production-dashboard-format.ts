/**
 * The production dashboard's palette and number shorthand, kept apart from its
 * components so the chart file exports components only.
 */

/** The palette, as variables every chart reads. One series hue; status colours for status only. */
export const vizTokens =
  "[--series-1:#2a78d6] dark:[--series-1:#3987e5] " +
  "[--viz-good:#0ca30c] [--viz-warning:#fab219] [--viz-critical:#d03b3b] " +
  "[--viz-grid:#e1e0d9] dark:[--viz-grid:#2c2c2a]"

const compactFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
})

/** 65,654,160 => "65.7M". For axes and chips; tables keep the full figure. */
export function compact(value: number) {
  return compactFormat.format(value)
}
