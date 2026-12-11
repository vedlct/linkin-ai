// ── PO Status Lifecycle ──────────────────────────────────────────────
export type POStatus =
  | "Draft"
  | "Created"
  | "Sent to Design"
  | "Design Completed"
  | "Sent to Yarn"
  | "Yarn Processing"
  | "Yarn Ready"
  | "Sent to Store"
  | "Store Processing"
  | "Store Ready"
  | "Sent to Knitting"
  | "Knitting In Progress"
  | "Knitting Completed"
  | "Sent to Linking"
  | "Linking In Progress"
  | "Linking Completed"
  | "Sent to Finishing"
  | "Finishing In Progress"
  | "Ready to Ship"
  | "Completed"

// ── Purchase Order ───────────────────────────────────────────────────
export type PurchaseOrderWorkflowHistoryEntry = {
  status: POStatus
  changedAt: string
  changedBy: string
}

/**
 * What an order's materials are doing, as the departments that own them see it.
 *
 * Present only when the order was asked for with them — see the PO list. An
 * absent block means nobody asked, which the table draws as an empty cell
 * rather than as a zero.
 */
export type OrderMaterialSide = {
  supplier: string | null
  eta: string | null
  /** Yarn only: bought and on its way is not the same as not bought. */
  orderStatus?: string | null
  inspectionStatus: string | null
  inspectionDate: string | null
  receivedQty: number
  issuedQty: number
  /** The ledger's own running balance, not a subtraction done here. */
  stockBalance: number
  /** The department's own note, where it kept the block by hand. */
  remarks?: string | null
}

export type OrderMaterials = {
  yarn: OrderMaterialSide
  accessories: OrderMaterialSide
}

/**
 * The master schedule's columns for one order — what the GM's sheet shows on
 * this order's row. They are fields of the order, so they read the same here
 * as on the sheet.
 */
export type SchedulePendingChange = {
  request_id: number
  kind: "cell" | "new_row" | "remove_row"
  column: string | null
  head: string
  new_value: string | null
  requested_by: string | null
  requested_at: string | null
}

export type OrderSchedule = {
  month: string | null
  /** The row's place on its month sheet. */
  line: number | null
  inspection_date: string | null
  yarn_local_status: string | null
  yarn_import_status: string | null
  linking_yarn_status: string | null
  trims_eta: string | null
  attachment_note: string | null
  elastic_note: string | null
  production_status_note: string | null
  projected_local_start: string | null
  projected_import_start: string | null
  lead_time_local_days: number | null
  lead_time_import_days: number | null
  certificate: string | null
  yarn_local_month: string | null
  yarn_import_month: string | null
  yarn_composition: string | null
  style_details: string | null
  buyer_label: string | null
  brand: string | null
  total_minutes: number | null
  merchandiser_name: string | null
  highlight: string | null
  awareness: boolean
  is_cancelled: boolean
  factory: "BWSL" | "DSIL"
}

export type PurchaseOrderCanonicalFields = {
  /**
   * The buyer's own fields — the ones with no column of their own.
   *
   * Kept beside the order rather than in it, and filled in from the same
   * catalogue whether the order was typed by hand or read off a document.
   */
  extras?: Record<string, string>
  id: string
  poNumber: string
  buyer: string
  style: string
  design: string
  quantity: number
  status: POStatus
  supplier: string
  createdAt: string
  /** Who raised the order, which in this building is who answers for it. */
  merchandiser?: string
  deliveryDate: string
  styleName?: string
  styleNo?: string
  productionUnit?: string
  ccd?: string
  quality?: string
  itemNameCode?: string
  accessories?: string
  ppStatus?: string
  shipmentSample?: string
  remarks?: string
  poQty?: number
  yarn?: string
  gauge?: string
  yarnEta?: string
  totalYarnKg?: number
  /** The current consumption sheet, where the order has one. */
  consumptionSheet?: { id: number; status: string } | null
  totalFabricKg?: number
  totalAccessoriesQty?: number
  color?: string
  yarnCheckRequestId?: string
  requiredYarnQty?: number
  consumptionRequestedAt?: string
  workflowHistory?: PurchaseOrderWorkflowHistoryEntry[]
  /** Only on orders fetched with them. See OrderMaterials. */
  materials?: OrderMaterials
  /** The master schedule's columns for this order. */
  schedule?: OrderSchedule
  /** Minutes a garment takes; the sheet's SMPL/COSTING MIN. */
  costingMinutes?: number
  /**
   * Changes to this order waiting for the GM before they reach the master
   * schedule. Until approved the order reads as it did.
   */
  schedulePending?: SchedulePendingChange[]
  /** Where the order stands with the GM's master schedule. */
  scheduleState?: "not_sent" | "waiting" | "on_schedule"
  /** What the last save asked of the GM rather than changed. */
  heldForApproval?: { column: string; head: string; new_value: string | null }[]
  orderType?: "SAMPLE" | "BULK" | null
  currencyCode?: string | null
  orderUnitPrice?: number
}

