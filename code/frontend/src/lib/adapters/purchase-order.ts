import type { OrderMaterialSide, OrderSchedule, POStatus, PurchaseOrder, SchedulePendingChange } from "@/types/modules"

/**
 * Mapping between the API's shape and the shape this interface already speaks.
 *
 * The two are deliberately not the same. The API describes the domain in the
 * database's own terms — snake_case, ids, computed columns — while the UI has
 * its own vocabulary built up over many screens. Making either bend to the
 * other would be worse than one small file that translates:
 *
 *   - the API would be shaped by one client's naming, which is wrong the moment
 *     there is a second one;
 *   - the UI would have to be rewritten everywhere, which is a lot of risk for
 *     a rename.
 *
 * So this is the only place that knows both.
 */

/** What GET /orders returns, per row. */
export type ApiPurchaseOrder = {
  extras?: Record<string, string>
  po_id: number
  po_number: string
  order_type: "SAMPLE" | "BULK" | null
  buyer_id: number | null
  buyer: string | null
  style_id: number | null
  style_no: string | null
  style_name: string | null
  quality: string | null
  gauge: string | null
  gauge_id: number | null
  status: {
    id: number
    code: string | null
    label: string | null
    progress_pct: string | number | null
    stage: string | null
    is_terminal: boolean
  }
  order_qty: string | number | null
  confirmed_qty: string | number | null
  shipped_qty: string | number | null
  balance_qty: string | number | null
  currency_code: string | null
  unit_price: string | number | null
  order_value: string | number | null
  order_date: string | null
  delivery_date: string | null
  ccd: string | null
  item_name_code: string | null
  merchandiser?: string | null
  pp_status: string | null
  shipment_sample: string | null
  costing_minutes?: string | number | null
  schedule?: OrderSchedule
  schedule_pending?: SchedulePendingChange[]
  schedule_state?: "not_sent" | "waiting" | "on_schedule"
  held_for_approval?: { column: string; head: string; new_value: string | null }[]

  // Present on the detail response only.
  yarn_eta?: string | null
  total_yarn_kg?: string | number | null
  total_fabric_kg?: string | number | null
  total_accessories_qty?: string | number | null
  required_yarn_qty?: string | number | null
  consumption_requested_at?: string | null
  // The order's current consumption sheet, on the list.
  consumption_sheet?: { id: number; status: string } | null
  remarks?: string | null
  items?: Array<{
    po_item_id: number
    colour_id: number | null
    colour: string | null
    size_id: number | null
    size: string | null
    order_qty: string | number | null
    unit_price: string | number | null
  }>
  workflow_history?: Array<{
    status: string | null
    status_code: string | null
    changed_at: string | null
    changed_by: string | null
    remarks: string | null
  }>

  // Only when the list was asked for with_materials.
  materials?: {
    yarn: ApiMaterialSide
    accessories: ApiMaterialSide
  }
}

