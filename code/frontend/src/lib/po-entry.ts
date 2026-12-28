import type { ApiError } from "@/lib/api"
import type { CreateOrderRequest } from "@/lib/adapters/purchase-order"
import type { PoDocument, PoFormField, ReferenceData, ReferenceOption } from "@/services/linkin-api"
import type { PurchaseOrder } from "@/types/modules"
import { buyerPoDates } from "./buyer-po-batch"

/**
 * Filling in a purchase order: the starting values, and the answers as the API
 * takes them. Shared by the order page and the list's "from an existing style".
 *
 * Everything is a string because that is what an input gives back; the
 * references are ids as strings and become numbers on the way out. Which answer
 * becomes a column and which is kept beside the order is on the field, as
 * maps_to_column, in the same catalogue the review screen reads.
 */
export type PurchaseOrderFormValues = Record<string, string>

export const emptyOrderForm: PurchaseOrderFormValues = { buyerId: "", styleId: "" }

/** Columns the database works out: on the form to be read, never sent. */
export const WORKED_OUT_COLUMNS = new Set(["total_minutes"])

/** The month sheet a date falls on, as the form keeps it: 2027-02-07 → 2027-02-01. */
export function monthOf(date: string | null | undefined) {
  const month = (date ?? "").trim().match(/^\d{4}-\d{2}/)?.[0]
  return month ? `${month}-01` : ""
}

/**
 * LT FOR LOC YRN and LT FOR IMP YRN: the days from the yarn going to
 * production to the PO shipment date, worked out as the sheet works them out.
 * Sent with the order, so each is keyed to the start date it counts from.
 */
export const LEAD_TIMES: Record<string, string> = {
  lead_time_local_days: "projected_local_start",
  lead_time_import_days: "projected_import_start",
}

/** Whole days from one date to a later one; null when either is missing or the order is backwards. */
export function daysBetween(from: string | null | undefined, to: string | null | undefined) {
  const day = (value: string | null | undefined) => {
    const date = (value ?? "").trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0]
    return date ? Date.parse(`${date}T00:00:00Z`) : Number.NaN
  }
  const days = Math.round((day(to) - day(from)) / 86_400_000)
  return Number.isFinite(days) ? days : null
}

/** Read the server's own words out of a refusal. */
export function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data

  return data?.message ?? fallback
}

/**
 * The form's starting values for an order being edited.
 *
 * A field with a column of its own is read from that column, and one without
 * from the order's extras — the same place the review screen wrote it. Buyer
 * and style come back as names, so they are matched against the reference
 * lists; a name we cannot match leaves the box empty rather than guessing.
 */
export function getOrderFormValues(
  order?: PurchaseOrder,
  reference?: ReferenceData,
  fields?: PoFormField[]
): PurchaseOrderFormValues {
  if (!order) {
    return emptyOrderForm
  }

  const idOf = (options: ReferenceOption[] | undefined, label: string | undefined) => {
    if (!label) return ""

    const needle = label.trim().toLowerCase()
    const found = (options ?? []).find(
      (option) => option.name?.trim().toLowerCase() === needle || option.code?.trim().toLowerCase() === needle
    )

    return found ? String(found.id) : ""
  }

  /** What the order carries under a column the catalogue names. */
  const fromColumn: Record<string, string> = {
    po_number: order.poNumber ?? "",
    order_qty: order.poQty ? String(order.poQty) : String(order.quantity ?? ""),
    order_date: order.createdAt ?? "",
    delivery_date: order.deliveryDate ?? "",
    ccd: order.ccd ?? "",
    yarn_eta: order.yarnEta ?? "",
    item_name_code: order.itemNameCode ?? "",
    pp_status: order.ppStatus ?? "",
    shipment_sample: order.shipmentSample ?? "",
    remarks: order.remarks ?? "",
    costing_minutes: order.costingMinutes === undefined ? "" : String(order.costingMinutes),
    order_type: order.orderType ?? "",
    currency_code: order.currencyCode ?? "",
    unit_price: order.orderUnitPrice === undefined ? "" : String(order.orderUnitPrice),
    brand: order.schedule?.brand ?? "",
    factory: order.schedule?.factory ?? "",
    schedule_buyer_label: order.schedule?.buyer_label ?? "",
    total_minutes: order.schedule?.total_minutes?.toString() ?? "",
    gauge: (order.gauge ?? "").replace(/\s*GG$/i, ""),
    // The master schedule's columns, read where the sheet reads them.
    schedule_month: monthOf(order.schedule?.month),
    inspection_date: order.schedule?.inspection_date ?? "",
    yarn_local_status: order.schedule?.yarn_local_status ?? "",
    yarn_import_status: order.schedule?.yarn_import_status ?? "",
    linking_yarn_status: order.schedule?.linking_yarn_status ?? "",
    trims_eta: order.schedule?.trims_eta ?? "",
    attachment_note: order.schedule?.attachment_note ?? "",
    elastic_note: order.schedule?.elastic_note ?? "",
    production_status_note: order.schedule?.production_status_note ?? "",
    projected_local_start: order.schedule?.projected_local_start ?? "",
    projected_import_start: order.schedule?.projected_import_start ?? "",
    lead_time_local_days: order.schedule?.lead_time_local_days?.toString() ?? "",
    lead_time_import_days: order.schedule?.lead_time_import_days?.toString() ?? "",
    certificate: order.schedule?.certificate ?? "",
    yarn_local_month: order.schedule?.yarn_local_month ?? "",
    yarn_import_month: order.schedule?.yarn_import_month ?? "",
    schedule_yarn_composition: order.schedule?.yarn_composition ?? "",
    merchandiser_name: order.schedule?.merchandiser_name ?? "",
    schedule_highlight: order.schedule?.highlight === "cancelled" ? "" : (order.schedule?.highlight ?? ""),
    schedule_awareness: order.schedule ? (order.schedule.awareness ? "Yes" : "No") : "",
  }

  const values: PurchaseOrderFormValues = {
    buyerId: idOf(reference?.buyers, order.buyer),
    styleId: idOf(reference?.styles, order.styleNo || order.style),
  }

  // The style's own number and name, for an order whose extras never had them
  // — every order the GM started on the master schedule.
  const fromStyle: Record<string, string> = {
    style_no: order.styleNo ?? "",
    style_name: order.styleName ?? "",
  }

  for (const field of fields ?? []) {
    if (field.is_line_field) continue

    values[field.field_key] = field.maps_to_column
      ? (fromColumn[field.maps_to_column] ?? "")
      : order.extras?.[field.field_key] || fromStyle[field.field_key] || ""
  }

  return values
}