export type PurchaseOrder = PurchaseOrderCanonicalFields

export type CreatePurchaseOrderPayload = Omit<PurchaseOrder, "id" | "createdAt">

// ── Yarn Check Request ───────────────────────────────────────────────
export type YarnCheckRequestStatus =
  | "Pending"
  | "Checking"
  | "Available"
  | "Not Available"
  | "Ordered"
  | "Receiving"
  | "Fulfilled"

export type YarnCheckRequest = {
  id: string
  poId: string
  poNumber: string
  buyer: string
  style: string
  yarnComposition: string
  color: string
  requiredQty: number
  requestedBy: string
  requestedAt: string
  status: YarnCheckRequestStatus
}

// ── Yarn Supplier Order ──────────────────────────────────────────────
export type YarnSupplierOrderStatus =
  | "Ordered"
  | "In Transit"
  | "Partially Received"
  | "Fully Received"
  | "Cancelled"

export type SupplierOrderItemCategory = "Yarn" | "Accessories"

export type SupplierType = "Yarn" | "Accessories" | "Both"

export type SupplierStatus = "Active" | "Inactive"

export type StoreInspectionStatus =
  | "Pending"
  | "Received"
  | "Inspected"
  | "Approved"
  | "Rejected"

export type MerchandiseSupplier = {
  id: string
  supplierCode: string
  supplierName: string
  contactPerson: string
  phone: string
  email?: string
  address?: string
  supplierType: SupplierType
  leadTimeDays?: number
  notes?: string
  status: SupplierStatus
  createdAt: string
}

export type StoreControllerPoRecord = {
  poId: string
  supplier?: string
  eta?: string
  inspectionStatus?: StoreInspectionStatus
  inspectionDate?: string
  receivedQty?: number
  issuedQty?: number
  stockBalance?: number
  remarks?: string
  updatedAt: string
}

export type StoreAccessoryReceipt = {
  id: string
  poId: string
  poNumber: string
  supplier: string
  batchNumber: string
  quantity: number
  receiveDate: string
  remarks?: string
  createdAt: string
  createdBy: string
}

export type StoreInventoryRecord = {
  id: string
  itemName: string
  itemCode?: string
  lotNo: string
  supplier: string
  availableQty: number
  reservedQty: number
  issuedQty: number
  currentStock: number
  lastUpdated: string
  poId?: string
  poNumber?: string
  source: "received" | "manual"
}

export type StoreInventoryHistoryRecord = {
  id: string
  inventoryId: string
  action: string
  quantity: number
  actionDate: string
  notes?: string
}

export type YarnSupplierOrder = {
  id: string
  orderNo?: string
  yarnCheckRequestId: string
  poId: string
  poNumber: string
  styleName?: string
  styleNo?: string
  supplierCode?: string
  supplierContactPerson?: string
  supplierPhone?: string
  supplierEmail?: string
  supplierAddress?: string
  supplierLeadTimeDays?: number
  supplier: string
  yarnType: string
  itemName?: string
  itemCategory?: SupplierOrderItemCategory
  color: string
  orderedQty: number
  unitPrice?: number
  expectedArrival: string
  orderedAt: string
  deliveryDate?: string
  inspectionDate?: string
  remarks?: string
  status: YarnSupplierOrderStatus
}

// ── Yarn Delivery Batch ──────────────────────────────────────────────
export type YarnBatchInspectionStatus =
  | "Pending"
  | "Received"
  | "Inspected"
  | "Accepted"
  | "Rejected"

export type YarnDeliveryBatch = {
  id: string
  supplierOrderId: string
  poId: string
  poNumber: string
  batchNumber: string
  quantity: number
  deliveryDate: string
  inspectionStatus: YarnBatchInspectionStatus
  testReportName?: string
  rejectionReason?: string
  inspectedBy?: string
  inspectedAt?: string
  remarks?: string
  // Audit trail fields (immutable after submission)
  createdAt: string
  createdBy: string
}

// ── Dashboard / Shared Types ─────────────────────────────────────────
export type DashboardMetric = {
  id: string
  label: string
  value: string
  tone: "default" | "success" | "warning" | "danger"
}

export type ActivityItem = {
  id: string
  title: string
  description: string
  timestamp: string
  status: "info" | "success" | "warning"
}

export type InventoryRecord = {
  id: string
  item: string
  category: string
  quantity: string
  status: "Healthy" | "Low" | "Critical"
}

export type InspectionRecord = {
  id: string
  quality: string
  elasticity: string
  moisture: string
  quantity: string
  inspector: string
}

export type GenericModuleSummary = {
  title: string
  description: string
  metrics: DashboardMetric[]
  records: Array<Record<string, string>>
}

