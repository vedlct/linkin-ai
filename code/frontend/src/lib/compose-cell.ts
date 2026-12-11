import type { ComposePart } from "@/services/linkin-api"

/**
 * Writing a master schedule cell from its parts, and reading it back.
 *
 * The GM writes these cells by hand — "IN-HOUSE (4TH MAY)", "BUTTON ETA 30TH
 * OCT", "OCS+GRS" — and the sheet, the Excel file and the two-way sync all keep
 * that text. The form builds the same text from a status, dates and a comment,
 * so a cell filled from the form reads as if the GM had typed it.
 *
 * Reading back is best effort: a cell that the parts can write exactly is
 * opened as those parts; any other cell is left as written, untouched.
 */

/** What each part holds: the picked option(s), a yyyy-mm-dd date, a tick, a comment. */
export type ComposeValue = string | string[] | boolean

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]

function ordinal(day: number) {
  if (day % 100 >= 11 && day % 100 <= 13) return `${day}TH`
  return `${day}${["TH", "ST", "ND", "RD"][day % 10] ?? "TH"}`
}

/** 2026-05-04 → 4TH MAY, the way the sheet writes a day. */
export function sheetDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return ""
  return `${ordinal(Number(match[3]))} ${MONTHS[Number(match[2]) - 1]}`
}

/** 4TH MAY → a date in this year; the sheet does not write the year. */
function isoDate(day: string, month: string) {
  const index = MONTHS.indexOf(month.slice(0, 3).toUpperCase())
  if (index < 0) return null
  const d = Number(day)
  if (d < 1 || d > 31) return null
  return `${new Date().getFullYear()}-${String(index + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

function pieceOf(part: ComposePart, value: ComposeValue | undefined): string {
  switch (part.type) {
    case "choice": {
      const picked = Array.isArray(value) ? value : value ? [String(value)] : []
      return picked.join(part.joiner ?? "+")
    }
    case "date":
      return typeof value === "string" && value ? part.write.replace("{d}", sheetDate(value)) : ""
    case "flag":
      return value === true ? part.write : ""
    case "note":
      return typeof value === "string" && value.trim() ? part.write.replace("{v}", value.trim()) : ""
  }
}

/** The cell the parts write. A piece starting with , or ; hangs on the one before it. */
export function composeCell(parts: ComposePart[], values: ComposeValue[]) {
  let text = ""

  parts.forEach((part, index) => {
    const piece = pieceOf(part, values[index])
    if (!piece) return
    text = text === "" ? piece.replace(/^[,;]\s*/, "") : /^[,;]/.test(piece) ? text + piece : `${text} ${piece}`
  })

  return text
}

export function emptyValues(parts: ComposePart[]): ComposeValue[] {
  return parts.map((part) => (part.type === "choice" ? (part.multi ? [] : "") : part.type === "flag" ? false : ""))
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const DAY = "(\\d{1,2})(?:ST|ND|RD|TH)?\\s+([A-Z]{3,9})"

/**
 * The parts a cell was written from, or null when the parts cannot write it.
 *
 * Read left to right, each part taking what it can and skipping when it
 * cannot; then the result is written again and must give back the same cell.
 */
export function parseCell(parts: ComposePart[], cell: string): ComposeValue[] | null {
  const text = cell.replace(/\s+/g, " ").trim()
  if (text === "") return emptyValues(parts)

  const upper = text.toUpperCase()
  const values = emptyValues(parts)
  let at = 0

  const skipSpace = () => {
    while (upper[at] === " ") at++
  }

  parts.forEach((part, index) => {
    skipSpace()

    if (part.type === "choice") {
      // The longest option first, so PARTIALLY IN-HOUSE wins over IN-HOUSE.
      const options = [...part.options].sort((a, b) => b.length - a.length)
      const takeOne = () => {
        for (const option of options) {
          const end = at + option.length
          if (upper.startsWith(option.toUpperCase(), at) && (end === upper.length || /[\s+,;/(]/.test(upper[end]))) {
            at = end
            return option
          }
        }
        return null
      }

      const first = takeOne()
      if (first === null) return

      if (!part.multi) {
        values[index] = first
        return
      }

      const picked = [first]
      const joiner = (part.joiner ?? "+").trim()

      for (;;) {
        const back = at
        skipSpace()
        if (!upper.startsWith(joiner, at)) {
          at = back
          break
        }
        at += joiner.length
        skipSpace()
        const next = takeOne()
        if (next === null) {
          at = back
          break
        }
        picked.push(next)
      }

      values[index] = picked
      return
    }

    if (part.type === "note") {
      const [before] = part.write.split("{v}")
      const lead = before.trim()
      // A comment at the very start has no comma before it.
      if (lead && upper.startsWith(lead, at)) at += lead.length
      else if (lead && at > 0) return
      skipSpace()
      values[index] = text.slice(at)
      at = text.length
      return
    }

    const pattern = escape(part.write.trim())
      .replace(/\s+/g, "\\s*")
      .replace("\\{d\\}", DAY)
    const found = new RegExp("^" + pattern.replace(/^([,;])/, "$1?\\s*")).exec(upper.slice(at))
    if (!found) return

    if (part.type === "date") {
      const iso = isoDate(found[1], found[2])
      if (iso === null) return
      values[index] = iso
    } else {
      values[index] = true
    }

    at += found[0].length
  })

  skipSpace()
  if (at < upper.length) return null

  return composeCell(parts, values).toUpperCase() === upper ? values : null
}