/** A new order for a style already on the books: what carries over, and what does not. */
export function getCreateFromStyleFormValues(
  order: PurchaseOrder,
  reference?: ReferenceData,
  fields?: PoFormField[]
): PurchaseOrderFormValues {
  const from = getOrderFormValues(order, reference, fields)

  // The number, the quantity and the dates belong to the new order, not to the
  // one it was copied from.
  return {
    ...from,
    po_number: "",
    order_qty: "",
    order_date: "",
    delivery_date: "",
    ccd: "",
    yarn_eta: "",
    remarks: "",
  }
}

/**
 * The form's answers as the API expects them, or what a person must fix first.
 *
 * The checks here are the ones worth hearing before the request leaves; the
 * rest are the server's, and its refusals are shown as they come.
 */
export function toOrderRequest(
  values: PurchaseOrderFormValues,
  fields: PoFormField[]
): { request: CreateOrderRequest } | { problem: string } {
  const buyerId = Number(values.buyerId)
  const label = (values.schedule_buyer_label ?? "").trim()

  // The buyer is read from BYR NAME when it was not chosen.
  if (!buyerId && !label) {
    return { problem: "Fill in BYR NAME — it says whose order this is." }
  }

  const columns: Record<string, string | number> = {}
  const extras: Record<string, string | null> = {}

  for (const field of fields) {
    if (field.is_line_field) continue

    const raw = (values[field.field_key] ?? "").trim()

    if (raw === "") continue
    if (field.maps_to_column && WORKED_OUT_COLUMNS.has(field.maps_to_column)) continue

    if (field.maps_to_column) {
      columns[field.maps_to_column] = field.data_type === "number" || field.data_type === "money" ? Number(raw) : raw
    } else {
      extras[field.field_key] = raw
    }
  }

  const quantity = Number(columns.order_qty ?? 0)

  if (quantity <= 0) {
    return { problem: "ORDER QTY must be greater than zero." }
  }

  return {
    request: {
      ...columns,
      ...(buyerId ? { buyer_id: buyerId } : {}),
      style_id: values.styleId ? Number(values.styleId) : null,
      // Left empty, the database numbers it from the company's own series.
      po_number: (values.po_number ?? "").trim() || undefined,
      order_qty: quantity,
      extras: Object.keys(extras).length > 0 ? extras : undefined,
    } as CreateOrderRequest,
  }
}

/**
 * The order page's starting values from a buyer PO the reader read.
 *
 * The reading and the form share one catalogue, so most of it goes straight
 * across by field_key. What does not is worked out as the sheet works it out:
 * the PO Shipment Date from the CCD, the inspection date from it where the PO
 * gives no other, the month sheet from the shipment date, and the factory from
 * the production site. BYR NAME is left for the merchandiser. Where one PO orders several styles,
 * `style` picks one and the quantity is that style's own lines.
 */
