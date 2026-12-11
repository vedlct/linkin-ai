import type { IWorkbookData } from "@univerjs/presets"

import { api } from "@/lib/api"

/**
 * Pictures on the schedule, kept out of the workbook that is saved.
 *
 * The spreadsheet holds a picture as its whole contents, written out as text
 * inside the workbook. The client's workbook has nine, a megabyte and a half
 * between them, and the workbook is saved every time somebody stops typing —
 * so left alone, every changed quantity would send all nine up again.
 *
 * On the way out each picture is swapped for the fingerprint of its contents,
 * and sent up by itself the one time it is new. On the way in each fingerprint
 * is swapped back for the picture, which the browser keeps once it has it.
 */

const DRAWINGS = "SHEET_DRAWING_PLUGIN"
const KEPT_AS = "asset:"

type Drawings = Record<string, { data?: Record<string, { source?: string; imageSourceType?: string }> }>

/** Pictures already on the server, by fingerprint, and the fingerprint of each picture seen. */
export type PictureShelf = { held: Set<string>; fingerprints: Map<string, string> }

export function emptyShelf(): PictureShelf {
  return { held: new Set(), fingerprints: new Map() }
}

function read(snapshot: IWorkbookData): Drawings | null {
  const kept = snapshot.resources?.find((resource) => resource.name === DRAWINGS)?.data
  if (!kept) return null

  try {
    return JSON.parse(kept) as Drawings
  } catch {
    return null
  }
}

function withDrawings(snapshot: IWorkbookData, drawings: Drawings): IWorkbookData {
  return {
    ...snapshot,
    resources: (snapshot.resources ?? []).map((resource) =>
      resource.name === DRAWINGS ? { ...resource, data: JSON.stringify(drawings) } : resource
    ),
  }
}

function sourcesOf(drawings: Drawings) {
  return Object.values(drawings).flatMap((sheet) => Object.values(sheet.data ?? {}))
}

function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Put the pictures back into a workbook that has just come down. */
export async function bringPicturesIn(snapshot: IWorkbookData, shelf: PictureShelf): Promise<IWorkbookData> {
  const drawings = read(snapshot)
  if (!drawings) return snapshot

  const wanted = [...new Set(sourcesOf(drawings).map((d) => d.source ?? "").filter((s) => s.startsWith(KEPT_AS)))]
  if (wanted.length === 0) return snapshot

  const fetched = new Map<string, string>()

  await Promise.all(
    wanted.map(async (reference) => {
      const hash = reference.slice(KEPT_AS.length)

      try {
        const response = await api.get(`/master-schedule/pictures/${hash}`, { responseType: "blob", timeout: 120000 })
        const url = await asDataUrl(response.data as Blob)

        fetched.set(reference, url)
        shelf.held.add(hash)
        shelf.fingerprints.set(url, hash)
      } catch {
        // A picture that cannot be fetched is left as its fingerprint: the
        // sheet opens without it and it is not lost when the sheet is saved.
      }
    })
  )

  for (const drawing of sourcesOf(drawings)) {
    const url = fetched.get(drawing.source ?? "")

    if (url) {
      drawing.source = url
      drawing.imageSourceType = "BASE64"
    }
  }

  return withDrawings(snapshot, drawings)
}

/** Take the pictures out of a workbook about to go up, sending any the server has not seen. */
export async function takePicturesOut(snapshot: IWorkbookData, shelf: PictureShelf): Promise<IWorkbookData> {
  const drawings = read(snapshot)
  if (!drawings) return snapshot

  let changed = false

  for (const drawing of sourcesOf(drawings)) {
    const source = drawing.source ?? ""
    const found = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is.exec(source)
    if (!found) continue

    let hash = shelf.fingerprints.get(source)
    let bytes: Uint8Array<ArrayBuffer> | null = null

    if (!hash) {
      bytes = Uint8Array.from(atob(found[2]), (letter) => letter.charCodeAt(0))
      hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")
      shelf.fingerprints.set(source, hash)
    }

    if (!shelf.held.has(hash)) {
      bytes ??= Uint8Array.from(atob(found[2]), (letter) => letter.charCodeAt(0))

      await api.put(`/master-schedule/pictures/${hash}`, bytes.buffer, {
        headers: { "Content-Type": found[1].toLowerCase() },
        timeout: 120000,
      })
      shelf.held.add(hash)
    }

    drawing.source = KEPT_AS + hash
    changed = true
  }

  return changed ? withDrawings(snapshot, drawings) : snapshot
}
