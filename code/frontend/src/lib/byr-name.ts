/**
 * BYR NAME, the master schedule's "buyer - merchandiser" column, as the sheet
 * already writes it. Shared by My PO's reader and the order page.
 */

function clean(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  return text === "" ? null : text
}

/** Letters and figures only, upper-cased: "J&J (PRE-COLLECTION)" as "JJPRECOLLECTION". */
const squash = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "")

/**
 * BYR NAME as the master schedule already writes it for this buyer.
 *
 * The sheet has its own names — "J&J(ESS)- MUSHFIQ", "MGF(LANE BRYANT)- ARNOB",
 * "GMS- FAKRUL" — and a fourth spelling of the same buyer splits its orders in
 * every report. The names already in use are tried first, the merchandiser's
 * own before anyone else's; only a buyer the sheet has never named gets a new one.
 */
export function buyerLabel(candidates: (string | null | undefined)[], merchandiser: string, labels: string[]): string | null {
  const me = merchandiser.trim().toUpperCase()
  const wanted = new Set<string>()

  for (const candidate of candidates) {
    const text = clean(candidate)
    if (!text) continue
    for (const part of [text, ...text.split(/[/()]+/), text.split(/\s+/)[0]]) {
      const squashed = squash(part)
      if (squashed.length >= 2) wanted.add(squashed)
      // Initials, as the sheet shortens a two-word house: JACK & JONES as J&J.
      const initials = part.split(/[^A-Za-z]+/).filter((word) => word.length > 1).map((word) => word[0]).join("").toUpperCase()
      if (initials.length >= 2 && part.split(/\s+/).length > 1) wanted.add(initials)
    }
  }

  if (wanted.size === 0) return null

  let best: { label: string; score: number } | null = null

  for (const label of labels) {
    const cut = label.lastIndexOf("-")
    if (cut <= 0) continue
    const house = label.slice(0, cut).trim()
    const who = label.slice(cut + 1).trim().toUpperCase()
    const whole = squash(house)
    const base = squash(house.split("(")[0])
    const inside = squash(house.match(/\(([^)]*)\)/)?.[1] ?? "")

    let score = 0
    for (const word of wanted) {
      if (word === whole) score = Math.max(score, 5)
      else if (inside.length >= 3 && word === inside) score = Math.max(score, 4)
      else if (word === base) score = Math.max(score, 3)
      else if (word.length >= 4 && whole.length >= 4 && (whole.includes(word) || word.includes(whole))) score = Math.max(score, 2)
    }
    if (score === 0) continue
    if (who === me) score += 10

    if (!best || score > best.score) best = { label: score >= 10 ? label : `${house}- ${me}`, score }
  }

  return best?.label ?? null
}