export function getReadingFormValues(
  doc: PoDocument,
  fields: PoFormField[],
  reference: ReferenceData | undefined,
  options: { style?: string | null; merchandiser?: string | null; labels?: string[] } = {}
): PurchaseOrderFormValues {
  const read = new Map(doc.fields.map((entry) => [entry.field_key, (entry.value ?? "").trim()]))
  const get = (key: string) => read.get(key) || ""
  const values: PurchaseOrderFormValues = { ...emptyOrderForm }

  for (const field of fields) {
    if (field.is_line_field) continue
    values[field.field_key] = get(field.field_key)
  }

  // A choice from a list keeps only what the list offers.
  for (const field of fields) {
    if (Array.isArray(field.options) && values[field.field_key] && !field.options.includes(values[field.field_key])) {
      values[field.field_key] = ""
    }
  }

  const style = options.style?.trim() || doc.style_no || get("style_no")
  values.style_no = style ?? ""
  values.po_number = doc.po_number ?? get("po_number")

  if (options.style) {
    const quantity = doc.lines
      .filter((line) => (line.style_no ?? "").trim() === options.style)
      .reduce((sum, line) => sum + (line.quantity ?? 0), 0)
    if (quantity > 0) values.order_qty = String(quantity)
  } else {
    const stated = Number(String(doc.order_qty ?? get("order_qty")).replace(/,/g, ""))
    values.order_qty = stated > 0 ? String(stated) : doc.line_qty_total > 0 ? String(doc.line_qty_total) : ""
  }

  values.gauge = get("gauge").replace(/\s*GG$/i, "")
  values.order_date = (doc.order_date ?? get("order_date")).slice(0, 10)
  // The CCD the PO gives is the PO Shipment Date the sheet plans by; a PO
  // with no CCD keeps its own shipment date. The month sheet follows it.
  const { shipmentDate, ccdDate } = buyerPoDates(doc)
  values.delivery_date = ccdDate || shipmentDate
  values.ccd = ccdDate
  values.inspection_date = get("inspection_date") || values.delivery_date
  values.schedule_month = monthOf(values.delivery_date)
  if ("currency" in values && !values.currency && doc.currency_code) values.currency = doc.currency_code
  if (doc.unit_price !== null && doc.unit_price !== undefined && !values.unit_price) values.unit_price = String(Number(doc.unit_price))

  values.schedule_yarn_composition = get("schedule_yarn_composition") || get("composition")
  values.style_details = get("style_details") || get("style_name") || get("product_category")

  const site = get("factory").toUpperCase()
  values.factory = /DSIL|DYNAMIC/.test(site) ? "DSIL" : /BWSL|BEST WOOL/.test(site) ? "BWSL" : ""
  const kind = get("order_type").toUpperCase()
  values.order_type = /SAMPLE/.test(kind) || /^SO/.test(values.po_number) ? "SAMPLE" : "BULK"

  // BYR NAME is the merchandiser's to pick, not the reader's guess.
  values.schedule_buyer_label = ""
  if (options.merchandiser) values.merchandiser_name = options.merchandiser.toUpperCase()

  if (!values.remarks && values.po_number && values.po_number !== style) values.remarks = `BUYER PO ${values.po_number}`

  // The references, where the books already know them.
  values.buyerId = doc.buyer_id ? String(doc.buyer_id) : ""
  const needle = (style ?? "").toLowerCase()
  const known = needle
    ? (reference?.styles ?? []).find((option) => (option.code ?? option.name ?? "").trim().toLowerCase() === needle)
    : undefined
  values.styleId = doc.style_id && !options.style ? String(doc.style_id) : known ? String(known.id) : ""

  // A brand only as this buyer's own list names it — the order is refused
  // otherwise. BESTSELLER prints "JJXX COLLECTION #1 27"; the list says JJXX.
  const printed = values.brand ?? ""
  values.brand = ""
  if (printed && values.buyerId) {
    const squash = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "")
    const tries = [printed, printed.split(/[\s(]+/)[0], printed.match(/\(([^)]*)\)/)?.[1] ?? ""].map(squash).filter(Boolean)
    const brand = (reference?.brands ?? []).find(
      (option) =>
        String(option.buyer_id ?? "") === values.buyerId &&
        tries.some((word) => word === squash(option.name ?? "") || word === squash(option.code ?? ""))
    )
    if (brand) values.brand = brand.name ?? brand.code ?? ""
  }

  // Only what the form has a box for.
  const keys = new Set(["buyerId", "styleId", ...fields.filter((field) => !field.is_line_field).map((field) => field.field_key)])
  for (const key of Object.keys(values)) {
    if (!keys.has(key)) delete values[key]
  }

  return values
}
