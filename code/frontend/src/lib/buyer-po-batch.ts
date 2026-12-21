import type { PoDocument, PoDocumentLine } from "@/services/linkin-api"
import { stylesOf } from "./po-styles.ts"

type BuyerPoSource = {
  id: string
  styleKey: string
  document: PoDocument
  lines: PoDocumentLine[]
  quantity: number | null
  split: boolean
}

export type BuyerPoDraft = {
  id: string
  style: string
  shipmentDate: string
  ccdDate: string
  composition: string
  quantity: number | null
  sources: BuyerPoSource[]
  poNumbers: string[]
  reading: PoDocument
  needsNewNumber: boolean
}

const clean = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase()

function compositionKey(value: string) {
  const text = clean(value)
  const parts = text.split(/\s*[,;/]\s*|\s+(?=\d+(?:\.\d+)?\s*%)/)
  const components = parts.map((part) => part.match(/^(\d+(?:\.\d+)?)\s*%\s*(.+)$/))
  if (components.every((part) => part !== null)) {
    return components.map(([, percentage, fibre]) => `${Number(percentage)}%${fibre}`).sort().join(";")
  }
  return text.replace(/\s*([%,;/])\s*/g, "$1")
}

const field = (document: PoDocument, key: string) =>
  document.fields.find((entry) => entry.field_key === key)?.value?.trim() ?? ""

function calendarDate(value?: string | null) {
  const date = value?.trim().match(/^\d{4}-\d{2}-\d{2}(?=$|T|\s)/)?.[0] ?? ""
  return date && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date ? date : ""
}

export function buyerPoDates(document: PoDocument) {
  const delivery = document.fields.find((entry) => entry.field_key === "delivery_date")
  const deliveryDate = calendarDate(delivery?.value) || calendarDate(document.delivery_date)
  // Older readings may have stored an explicitly labelled CCD in delivery_date.
  const deliveryWasCcd = /\bccd\b|cargo[\s-]+(?:closing|cut[\s-]*off)/i.test(delivery?.source_label ?? "")
  return {
    shipmentDate: calendarDate(document.shipment_date) || calendarDate(field(document, "shipment_date")) ||
      (deliveryWasCcd ? "" : deliveryDate),
    ccdDate: calendarDate(document.ccd) || calendarDate(field(document, "ccd")) ||
      (deliveryWasCcd ? deliveryDate : ""),
  }
}

function buyerKey(document: PoDocument) {
  return document.buyer_id ? `id:${document.buyer_id}` : clean(document.buyer || document.detected_buyer_text || "")
}

export function groupBuyerPoReadings(documents: PoDocument[], savedSources: ReadonlySet<string> = new Set()): BuyerPoDraft[] {
  const groups = new Map<string, Omit<BuyerPoDraft, "quantity" | "reading" | "needsNewNumber" | "poNumbers">>()

  for (const document of new Map(documents.map((doc) => [doc.file_id, doc])).values()) {
    const numberedStyles = new Map(stylesOf(document).map((style) => [clean(style), style]))
    const headerStyle = document.style_no?.trim() || field(document, "style_no")
    const hasUnassignedLines = document.lines.some((line) => (line.quantity ?? 0) > 0 && !line.style_no?.trim())
    if (numberedStyles.size === 0) numberedStyles.set(clean(headerStyle), headerStyle)
    else if (numberedStyles.size > 1 && hasUnassignedLines) numberedStyles.set("", "")
    const split = numberedStyles.size > 1
    const { shipmentDate, ccdDate } = buyerPoDates(document)

    for (const [styleKey, style] of numberedStyles) {
      const sourceId = JSON.stringify([document.file_id, styleKey])
      if (savedSources.has(sourceId)) continue
      const lines = split
        ? document.lines.filter((line) => clean(line.style_no ?? "") === styleKey)
        : document.lines
      const lineQuantity = lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0)
      const stated = Number(String(document.order_qty ?? field(document, "order_qty")).replace(/,/g, ""))
      const quantity = !split && Number.isFinite(stated) && stated > 0 ? stated : lineQuantity > 0 ? lineQuantity : null
      const buyer = buyerKey(document)
      const id = buyer && styleKey && shipmentDate && ccdDate
        ? JSON.stringify([buyer, styleKey, shipmentDate, ccdDate])
        : sourceId
      const group = groups.get(id) ?? { id, style, shipmentDate, ccdDate, composition: "", sources: [] }
      group.sources.push({ id: sourceId, styleKey, document, lines, quantity, split })
      groups.set(id, group)
    }
  }

  return Array.from(groups.values(), (group) => {
    const first = group.sources[0]
    const lines = group.sources.flatMap((source) => source.lines)
    const compositions = new Map(group.sources.flatMap(({ document }) => {
      const composition = field(document, "schedule_yarn_composition") || field(document, "composition")
      return composition ? [[compositionKey(composition), composition] as const] : []
    }))
    const quantity = group.sources.every((source) => source.quantity !== null)
      ? group.sources.reduce((sum, source) => sum + (source.quantity ?? 0), 0)
      : null
    return {
      ...group,
      composition: compositions.size === 1 ? [...compositions.values()][0] : "",
      quantity,
      poNumbers: [...new Set(group.sources.flatMap(({ document }) => {
        const number = document.po_number?.trim() || field(document, "po_number")
        return number ? [number] : []
      }))],
      needsNewNumber: group.sources.length > 1 || first.split,
      reading: {
        ...first.document,
        style_no: group.style,
        style_id: clean(first.document.style_no ?? "") === clean(group.style) ? first.document.style_id : null,
        order_qty: quantity,
        shipment_date: group.shipmentDate || null,
        ccd: group.ccdDate || null,
        lines,
        line_count: lines.length,
        line_qty_total: lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0),
        warnings: [...new Set(group.sources.flatMap(({ document }) => document.warnings))],
        fields: first.document.fields.map((entry) =>
          entry.field_key === "style_no" ? { ...entry, value: group.style } : entry
        ),
      },
    }
  })
}

/** Save the breakdown only when every piece belongs to a known colour and size. */
export function buyerPoDraftItems(draft: BuyerPoDraft, orderQuantity: number) {
  if (Math.abs(draft.reading.line_qty_total - orderQuantity) > 0.001) return undefined

  const items = new Map<string, { colour_id: number; size_id: number; order_qty: number }>()
  for (const line of draft.reading.lines) {
    if (line.quantity === null || line.quantity <= 0) continue
    if (!line.colour_id || !line.size_id) return undefined
    const key = `${line.colour_id}:${line.size_id}`
    const item = items.get(key) ?? { colour_id: line.colour_id, size_id: line.size_id, order_qty: 0 }
    item.order_qty += line.quantity
    items.set(key, item)
  }
  return items.size ? [...items.values()] : undefined
}