/** MySQL returns DECIMAL as a string; every screen here wants a number. */
function num(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0
  const parsed = typeof value === "number" ? value : Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function text(value: string | null | undefined): string {
  return value ?? ""
}

type ApiMaterialSide = {
  supplier: string | null
  eta: string | null
  order_status?: string | null
  inspection_status: string | null
  inspection_date: string | null
  received_qty: number
  issued_qty: number
  stock_balance: number
  remarks?: string | null
}

function toMaterialSide(side: ApiMaterialSide): OrderMaterialSide {
  return {
    supplier: side.supplier,
    eta: side.eta,
    orderStatus: side.order_status ?? null,
    inspectionStatus: side.inspection_status,
    inspectionDate: side.inspection_date,
    receivedQty: num(side.received_qty),
    issuedQty: num(side.issued_qty),
    stockBalance: num(side.stock_balance),
    remarks: side.remarks ?? null,
  }
}

export function toPurchaseOrder(row: ApiPurchaseOrder): PurchaseOrder {
  const colours = (row.items ?? [])
    .map((item) => item.colour)
    .filter((colour): colour is string => Boolean(colour))

  return {
    id: String(row.po_id),
    poNumber: row.po_number,
    // The buyer's own fields, so the form that saved them can show them again.
    extras: row.extras ?? {},
    buyer: text(row.buyer),
    // "style" is what the tables display; styleName and styleNo are the parts.
    style: text(row.style_name ?? row.style_no),
    styleName: text(row.style_name),
    styleNo: text(row.style_no),
    design: text(row.item_name_code),
    quantity: num(row.order_qty),
    poQty: num(row.order_qty),
    // The API's status label is worded exactly as this union expects.
    status: (row.status.label ?? "Draft") as POStatus,
    supplier: "",
    createdAt: text(row.order_date),
    merchandiser: text(row.merchandiser),
    deliveryDate: text(row.delivery_date),
    ccd: text(row.ccd),
    quality: text(row.quality),
    gauge: text(row.gauge),
    itemNameCode: text(row.item_name_code),
    ppStatus: text(row.pp_status),
    shipmentSample: text(row.shipment_sample),
    remarks: text(row.remarks),
    yarnEta: text(row.yarn_eta),
    schedule: row.schedule,
    schedulePending: row.schedule_pending ?? [],
    scheduleState: row.schedule_state,
    heldForApproval: row.held_for_approval,
    orderType: row.order_type,
    currencyCode: row.currency_code,
    orderUnitPrice: row.unit_price === null || row.unit_price === undefined ? undefined : num(row.unit_price),
    costingMinutes: row.costing_minutes === null || row.costing_minutes === undefined ? undefined : num(row.costing_minutes),
    totalYarnKg: num(row.total_yarn_kg),
    totalFabricKg: num(row.total_fabric_kg),
    totalAccessoriesQty: num(row.total_accessories_qty),
    requiredYarnQty: num(row.required_yarn_qty),
    consumptionRequestedAt: text(row.consumption_requested_at),
    consumptionSheet: row.consumption_sheet ?? null,
    // Several colours on one order read best as a list in a single cell.
    color: [...new Set(colours)].join(", "),
    workflowHistory: (row.workflow_history ?? []).map((entry) => ({
      status: (entry.status ?? "Draft") as POStatus,
      changedAt: text(entry.changed_at),
      changedBy: text(entry.changed_by),
    })),
    // Left undefined when the order was fetched without them, so the table can
    // tell "nobody asked" apart from "nothing has arrived".
    ...(row.materials
      ? {
          materials: {
            yarn: toMaterialSide(row.materials.yarn),
            accessories: toMaterialSide(row.materials.accessories),
          },
        }
      : {}),
  }
}

/**
 * The other direction, for creating and editing.
 *
 * Only what the API accepts: quantities the database computes, and the status,
 * are not sent — the workflow owns the status, and sending it would be refused.
 */
export type CreateOrderRequest = {
  po_number?: string
  buyer_po_numbers?: string[]
  buyer_po_sources?: { file_id: number; style_key: string }[]
  items?: { colour_id: number; size_id: number; order_qty: number }[]
  buyer_id: number
  style_id?: number | null
  gauge_id?: number | null
  order_type?: "SAMPLE" | "BULK"
  order_qty?: number
  confirmed_qty?: number
  unit_price?: number
  currency_code?: string
  order_date?: string
  delivery_date?: string
  ccd?: string
  yarn_eta?: string
  item_name_code?: string
  pp_status?: string
  shipment_sample?: string
  remarks?: string
  total_yarn_kg?: number
  total_fabric_kg?: number
  total_accessories_qty?: number
  required_yarn_qty?: number
  /**
   * The buyer's own fields — the ones with no column of their own.
   *
   * The same catalogue the review screen fills in, so an order typed by hand
   * carries what an order read off a document carries.
   */
  extras?: Record<string, string | null>
}

/** Drop keys the caller left empty, so a blank field does not overwrite a value. */
export function pruneEmpty<T extends Record<string, unknown>>(payload: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(payload).filter(
      ([, value]) => value !== undefined && value !== null && value !== ""
    )
  ) as Partial<T>
}
