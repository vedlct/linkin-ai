import { baseApi } from "@/services/base-api"
import { api, READING_TIMEOUT, toApiError } from "@/lib/api"
import {
  pruneEmpty,
  toPurchaseOrder,
  type ApiPurchaseOrder,
  type CreateOrderRequest,
} from "@/lib/adapters/purchase-order"
import { clearSession, loadSession, saveSession } from "@/lib/session"
import { appModuleKeys } from "@/types/auth"
import type { PurchaseOrder } from "@/types/modules"
import type {
  AppModuleKey,
  ForgotPasswordPayload,
  LoginPayload,
  ResetPasswordPayload,
  Session,
  User,
} from "@/types/auth"
/** Shapes the API returns that only this file needs to name. */
type ApiCompany = {
  company_id: number
  code: string
  name: string
  is_default: boolean
  is_acting: boolean
}

/** The signed-in person, exactly as /auth/login and /auth/me return them. */
type ApiSessionUser = {
  user_id: number
  full_name: string
  email: string
  role: { code: User["role"]; name: string }
  department: string | null
  avatar_url: string | null
  permissions: Record<string, { read: boolean; write: boolean }> | null
  companies: ApiCompany[] | null
  acting_company_id: number | null
  must_change_password: boolean
  screens: string[] | null
}

export type SamplePriority =
  | "Normal"
  | "High"
  | "First Priority"
  | "Urgent"
  | "Fire Urgent"

/** Whose hands the sample is in right now. */
export type SampleCustody =
  | "Merchandiser"
  | "Designer"
  | "Sample Section"
  | "Buyer"
  | "Closed"

export type SampleAspect = "Style" | "Size" | "Colour" | "Other"

export type SampleVerdict = "Accepted" | "Change Requested" | "Rejected"

export type SampleFeedbackRow = {
  feedback_id: number
  aspect: SampleAspect
  verdict: SampleVerdict
  comment: string | null
  received_on: string | null
}

export type SampleHandover = {
  handover_id: number
  from: SampleCustody
  to: SampleCustody
  handed_at: string | null
  handed_by: string | null
  received_by: string | null
  remarks: string | null
}

export type SampleAttachmentKind =
  | "Sample Photo"
  | "Buyer Comment"
  | "Tech Pack"
  | "Other"

export type SampleAttachment = {
  attachment_id: number
  sample_round_id: number
  kind: SampleAttachmentKind
  file_name: string
  mime_type: string | null
  file_size_bytes: number
  /** SHA-256 taken on arrival, so a file swapped underneath is detectable. */
  checksum_sha256: string | null
  is_image: boolean
  caption: string | null
  uploaded_by: string | null
  uploaded_at: string | null
  /** Path under the API base — the host is the client's to know, not the server's. */
  download_path: string
}

/**
 * One dated move in a sample round's life.
 *
 * Written by the database on every change, so the trail is complete whatever
 * made the change — a screen, an import, or a correction run by hand.
 */
export type SampleStatusStep = {
  history_id: number
  from_status: string | null
  to_status: string
  from_custody: SampleCustody | null
  to_custody: SampleCustody | null
  changed_at: string | null
  changed_on: string | null
  changed_by: string | null
  /** Days spent in the status this step left. */
  days_in_previous: number | null
  /** True where only the hands changed, not the status. */
  is_custody_only: boolean
  remarks: string | null
}

export type SampleRoundRow = {
  sample_round_id: number
  /** Which conversation this round belongs to — development, SMS, and so on. */
  phase: string | null
  phase_code: string | null
  phase_id: number | null
  /** "Designer" only in development; every later phase is made by the sample section. */
  phase_made_by: "Designer" | "Sample Section" | null
  /** The approved development design an SMS or later sample was made from. */
  development_round_id: number | null
  /**
   * Set once this round is approved and sampling has further to go. Approval
   * ends a category, not the sampling — the goods have not shipped yet.
   */
  next_phase: { phase_id: number; phase: string; made_by: "Designer" | "Sample Section" } | null
  custody: SampleCustody
  custody_since: string | null
  days_in_custody: number | null
  round_number: number
  /** How many rounds this style has run to. Round 2 of 4 reads very differently. */
  total_rounds: number
  sample_name: string | null
  sample_type: string | null
  sample_type_id: number | null
  buyer: string | null
  buyer_id?: number
  /** The chosen brand, or the typed word where none was chosen. */
  brand: string | null
  brand_id: number | null
  brand_name: string | null
  /** Buyer or brand — whichever sheet of the status workbook this prints on. */
  report_group: string
  /** Both merchandisers joined, or the typed name when nobody was chosen. */
  merchandiser: string | null
  merchandiser_id: number | null
  merchandiser_2_id: number | null
  merchandiser_name: string | null
  designer: string | null
  designer_id: number | null
  designer_2_id: number | null
  designer_name: string | null
  attachments: SampleAttachment[]
  /** What the buyer said about style, size and colour. */
  feedback: SampleFeedbackRow[]
  /** The aspects the buyer has not yet accepted. */
  open_aspects: SampleAspect[]
  handovers?: SampleHandover[]
  /** Loaded on the cycle only; the board would carry a thousand rows nobody reads. */
  status_trail?: SampleStatusStep[]
  style_no: string | null
  style_name?: string | null
  style_id?: number
  status: string
  is_final: boolean
  sample_qty: string | number | null
  yarn_position: string | null
  yarn_in_house: boolean
  trims_position: string | null
  trims_in_house: boolean
  required_by_date: string | null
  tp_sending_date: string | null
  received_date: string | null
  submitted_date: string | null
  priority: SamplePriority
  priority_note: string | null
  merchandiser_comment: string | null
  /** Received later than required: positive is late, negative early. */
  delay_days: number | null
  is_overdue: boolean
  decision: string | null
  remarks?: string | null
  previous_round_id?: number | null
  items?: Array<{
    item_id: number
    colour: string | null
    colour_id: number | null
    size: string | null
    size_id: number | null
    quantity: string | number | null
  }>
  approval?: {
    decision: string
    decision_date: string | null
    remarks: string | null
    buyer_reference: string | null
    next_round_id: number | null
  } | null
}

/**
 * One sampling category, counted.
 *
 * Sampling runs to the shipment, not to the settled design, so a count of
 * "samples" on its own hides which of the categories is the one in trouble.
 */
export type SamplePhaseSummary = {
  phase_id: number | null
  phase: string
  phase_code: string | null
  made_by: "Designer" | "Sample Section" | null
  samples: number
  styles: number
  outstanding: number
  overdue: number
  with_buyer: number
  with_maker: number
  approved: number
}

/** One sheet of the sample status workbook: a buyer, or a brand within one. */
export type SampleStatusGroup = {
  /** Unique per sheet — two buyers may sell a brand of the same name. */
  key: string
  group: string
  buyer: string | null
  brand: string | null
  merchandisers: string[]
  rows: SampleRoundRow[]
  /** Only the categories this sheet actually has. */
  phases: SamplePhaseSummary[]
  totals: {
    samples: number
    qty_required: number
    overdue: number
    delayed: number
    awaiting_yarn: number
    approved: number
  }
}

export type SampleStatusReport = {
  groups: SampleStatusGroup[]
  asAt: string
  totals: { groups: number; samples: number; overdue: number }
  /** The whole ladder, empty categories included — that is how far work has reached. */
  phases: SamplePhaseSummary[]
}

export type SampleStatusFilters = {
  buyerId?: number
  brandId?: number
  phaseId?: number
  custody?: SampleCustody
  brand?: string
  merchandiserId?: number
  sampleTypeId?: number
  status?: string
  priority?: SamplePriority
  requiredFrom?: string
  requiredTo?: string
  outstandingOnly?: boolean
}

/** The status-board columns a merchandiser revises day to day. */
export type SampleBoardPayload = {
  brand?: string | null
  brand_id?: number | null
  sample_type_id?: number | null
  merchandiser_id?: number | null
  merchandiser_2_id?: number | null
  merchandiser_name?: string | null
  designer_id?: number | null
  designer_2_id?: number | null
  designer_name?: string | null
  yarn_position?: string | null
  yarn_in_house?: boolean
  trims_position?: string | null
  trims_in_house?: boolean
  required_by_date?: string | null
  tp_sending_date?: string | null
  received_date?: string | null
  priority?: SamplePriority
  priority_note?: string | null
  merchandiser_comment?: string | null
  remarks?: string | null
}

/** One phase of a style's sampling history, with every round in it. */
export type SampleCyclePhase = {
  phase: string | null
  phase_code: string | null
  made_by: "Designer" | "Sample Section" | null
  rounds: SampleRoundRow[]
  /** True once a round in this phase has been approved. */
  settled: boolean
}

// ------------------------------------------------ reading buyer documents

export type PoFormSection = "order" | "style" | "commercial" | "delivery" | "production" | "schedule" | "line"

export type PoFieldType = "text" | "number" | "date" | "money" | "boolean" | "longtext"

export type PoReviewStatus = "Pending" | "Needs Attention" | "Confirmed" | "Rejected" | "Duplicate"

/**
 * One field of the purchase order form.
 *
 * The form is the same for every buyer and grows a field where one of them
 * needs it: buyer_id is null for the fields everybody has, and set for a
 * buyer's own. is_core marks what came with the system and cannot be removed.
 */
/**
 * One part of a master schedule cell the form builds — a status picked, a date,
 * a box ticked, a comment — and how it is written into the cell.
 */
export type ComposePart =
  | { type: "choice"; label: string; options: string[]; multi?: boolean; joiner?: string }
  | { type: "date"; label: string; write: string }
  | { type: "flag"; label: string; write: string }
  | { type: "note"; label: string; write: string }

/**
 * A field's choices. A list is picked from; compose builds the cell from parts;
 * suggest is what the orders already say, offered while typing.
 */
export type PoFieldOptions = string[] | { compose: ComposePart[] } | { suggest: string[] }

export type PoFormField = {
  field_key: string
  label: string
  section: PoFormSection
  data_type: PoFieldType
  is_core: boolean
  is_required: boolean
  is_line_field: boolean
  buyer_id: number | null
  sort_order: number
  options: PoFieldOptions | null
  help_text: string | null
  maps_to_column: string | null
}

/**
 * A field of the form with what the document said in it.
 *
 * Three values, not one. extracted_value is what the machine read and never
 * changes; final_value is what the person settled on; value is whichever of the
 * two should be shown. Keeping all three is what makes a correction visible.
 */
export type PoFieldValue = PoFormField & {
  extracted_value: string | null
  final_value: string | null
  value: string | null
  /** 0–100. Low is not wrong, it is unconfirmed — and it sorts to the top. */
  confidence: number | null
  source_page: number | null
  /** The words in the document this was read from — "Bestellnr.", "CPO Number". */
  source_label: string | null
  was_corrected: boolean
}

export type PoDocumentLine = {
  staging_line_id: number
  line_ref: string | null
  /** The style the line's own table gave it; an order can carry several. */
  style_no?: string | null
  colour_text: string | null
  colour_code: string | null
  colour_id: number | null
  size_text: string | null
  size_id: number | null
  quantity: number | null
  unit_price: number | null
  ean_code: string | null
  sku_code: string | null
  destination: string | null
  pack_qty: number | null
  box_count: number | null
  line_amount: number | null
  source_page: number | null
  confidence: number | null
  /** False while the colour or size is still a word rather than a reference. */
  is_resolved: boolean
}

/** Whether the reading service can read anything at the moment. */
export type OcrServiceStatus = {
  ready: boolean
  reachable: boolean
  parts: Record<string, string>
  detail: string | null
}

export type PoSourceFile = {
  file_id: number
  file_name: string
  file_type: string
  document_kind: string
  file_size_bytes: number | null
  ocr_status: string
  ocr_page_count: number | null
  ocr_error: string | null
  parse_status: string
  buyer_id: number | null
  received_at: string | null
}

export type PoDocumentSummary = {
  staging_id: number
  file_id: number
  file_name: string | null
  file_type: string | null
  ocr_status: string | null
  page_count: number | null
  po_number: string | null
  buyer: string | null
  buyer_id: number | null
  detected_buyer_text: string | null
  style_no: string | null
  style_id: number | null
  order_qty: string | number | null
  unit_price: string | number | null
  currency_code: string | null
  order_date: string | null
  delivery_date: string | null
  review_status: PoReviewStatus
  confidence: string | number | null
  fields_extracted: number
  fields_required_missing: number
  line_count: number
  confirmed_po_id: number | null
  created_at: string | null
}

export type PoDocument = PoDocumentSummary & {
  shipment_date?: string | null
  ccd?: string | null
  warnings: string[]
  review_remarks: string | null
  confirmed_po_number: string | null
  fields: PoFieldValue[]
  lines: PoDocumentLine[]
  line_qty_total: number
}

export type SampleCycleStyle = {
  style_id: number
  style_no: string | null
  style_name: string | null
  buyer: string | null
  buyer_id: number | null
  rounds: number
  /** The first category that has not settled, or null when every one has. */
  current_phase: string | null
  custody: SampleCustody | null
  last_moved_at: string | null
  phases: SampleCyclePhase[]
}

export type SampleCycleFilters = {
  styleId?: number
  buyerId?: number
  phaseId?: number
  custody?: SampleCustody
  outcome?: "open" | "settled"
  search?: string
  limit?: number
}

// ------------------------------------------------------- administration

export type AdminModule = {
  module_id: number
  module_key: string
  module_name: string
  base_route: string | null
}

export type AdminCompany = {
  company_id: number
  code: string
  name: string
  is_default: boolean
}

/** An exception to somebody's role: a module granted or taken away. */
export type ModuleOverride = {
  module_id: number
  module_key?: string
  module_name?: string
  is_granted: boolean
  can_write: boolean
  reason: string | null
}

export type AdminUser = {
  user_id: number
  employee_code: string | null
  full_name: string
  email: string
  department: string | null
  designation: string | null
  phone: string | null
  status: "active" | "inactive" | "locked" | "suspended"
  role_id: number
  role: string | null
  role_code: string | null
  companies: AdminCompany[]
  failed_login_count: number
  /** True while the password is one an administrator chose. */
  must_change_password: boolean
  last_login_at: string | null
  is_removed: boolean
  /** The signed-in administrator's own row — the screen hides what would lock them out. */
  is_you: boolean
}

export type AdminUserDetail = AdminUser & {
  overrides: ModuleOverride[]
  /** Role and exceptions together: what they will actually see when they sign in. */
  effective: Array<{ module_key: string; read: boolean; write: boolean }>
  active_sessions: number
}

export type RolePermission = {
  module_id: number
  module_key: string
  module_name: string
  can_read: boolean
  can_write: boolean
}

/** One menu item, as a permission can point at it. */
export type AdminScreen = {
  screen_id: number
  module_id: number
  module_key: string
  route: string
  screen_name: string
  parent_route: string | null
}

export type AdminRole = {
  role_id: number
  role_code: string
  role_name: string
  description: string | null
  /** Shipped with the product: renameable, never deletable. */
  is_system_role: boolean
  user_count: number
  modules: RolePermission[]
  /** Only the screens this role is kept off. Everything else is open. */
  blocked_screens: number[]
}

export type UserPayload = {
  full_name: string
  email: string
  role_id: number
  employee_code?: string | null
  department?: string | null
  designation?: string | null
  phone?: string | null
  status?: string
  password?: string
  company_ids?: number[]
  default_company_id?: number
  overrides?: Array<{
    module_id: number
    is_granted: boolean
    can_write?: boolean
    reason?: string | null
  }>
}

export type ReferenceOption = {
  id: number
  code?: string
  name?: string
  label?: string
  /** Present on the sets that hang off a buyer — styles and brands. */
  buyer_id?: number
  /**
   * Present on materials.
   *
   * An item already knows what it is counted in, so a delivery line takes the
   * unit from the item rather than asking — a form that asks twice is a form
   * that can disagree with itself.
   */
  uom_id?: number
  category?: string
  family?: string
  factor_to_base?: number | string
}

export type ReferenceData = Record<string, ReferenceOption[]>

// ---------------------------------------------------------------- the budget
//
// A ceiling per buyer, style and stage, and the supplier invoices checked
// against it. Three of the four figures on a budget are never typed by anybody:
// committed follows from approvals, spent from payments, and remaining is
// generated from both — so nothing here is ever sent back to the server.

export type BudgetHealth = "Not Set" | "Healthy" | "Warning" | "Critical" | "Exhausted"

export type BudgetStage = "SAMPLE" | "BULK"

export type BudgetRow = {
  id: number
  budget_no: string | null
  buyer: string | null
  buyer_id: number | null
  style_no: string | null
  style_name: string | null
  style_id: number | null
  season: string | null
  budget_type: BudgetStage
  currency: string
  allocated: number
  committed: number
  spent: number
  remaining: number
  utilisation_pct: number
  health: BudgetHealth
  status: string
  allocated_by: string | null
  allocated_at: string | null
}

/** One move of a ceiling: the figure before, the figure after, and why. */
export type BudgetRevisionRow = {
  id: number
  revision_no: number
  previous_amount: number
  new_amount: number
  delta: number
  reason: string
  revised_by: string | null
  revised_at: string | null
}

export type BudgetDetail = BudgetRow & {
  valid_from: string | null
  valid_to: string | null
  remarks: string | null
  revisions: BudgetRevisionRow[]
  invoices: Array<{
    id: number
    pi_no: string
    supplier: string | null
    currency: string
    amount: number
    amount_usd: number | null
    status: string
    pi_date: string | null
  }>
}

export type BudgetTotals = {
  currency: string
  budget_count: number
  allocated: number
  committed: number
  spent: number
  remaining: number
  health: Record<BudgetHealth, number>
  awaiting_decision: number
}

export type FxRateRow = {
  id: number
  currency_code: string
  rate_to_usd: number
  effective_from: string | null
  effective_to: string | null
  source: string | null
  entered_by: string | null
  is_current: boolean
}

export type SupplierPiStatus =
  | "Draft"
  | "Submitted"
  | "Pending Approval"
  | "Approved"
  | "Rejected"
  | "Payment In Progress"
  | "Paid"
  | "Received"
  | "Closed"
  | "Cancelled"

export type SupplierPiRow = {
  id: number
  pi_no: string
  supplier_ref: string | null
  supplier: string | null
  supplier_id: number
  supplier_origin: "Local" | "Foreign"
  buyer: string | null
  style_no: string | null
  stage: BudgetStage
  currency: string
  amount: number
  /** Frozen at approval; null while the invoice is still waiting. */
  amount_usd: number | null
  fx_rate_used: number | null
  budget_no: string | null
  budget_id: number | null
  budget_remaining: number | null
  pi_date: string | null
  expected_delivery: string | null
  status: SupplierPiStatus
  line_count: number
}

export type SupplierPiLineRow = {
  id: number
  requirement_id: number | null
  material_id: number
  material: string | null
  colour: string | null
  uom: string | null
  description: string | null
  quantity: number
  unit_price: number
  line_amount: number
  received_qty: number
  pending_qty: number
  remarks: string | null
}

export type PiDecisionRow = {
  id: number
  attempt_no: number
  decision: "Approved" | "Rejected"
  amount: number
  currency: string
  fx_rate_used: number
  amount_usd: number
  budget_remaining_before: number | null
  budget_remaining_after: number | null
  decision_date: string | null
  approved_by: string | null
  remarks: string | null
  rejection_reason: string | null
}

export type SupplierPiDetail = SupplierPiRow & {
  po_number: string | null
  valid_until: string | null
  payment_terms: string | null
  delivery_terms: string | null
  remarks: string | null
  rejection_reason: string | null
  created_by: string | null
  replaces: {
    id: number
    pi_no: string
    amount: number
    currency: string
    rejection_reason: string | null
  } | null
  lines: SupplierPiLineRow[]
  decisions: PiDecisionRow[]
}

/**
 * What the ceiling makes of an invoice today.
 *
 * Worked out at the moment the screen is drawn rather than stored, because a
 * rate entered this morning must move the figure before anybody approves
 * against yesterday's.
 */
export type BudgetCheck = {
  rate_today: number | null
  amount_usd_today: number | null
  budget_allocated: number | null
  budget_remaining_after: number | null
  budget_check: "Within budget" | "Over budget" | "No budget set" | "No exchange rate"
}

export type PiQueueRow = SupplierPiRow & BudgetCheck & { days_waiting: number | null }

export type PiApprovalView = SupplierPiDetail & BudgetCheck

export type SupplierPiLinePayload = {
  requirement_id?: number | null
  material_id: number
  colour_id?: number | null
  uom_id?: number | null
  description?: string | null
  quantity: number
  unit_price: number
  remarks?: string | null
}

// -------------------------------------------------------- the pre-booking
//
// Capacity promised to a buyer before firm orders exist. Two quantities are
// kept apart on purpose: declared_confirmed_qty is what somebody said the buyer
// would confirm, linked_qty is what the orders raised against it actually come
// to, and reconciliation_gap is the difference. A booking where those disagree
// is the row the variance report exists to surface.

export type BookingConversion =
  | "Open"
  | "Part Converted"
  | "Converted"
  | "Over Converted"
  | "Cancelled"
  | "No Quantity"

export type PreBookingRow = {
  id: number
  booking_no: string | null
  buyer: string | null
  buyer_id: number
  style_no: string | null
  style_id: number | null
  season: string | null
  /** The "GG" column on the client's own pre-booking sheet. */
  gauge: string | null
  booking_month: string | null
  booking_qty: number
  declared_confirmed_qty: number
  linked_qty: number
  balance_qty: number
  reconciliation_gap: number
  conversion_pct: number
  conversion: BookingConversion
  order_count: number | null
  inspection_date: string | null
  status: string
  sample_status: string | null
  remarks: string | null
  created_by: string | null
}

export type PreBookingDetail = PreBookingRow & {
  orders: Array<{
    po_id: number
    po_number: string
    confirmed_qty: number
    applied_qty: number
    order_date: string | null
    linked_at: string | null
  }>
}

export type PreBookingTotals = {
  bookings: number
  booked_qty: number
  linked_qty: number
  declared_confirmed_qty: number
  open_qty: number
  conversion_pct: number
  conversion: Record<string, number>
}

// ----------------------------------------------------- the management reports
//
// Each is a database view read straight through, so the figure on the screen is
// the figure in the export and the figure quoted in the meeting.

export type PoTrackerRow = Record<string, string | number | null>
export type OrderSummaryRow = Record<string, string | number | null>
export type MonthlyConfirmedRow = Record<string, string | number | null>
export type ProductionSummaryRow = Record<string, string | number | null>

export type BookingVarianceRow = {
  booking_id: number
  company_code: string
  booking_no: string | null
  buyer_name: string
  season_code: string | null
  gauge_code: string | null
  booking_month: string
  booking_qty: number
  declared_confirmed_qty: number
  linked_order_qty: number
  actual_balance_qty: number
  reconciliation_gap: number
  conversion_pct: number
  status: string
  sample_status: string | null
  final_sample_round: number | null
  inspection_date: string | null
}

export type OrderWaitingForMe = {
  po_id: number
  po_number: string
  order_qty: number | string
  schedule_month: string | null
  inspection_date: string | null
  buyer?: { buyer_name: string } | null
  status?: { status_code: string; status_label: string } | null
  next_moves: { status_code: string; status_label: string }[]
}

/** One department's block of an order, as the PO list shows it. */
export type DepartmentBlock = "design" | "yarn" | "store"

export type DepartmentMaterialSide = {
  supplier: string | null
  eta: string | null
  inspection_status: string | null
  inspection_date: string | null
  received_qty: number
  issued_qty: number
  stock_balance: number
  remarks?: string | null
  updated_at?: string | null
}

export type DepartmentOrder = {
  po_id: number
  po_number: string
  buyer: string | null
  style_no: string | null
  style_name: string | null
  item: string | null
  order_qty: number | null
  ccd: string | null
  delivery_date: string | null
  schedule_month: string | null
  merchandiser: string | null
  status: { code: string | null; label: string | null }
  design: {
    total_yarn_kg: number | null
    total_fabric_kg: number | null
    total_accessories_qty: number | null
    sheet_id: number | null
    sheet_status: string | null
  }
  yarn: DepartmentMaterialSide | null
  store: DepartmentMaterialSide | null
  updated_by: string | null
  updated_at: string | null
  can_update: boolean
  next_moves: { status_code: string; status_label: string }[]
}

export type DepartmentBoard = {
  block: DepartmentBlock
  scope: "with_us" | "all"
  counts: { with_us: number; all: number }
  can_update: boolean
  inspection_options: string[]
  orders: DepartmentOrder[]
}

export type ManagementDashboard = {
  active_orders?: number
  overdue_orders?: number
  total_confirmed_qty?: number
  samples_with_buyer?: number
  pis_awaiting_approval?: number
  budget_remaining_usd?: number
  budgets_exhausted?: number
  requirements_uncovered?: number
  payments_pending?: number
  lcs_expiring_soon?: number
  orders_awaiting_review?: number
  capacity_months_overbooked?: number
  low_stock_items?: number
}

/**
 * The GM's production dashboard. Booked minutes are quantity × costing minutes,
 * orders and pre-bookings together; capacity is production machines × days ×
 * shifts × minutes. Months are "2026-08".
 */
export type ProductionDashboardData = {
  month: string
  months: string[]
  scope: "both" | "company"
  as_of: string
  last_import: {
    file_name: string
    schedule_updated_at: string | null
    imported_at: string
  } | null
  groups: { group_code: string; group_name: string }[]
  capacity: {
    group_code: string
    machines: number
    capacity_minutes: number
    booked_minutes: number
    booked_qty: number
    utilisation_pct: number | null
    free_minutes: number
  }[]
  pipeline: {
    not_started: number
    in_production: number
    closed: number
    cancelled: number
    total: number
    pre_bookings_open: number
    pre_bookings_total: number
  }
  yarn_risk: {
    window_days: number
    overdue: number
    due_soon: number
    rows: {
      po_id: number
      po_number: string
      buyer_name: string
      brand_name: string | null
      merchandiser_name: string | null
      order_qty: number
      inspection_date: string
      yarn_eta: string | null
      yarn_local_status: string | null
      yarn_import_status: string | null
      production_status_note: string | null
      days_to_inspection: number
      overdue: boolean
    }[]
  }
  shipped: {
    month: string
    order_qty: number
    shipped_qty: number
    excess_qty: number
    shipped_value: number
    currency_code: string
  }[]
  top_buyers: { buyer_name: string; qty: number; minutes: number; orders: number }[]
  machines: {
    unit_code: string
    unit_name: string
    production: number
    sample: number
    total: number
  }[]
  costing_minutes: { minutes: number; lines_with_costing: number; lines: number }
  month_by_group: {
    month: string
    groups: Record<string, { qty: number; minutes: number; avg_minutes: number | null }>
    qty: number
    minutes: number
    avg_minutes: number | null
  }[]
  /** The same minutes gauge by gauge — section 8 of the client's own report. */
  month_by_gauge: {
    codes: string[]
    months: {
      month: string
      gauges: Record<string, { qty: number; minutes: number; avg_minutes: number | null }>
    }[]
  }
  /** Pieces shipped by each floor this year, as the summary sheet states them. */
  factory_shipments: { factory: string; qty: number; last_month: string }[]
  /** What each buyer pre-booked for the year against what they have confirmed. */
  booking_promise: {
    buyer: string
    confirmed: number
    pre_booked: number
    balance: number
    filled_pct: number | null
  }[]
}

// ------------------------------------------- the container, and its contents
//
// The loading list is not paperwork. The quality block on release reads it —
// a shipment carrying an order with an outstanding failed inspection is
// refused, and it finds those orders through the items.

export type ShipmentStatus =
  | "Planned"
  | "Ready"
  | "Shipped"
  | "In Transit"
  | "Delivered"
  | "Cancelled"

export type ShipmentItemRow = {
  id: number
  po_id: number
  po_number: string | null
  style_no: string | null
  confirmed_qty: number | null
  po_item_id: number | null
  shipped_qty: number
  carton_count: number | null
  remarks: string | null
}

export type ShipmentRow = {
  id: number
  shipment_no: string
  buyer_id: number
  buyer: string | null
  shipment_mode: string
  invoice_no: string | null
  bl_awb_no: string | null
  container_no: string | null
  port_of_loading: string | null
  port_of_discharge: string | null
  planned_ship_date: string | null
  actual_ship_date: string | null
  /** Kept by the database from the two dates; nobody types over a delay. */
  delay_days: number | null
  eta_destination: string | null
  /** A trigger's roll-up of the loading list. */
  total_qty: number
  total_cartons: number | null
  gross_weight_kg: number | null
  currency_code: string | null
  invoice_value: number | null
  status: ShipmentStatus
  remarks: string | null
  items: ShipmentItemRow[] | null
}

export type ShipmentSummary = {
  planned: number
  ready: number
  despatched: number
  qty_booked: number
  /** A sailing that has come and gone with the container still here. */
  past_their_sailing: number
}

// ---------------------------------------- the screen everybody lands on
//
// Every figure comes from one view in the database — the same one management's
// reports read — so the number on the front page and the number in the report
// are one number.

export type DashboardMetrics = {
  active_orders: number
  overdue_orders: number
  total_confirmed_qty: number
  samples_with_buyer: number
  pis_awaiting_approval: number
  budget_remaining_usd: number
  budgets_exhausted: number
  requirements_uncovered: number
  payments_pending: number
  lcs_expiring_soon: number
  orders_awaiting_review: number
  capacity_months_overbooked: number
  low_stock_items: number
}

export type DashboardActivity = {
  id: number
  po_number: string
  buyer: string | null
  /** Null on the first move: an order does not come from anywhere. */
  from_status: string | null
  to_status: string
  tone: string
  changed_by: string | null
  changed_at: string
  remarks: string | null
}

export type DashboardOrderRow = {
  po_id: number
  po_number: string
  buyer: string | null
  style: string | null
  status: string | null
  quantity: number
  delivery_date: string | null
}

export type DashboardPayload = {
  metrics: DashboardMetrics
  /** What actually happened, newest first, read from the workflow history. */
  activity: DashboardActivity[]
  orders: DashboardOrderRow[]
}

// ---------------------------------------- the merchandiser's own working figures
//
// Counted by the database, not by the browser. The order list is paged, and a
// screen that counts the page it was handed reports on fifty orders while
// calling the number a total.

export type MerchandisePipelineRow = {
  stage: string
  /** The module whose people have to act next. */
  owner: string
  owner_key: string
  orders: number
  qty: number
  /** Merchandising raised it, but it is not merchandising's move. */
  waiting_on_somebody_else: boolean
}

export type MerchandiseSummary = {
  open_orders: number
  styles: number
  confirmed_qty: number
  balance_qty: number
  /** Open, and the date they were promised for has gone. */
  past_their_date: number
  due_this_month: number
  waiting_on_others: number
  pipeline: MerchandisePipelineRow[]
  /** Never padded: a short list is shown short. */
  new_orders: PurchaseOrder[]
  due_this_month_orders: PurchaseOrder[]
}

// -------------------------------- what the rest of the building can see
//
// Yarn and the store each have a richer read of their own, with their own
// department's actions beside it. These two answer the plainer questions
// everybody else asks: what is on the shelf, and has anybody bought what my
// order needs. The same rows, not a second copy.

export type StockLotRow = {
  stock_item_id: number
  lot_no: string | null
  material_id: number
  material_code: string | null
  material_name: string | null
  category: string | null
  composition: string | null
  count_or_spec: string | null
  location: string | null
  location_type: string | null
  supplier: string | null
  po_id: number | null
  uom: string | null
  qty_received: number
  qty_issued: number
  qty_reserved: number
  qty_on_hand: number
  /** What another order has not already claimed. */
  qty_available: number
  reorder_level: number | null
  below_reorder: boolean
  last_movement_at: string | null
}

export type SourcingOrderRow = {
  id: number
  order_no: string
  po_id: number
  po_number: string | null
  buyer: string | null
  style_no: string | null
  /** When the garments have to ship, which makes an arrival late or close. */
  order_delivery_date: string | null
  supplier: string | null
  supplier_country: string | null
  item_category: string
  item_name: string | null
  material: string | null
  uom: string | null
  ordered_qty: number
  received_qty: number
  pending_qty: number
  expected_arrival: string | null
  is_overdue: boolean
  status: string
  state: YarnOrderState
}

// ------------------------------------------------------ the master data
//
// The four things everything else points at. A code is unique and cannot be
// renamed; nothing is deleted, only deactivated, because a buyer with orders and
// a material with stock are history somebody may need to read.

// ---------------------------------------------------- the master schedule
//
// The client has planned its year in one workbook for as long as anybody
// remembers, and the people who read it read it by shape: the tabs along the
// bottom, the columns in their order, and the colours above all. These types
// carry the sheet rather than a tidier version of it.

export type ScheduleColumn = {
  key: string
  /** The sheet's own heading, abbreviations and all. */
  head: string
  width: number
  type: "row-number" | "text" | "number" | "date"
}

/** One line of the key every month sheet prints above its rows. */
export type ScheduleHighlight = {
  highlight: string
  meaning: string
  fill_hex: string
  text_hex: string
  is_automatic: boolean | number
  sort_order: number
}

export type ScheduleTab = {
  key: string
  label: string
  /** The colour Excel gives the tab itself, where it has one. */
  tab_hex: string | null
  kind: "comparison" | "summary" | "month" | "capacity"
  rows?: number
}

export type ScheduleTabs = {
  tabs: ScheduleTab[]
  columns: ScheduleColumn[]
  key: ScheduleHighlight[]
  legend: string
}

export type ScheduleRow = {
  po_id: number
  sl: number
  po_number: string | null
  highlight: string | null
  /** A person chose this colour, so the automatic rules leave it alone. */
  highlight_is_manual: boolean
  /** Red lettering on the sheet: read the row before acting on it. */
  awareness: boolean
  schedule_note: string | null
  source_ref: string | null
} & Record<string, string | number | boolean | null>

/** A worked sheet, kept the way a spreadsheet keeps one. */
export type ScheduleSheet = {
  key: string
  rows: number
  cols: number
  cells: Array<{
    row_no: number
    col_no: number
    value_text: string | null
    is_number: boolean | number
    fill_hex: string | null
    text_hex: string | null
    is_bold: boolean | number
    align: string | null
  }>
  merges: Array<{ row_no: number; col_no: number; row_span: number; col_span: number }>
  columns: Array<{ col_no: number; width_px: number }>
}

export type ScheduleMonth = {
  month: string
  label: string
  /** Row 1 of the sheet — the heading it gives itself. */
  title: string | null
  /** Where the data starts on the sheet; rows 1-4 are its own furniture. */
  first_data_row: number
  rows: ScheduleRow[]
  totals: { orders: number; order_qty: number; total_minutes: number }
  /** The blocks the sheet prints beneath its rows. */
  slots: Array<{
    slot_no: number
    slot_label: string | null
    gauge_label: string
    capacity_minutes: number | null
    booked_minutes: number | null
    booked_qty: number | null
  }>
  gauge_stats: Array<{
    gauge_label: string
    measure: string
    value: number | null
  }>
}

export type MasterBuyer = {
  id: number
  buyer_code: string
  buyer_name: string
  country: string | null
  default_currency: string | null
  payment_terms: string | null
  status: string
  /** What would be orphaned if this were ever deleted. */
  order_count: number
  brands: Array<{
    id: number
    brand_code: string | null
    brand_name: string
    is_active: boolean
  }>
}

export type MasterSupplier = {
  id: number
  supplier_code: string
  supplier_name: string
  supplier_type: "Yarn" | "Accessories" | "Both"
  country: string | null
  /** Which decides between a letter of credit and a local transfer. */
  is_foreign: boolean
  address: string | null
  default_currency: string | null
  lead_time_days: number | null
  rating: number | null
  notes: string | null
  status: string
  order_count: number
}

export type MasterStyle = {
  id: number
  style_no: string
  style_name: string
  buyer_id: number
  buyer: string | null
  season: string | null
  season_id: number | null
  gauge: string | null
  gauge_id: number | null
  quality: string | null
  description: string | null
  order_count: number
}

export type MasterMaterial = {
  id: number
  material_code: string
  material_name: string
  category: "Yarn" | "Accessory" | "Fabric" | "Packaging"
  type: string | null
  type_id: number | null
  composition: string | null
  count_or_spec: string | null
  colour: string | null
  colour_id: number | null
  uom: string | null
  uom_id: number
  reorder_level: number | null
  is_active: boolean
  /** Lots counted in this material's unit. Once there is one, the unit is fixed. */
  lot_count: number
}

// --------------------------------------------- what one garment takes
//
// Merchandising asks, Design answers, merchandising decides. Revisions are kept
// rather than overwritten: sourcing buys against these figures, and the sheet
// that was bought against has to stay readable.

export type DesignRequestStatus = "Draft" | "Submitted" | "Approved" | "Rejected"

export type DesignRequestState =
  | "With Design"
  | "Awaiting approval"
  | "Approved"
  | "Sent back"

export type DesignConsumptionLine = {
  id: number
  material_id: number
  material: string | null
  material_code: string | null
  category: string | null
  colour: string | null
  colour_id: number | null
  size: string | null
  size_id: number | null
  uom: string | null
  uom_id: number
  combo_name: string | null
  yarn_colour_name: string | null
  yarn_colour_code: string | null
  yarn_composition: string | null
  quantity_key: string
  weight_to_kg: number | null
  /** The yarn count, as the floor says it: 2/32 Nm, 1/15. */
  yarn_count: string | null
  consumption_per_unit: number
  wastage_pct: number
  /** Generated from the two above. */
  gross_per_unit: number
  /** What the whole order comes to — the figure sourcing buys against. */
  /** Null on a style sheet: the style's orders are totalled where the yarn is ordered. */
  order_total: number | null
  remarks: string | null
}

export type DesignSheetDetails = {
  gauge_ply?: string | null
  yarn_type?: string | null
  size_ratio?: string | null
  sheet_date?: string | null
}

export type DesignYarnBreakdown = {
  po_number: string
  calculation_date: string | null
  quantities: Record<string, number>
  suppliers: Record<string, string>
}

export type DesignRequest = {
  id: number
  /** Null when the sheet was asked for by style, without an order. */
  po_id: number | null
  style_id: number | null
  for: "style" | "order"
  po_number: string | null
  buyer: string | null
  style_no: string | null
  style_name: string | null
  order_qty: number
  delivery_date: string | null
  revision_no: number
  is_current: boolean
  status: DesignRequestStatus
  state: DesignRequestState
  requested_by: string | null
  requested_at: string | null
  prepared_by: string | null
  submitted_at: string | null
  approved_by: string | null
  approved_at: string | null
  rejection_reason: string | null
  remarks: string | null
  sheet_details: DesignSheetDetails | null
  lines: DesignConsumptionLine[]
  /** Present on the detail read: the revisions that came before. */
  history?: Array<{
    id: number
    revision_no: number
    status: DesignRequestStatus
    approved_at: string | null
    remarks: string | null
  }>
}

export type DesignQueueSummary = {
  with_design: number
  sent_back: number
  awaiting_approval: number
  approved: number
}

// -------------------------------------- the ledger and the floor hand-overs
//
// Every balance in the system is the sum of the ledger's entries, so the ledger
// is not a report of the stock — it is the stock. There is no write path.

export type ProductionStageRow = {
  id: number
  code: string
  name: string
  sequence_order: number
}

export type MovementDirection = "in" | "out" | "held"

export type StockMovementRow = {
  id: number
  stock_item_id: number
  lot_no: string | null
  material_code: string | null
  material_name: string | null
  category: string | null
  location: string | null
  movement_type: string
  /** An adjustment carries its sign in the quantity, so this is read. */
  direction: MovementDirection
  quantity: number
  signed_qty: number
  po_id: number | null
  po_number: string | null
  /** The document that caused it, recorded beside it. */
  source_table: string | null
  source_id: number | null
  reverses_movement_id: number | null
  moved_by: string | null
  moved_at: string | null
  remarks: string | null
}

export type LotHistory = {
  stock_item_id: number
  lot_no: string | null
  material_code: string | null
  material_name: string | null
  location: string | null
  qty_on_hand: number
  qty_reserved: number
  qty_available: number
  movements: Array<{
    id: number
    movement_type: string
    direction: MovementDirection
    quantity: number
    signed_qty: number
    /** The running total after this entry, oldest first. */
    balance_after: number
    po_number: string | null
    source_table: string | null
    source_id: number | null
    reverses_movement_id: number | null
    moved_by: string | null
    moved_at: string | null
    remarks: string | null
  }>
}

export type TransferState = "Awaiting count" | "Received" | "Short" | "Disputed"

export type ProductionTransferRow = {
  id: number
  transfer_no: string
  po_id: number
  po_number: string | null
  style_no: string | null
  from_stage: string
  from_stage_id: number | null
  to_stage: string | null
  to_stage_id: number
  transfer_date: string | null
  transferred_qty: number
  /** Null until the receiving floor has counted. */
  received_qty: number | null
  /** Generated: a floor cannot declare that nothing is missing. */
  discrepancy_qty: number
  status: "Sent" | "Received" | "Disputed"
  state: TransferState
  transferred_by: string | null
  received_by: string | null
  remarks: string | null
}

export type TransferSummary = {
  awaiting_count: number
  disputed: number
  qty_in_flight: number
  qty_disputed: number
}

// ------------------------------------------------------- the notifications
//
// Every alert is written by a database trigger at the moment the thing it
// reports actually happened, so an alert and the fact behind it cannot
// disagree. Nothing on the client raises one.

export type NotificationTone = "info" | "success" | "warning" | "danger"

export type AppNotification = {
  id: number
  title: string
  message: string
  type: NotificationTone
  category: string | null
  entity_type: string | null
  entity_id: number | null
  /** Where clicking it should go; null where the alert is its own story. */
  link_url: string | null
  is_read: boolean
  read_at: string | null
  created_at: string | null
  /** Addressed to a role — somebody else may answer it first. */
  to_role: boolean
}

export type NotificationCount = {
  unread: number
  /** What is actually wrong, as opposed to what merely happened. */
  urgent: number
  by_category: Record<string, number>
}

export type NotificationRule = {
  id: number
  /** The trigger's handle on the rule, and therefore not editable. */
  event_key: string
  event_name: string
  notify_role_id: number | null
  notify_role: string | null
  notify_creator: boolean
  notification_type: NotificationTone
  threshold_value: number | null
  is_active: boolean
  description: string | null
  company_id: number | null
}

// ---------------------------------------------- the shape of a buyer's order
//
// What a colour x size grid has no room for. None of it replaces the order:
// po_items still holds the grid, the header still holds the total, and
// everything here hangs off one or the other.

export type PartyRoleType =
  | "customer"
  | "ship_to"
  | "bill_to"
  | "vendor"
  | "factory"
  | "agent"
  | "purchaser"

export type PartyRecord = {
  id: number
  party_code: string | null
  party_name: string
  party_type: string
  buyer_id: number | null
  contact_person: string | null
  phone: string | null
  email: string | null
  address: string | null
  country: string | null
  country_code: string | null
}

export type PoExternalReference = {
  id: number
  ref_type: string
  ref_value: string
  ref_label: string | null
  /** The number that gets printed. At most one. */
  is_primary: boolean
}

export type PoPartyRole = {
  id: number
  role_type: PartyRoleType
  party_id: number
  party_name: string | null
  party_code: string | null
  address: string | null
  country: string | null
  contact_person: string | null
  /** Set only where the role differs from the header's. */
  po_item_id: number | null
  distribution_id: number | null
}

export type PoDistribution = {
  id: number
  country_code: string | null
  country_name: string | null
  assortment_code: string | null
  colourway: string | null
  colour: string | null
  ship_to: string | null
  ship_to_party_id: number | null
  distribution_qty: number
  port_of_loading: string | null
  transport_mode: "Sea" | "Air" | "Road" | "Courier" | "Rail" | null
  cargo_closing_date: string | null
  cancel_date: string | null
  delivery_date: string | null
  remarks: string | null
}

export type PoPackingRow = {
  id: number
  distribution_id: number | null
  po_item_id: number | null
  box_no: string | null
  carton_no: string | null
  pack_type: "solid" | "assorted" | "prepack" | "bundle" | null
  colour: string | null
  size: string | null
  ean_code: string | null
  qty_per_box: number
  box_count: number | null
  /** Generated from the pieces per box and the number of boxes. */
  total_qty: number
  packs_per_bundle: number | null
  net_weight_kg: number | null
  gross_weight_kg: number | null
  carton_dimensions: string | null
}

export type PoLinePrice = {
  id: number
  po_item_id: number
  price_type: string
  amount: number
  currency_code: string
  is_total: boolean
}

export type PoLineCode = {
  id: number
  po_item_id: number
  code_type: string
  code_value: string
}

export type PoStructure = {
  po_id: number
  po_number: string | null
  references: PoExternalReference[]
  parties: PoPartyRole[]
  distributions: PoDistribution[]
  packing: PoPackingRow[]
  line_prices: PoLinePrice[]
  line_codes: PoLineCode[]
  /**
   * Where the document disagrees with itself.
   *
   * A gap is null where the buyer does not use that part at all — reporting
   * one would cry wolf on every order in the system.
   */
  totals: {
    ordered_qty: number
    distributed_qty: number
    packed_qty: number
    distribution_gap: number | null
    packing_gap: number | null
  }
}

// --------------------------------------------------------------- the store
//
// Accessories and trims. Two figures here are the database's and must never be
// recomputed in the browser: a requisition line's pending_qty, and an order
// snapshot's stock_balance.

export type StoreReceiptStatus =
  | "Received"
  | "Under Inspection"
  | "Accepted"
  | "Partially Accepted"
  | "Rejected"

export type StoreReceiptLine = {
  id: number
  material_id: number
  material: string | null
  material_code: string | null
  uom: string | null
  received_qty: number
  accepted_qty: number
  rejected_qty: number
  /** What nobody has decided about yet. */
  undecided_qty: number
  stock_item_id: number | null
  remarks: string | null
}

export type StoreReceipt = {
  id: number
  receipt_no: string
  po_id: number
  po_number: string | null
  supplier: string | null
  challan_no: string | null
  batch_number: string | null
  receive_date: string | null
  location: string | null
  status: StoreReceiptStatus
  received_qty: number
  accepted_qty: number
  rejected_qty: number
  created_by: string | null
  remarks: string | null
  lines: StoreReceiptLine[]
}

export type StoreInspectionRow = {
  id: number
  receipt_id: number
  receipt_no: string | null
  challan_no: string | null
  po_number: string | null
  supplier: string | null
  line_id: number | null
  material: string | null
  material_code: string | null
  uom: string | null
  received_qty: number
  /** Each look is its own attempt; the first is what the supplier was told. */
  attempt_no: number
  inspection_status: "Pending" | "Received" | "Inspected" | "Approved" | "Partially Approved" | "Rejected"
  accepted_qty: number
  rejected_qty: number
  rejection_reason: string | null
  inspected_by: string | null
  inspected_at: string | null
  remarks: string | null
}

export type StoreRequisitionLine = {
  id: number
  material_id: number
  material: string | null
  material_code: string | null
  uom: string | null
  requested_qty: number
  issued_qty: number
  /** Generated: what the floor is still waiting for. */
  pending_qty: number
}

export type StoreRequisitionRow = {
  id: number
  requisition_no: string
  po_id: number
  po_number: string | null
  buyer: string | null
  requesting_stage: "Knitting" | "Linking" | "Finishing" | "Packing"
  required_by_date: string | null
  status: "Pending" | "Approved" | "Partially Issued" | "Issued" | "Rejected" | "Cancelled"
  requested_by: string | null
  requested_at: string | null
  approved_at: string | null
  lines: StoreRequisitionLine[]
  remarks: string | null
}

export type StoreIssueRow = {
  id: number
  issue_no: string
  requisition_id: number | null
  requisition_no: string | null
  po_id: number
  po_number: string | null
  to_stage: string
  issue_date: string | null
  issued_by: string | null
  received_by_name: string | null
  status: string
  total_qty: number
  lines: Array<{
    id: number
    stock_item_id: number
    requisition_line_id: number | null
    lot_no: string | null
    material: string | null
    issued_qty: number
    movement_id: number | null
  }>
  remarks: string | null
}

export type StoreOrderSnapshot = {
  po_id: number
  po_number: string | null
  buyer: string | null
  style_no: string | null
  supplier: string | null
  eta: string | null
  delivery_date: string | null
  inspection_status: string
  inspection_date: string | null
  received_qty: number
  issued_qty: number
  /** Generated from the two above; nobody types a balance. */
  stock_balance: number
  remarks: string | null
  updated_at: string | null
}

export type StoreStockRow = {
  stock_item_id: number
  lot_no: string | null
  material_id: number
  material_code: string | null
  material_name: string | null
  category: string | null
  location_code: string | null
  location_name: string | null
  supplier: string | null
  po_id: number | null
  uom: string | null
  qty_received: number
  qty_issued: number
  qty_reserved: number
  qty_on_hand: number
  qty_available: number
  reorder_level: number | null
  below_reorder: boolean
  last_movement_at: string | null
}

export type StoreDashboard = {
  receipts_awaiting_inspection: number
  lines_awaiting_inspection: number
  requisitions_pending: number
  requisitions_part_issued: number
  requisitions_overdue: number
  rejected_lines: number
  stock_lines: number
  stock_qty: number
  available_qty: number
  orders_tracked: number
}

// ---------------------------------------------------------------- the yarn
//
// One chain, read from either end: merchandising asks whether an order's yarn
// can be covered, and the floor eventually receives it. Two figures in here are
// generated by the database and must never be recomputed in the browser —
// a request's shortfall_qty, and an order's pending_qty.

export type YarnRequestStatus =
  | "Pending"
  | "Checking"
  | "Available"
  | "Not Available"
  | "Ordered"
  | "Receiving"
  | "Fulfilled"
  | "Cancelled"

export type YarnCheckRequest = {
  id: number
  request_no: string | null
  po_id: number
  po_number: string | null
  buyer: string | null
  material_id: number | null
  material: string | null
  yarn_composition: string
  colour: string | null
  uom: string | null
  required_qty: number
  available_qty: number
  /** Generated: what actually has to be bought. */
  shortfall_qty: number
  required_by_date: string | null
  status: YarnRequestStatus
  quotation_count: number | null
  requested_by: string | null
  requested_at: string | null
  checked_by: string | null
  checked_at: string | null
  remarks: string | null
}

export type YarnQuotation = {
  id: number
  request_id: number
  supplier_id: number
  supplier: string | null
  item_category: string
  item_description: string
  quoted_qty: number
  unit_price: number
  currency_code: string
  quoted_value: number
  lead_time_days: number | null
  valid_until: string | null
  status: "Received" | "Shortlisted" | "Selected" | "Rejected" | "Expired"
  decided_at: string | null
  remarks: string | null
}

export type YarnCheckRequestDetail = YarnCheckRequest & {
  quotations: YarnQuotation[]
  supplier_orders: Array<{
    id: number
    order_no: string
    status: string
    ordered_qty: number
    received_qty: number
  }>
}

export type YarnOrderState =
  | "Draft"
  | "Ordered"
  | "In Transit"
  | "Part Received"
  | "Received"
  | "Overdue"
  | "Cancelled"

export type YarnSupplierOrder = {
  id: number
  order_no: string
  po_id: number
  po_number: string | null
  supplier_id: number
  supplier: string | null
  item_category: string
  item_name: string | null
  yarn_type: string
  material: string | null
  colour: string | null
  uom: string | null
  ordered_qty: number
  /** A running total the batch trigger keeps. */
  received_qty: number
  pending_qty: number
  unit_price: number | null
  currency_code: string
  order_value: number | null
  ordered_at: string | null
  expected_arrival: string | null
  delivery_date: string | null
  is_overdue: boolean
  status: string
  state: YarnOrderState
  batch_count: number | null
  remarks: string | null
}

export type YarnBatchInspection = {
  id: number
  attempt_no: number
  verdict: "Accepted" | "Partially Accepted" | "Rejected" | "Hold"
  accepted_qty: number
  rejected_qty: number
  rejection_reason: string | null
  inspected_by: string | null
  inspected_at: string | null
}

export type YarnDeliveryBatch = {
  id: number
  supplier_order_id: number
  order_no: string | null
  supplier: string | null
  item_name: string | null
  po_id: number
  po_number: string | null
  batch_number: string
  challan_no: string | null
  quantity: number
  accepted_qty: number
  rejected_qty: number
  undecided_qty: number
  uom: string | null
  delivery_date: string | null
  inspection_status:
    | "Pending"
    | "Received"
    | "Inspected"
    | "Accepted"
    | "Partially Accepted"
    | "Rejected"
  stock_item_id: number | null
  remarks: string | null
  inspections: YarnBatchInspection[] | null
}

export type YarnSupplierOrderDetail = YarnSupplierOrder & {
  request_no: string | null
  batches: YarnDeliveryBatch[]
}

export type SwatchCard = {
  id: number
  swatch_no: string
  po_id: number
  po_number: string | null
  buyer: string | null
  supplier_order_id: number | null
  order_no: string | null
  batch_id: number | null
  batch_number: string | null
  colour: string | null
  submitted_at: string | null
  approval_status: "Pending" | "Approved" | "Rejected" | "Resubmit"
  approved_by: string | null
  approved_at: string | null
  rejection_reason: string | null
  test_report_count: number | null
  remarks: string | null
}

export type YarnTestParameter = {
  id: number
  parameter_name: string
  /** A string: the lab reports "2/28" as readily as "18.4". */
  measured_value: string
  tolerance_min: number | null
  tolerance_max: number | null
  result: "Pass" | "Fail"
}

export type YarnTestReport = {
  id: number
  report_no: string | null
  batch_id: number | null
  batch_number: string | null
  order_no: string | null
  swatch_id: number | null
  swatch_no: string | null
  test_category: string
  overall_result: "Pass" | "Fail" | "Conditional Pass"
  tested_by: string | null
  tested_at: string | null
  remarks: string | null
  parameters: YarnTestParameter[] | null
}

export type YarnInventoryRow = Record<string, string | number | null>
export type SupplierPerformanceRow = Record<string, string | number | null>

export type IssuableLot = {
  stock_item_id: number
  lot_no: string | null
  material_code: string | null
  material_name: string | null
  location_code: string | null
  qty_available: number
  /** "No Card" is not the same answer as a card that says no. */
  shade: "No Card" | "Approved" | "Pending" | "Rejected" | "Resubmit"
  issuable: boolean
}

export type YarnIssue = {
  id: number
  issue_no: string
  po_id: number
  po_number: string | null
  to_location: string | null
  issue_date: string | null
  issued_by: string | null
  received_by_name: string | null
  status: string
  total_qty: number
  lines: Array<{
    id: number
    stock_item_id: number
    lot_no: string | null
    material: string | null
    issued_qty: number
    movement_id: number | null
  }>
  remarks: string | null
}

/** One order's edits typed on My PO and not yet sent to the GM. */
export type MyPendingOrder = {
  po_id: number
  po_number: string
  style_no: string
  /** Deleted on My PO: sending asks the GM to take it off the schedule. */
  remove: boolean
  cells: { column: string; head: string; was: string | null; now: string | null }[]
}

export type MyPendingEdits = { orders: MyPendingOrder[]; new_rows: number }

export type YarnDashboard = {
  open_requests: number
  requests_short: number
  live_orders: number
  overdue_orders: number
  ordered_qty: number
  pending_qty: number
  batches_awaiting_inspection: number
  swatches_with_buyer: number
  swatches_rejected: number
  failed_tests: number
  stock_lines: number
  low_stock_lines: number
}

// ------------------------------------------------------------ the capacity
//
// A machine serves one gauge and cannot be re-pointed, so capacity is a pool
// per unit, gauge and month rather than one heap of minutes. available, free
// and utilisation are generated by the database; free may be negative, which is
// the honest answer for a month promised time it does not have.

export type CapacityLoad = "Empty" | "Open" | "Tight" | "Full" | "Overbooked"

export type CapacityPoolRow = {
  id: number
  month: string | null
  unit: string | null
  unit_id: number
  gauge: string | null
  gauge_id: number
  stage: string | null
  machine_count: number
  working_days: number
  shifts_per_day: number
  minutes_per_shift: number
  efficiency_pct: number
  total_minutes: number
  /** After efficiency: what can honestly be promised. */
  available_minutes: number
  booked_minutes: number
  /** Negative where the month is overbooked. */
  free_minutes: number
  utilisation_pct: number
  load: CapacityLoad
  holding_count: number | null
  remarks: string | null
}

export type CapacityAllocationRow = {
  id: number
  po_id: number | null
  po_number: string | null
  booking_id: number | null
  style_no: string | null
  allocated_qty: number
  /** The figure the booking was worked out with, kept on the row. */
  sam_minutes: number
  allocated_minutes: number
  consumed_minutes: number
  planned_start_date: string | null
  planned_end_date: string | null
  status: string
  holding: boolean
  booked_by: string | null
  remarks: string | null
}

export type CapacityPoolDetail = CapacityPoolRow & {
  allocations: CapacityAllocationRow[]
}

export type CapacityTotals = {
  months_planned: number
  available_minutes: number
  booked_minutes: number
  free_minutes: number
  load: Record<CapacityLoad, number>
  overbooked_months: number
  machines: number
}

export type MachineRow = {
  id: number
  code: string
  name: string | null
  gauge: string | null
  gauge_id: number
  unit: string | null
  unit_id: number
  brand: string | null
  status: string
  daily_minutes: number
  efficiency_pct: number
}

export type StandardMinutesRow = {
  id: number
  style_id: number
  style_no: string | null
  stage: string | null
  sam_minutes: number
  version_no: number
  measured_at: string | null
}

// ------------------------------------------------------------- the quality
//
// One register across incoming material, the floors and pre-shipment. The
// verdict is never sent: an inspector records counts and findings, and the
// database decides what they mean against the checkpoint's limits. The three
// severity counts and the defect rate are the same — kept by a trigger and a
// generated column, read here and never written.

export type InspectionStage =
  | "Yarn Receipt"
  | "Accessory Receipt"
  | "In-Line"
  | "End-Line"
  | "Final"
  | "Pre-Shipment"

export type InspectionSubject =
  | "yarn_batch"
  | "accessory_receipt"
  | "production_output"
  | "shipment"

export type Verdict = "Pending" | "Passed" | "Passed With Rework" | "Failed" | "On Hold"

export type InspectionRow = {
  id: number
  inspection_no: string
  stage: InspectionStage
  subject_type: InspectionSubject
  po_id: number | null
  po_number: string | null
  floor: string | null
  checkpoint: string | null
  lot_qty: number
  inspected_qty: number
  passed_qty: number
  rejected_qty: number
  rework_qty: number
  critical_count: number
  major_count: number
  minor_count: number
  defect_rate_pct: number
  verdict: Verdict
  aql_result: "Within AQL" | "Exceeds AQL" | "Not Applicable"
  attempt_no: number
  defect_count: number | null
  inspected_by: string | null
  inspected_at: string | null
  /** Set only where a failed lot was released anyway, and by whom. */
  conceded_by: string | null
  conceded_at: string | null
}

export type InspectionDefectRow = {
  id: number
  defect_type_id: number
  code: string | null
  name: string | null
  category: string | null
  severity: "Critical" | "Major" | "Minor"
  quantity: number
  location: string | null
  colour: string | null
  /** The floor the fault is attributed to, not the one that found it. */
  responsible_stage: string | null
  action_taken: string | null
  remarks: string | null
}

export type InspectionDetail = InspectionRow & {
  remarks: string | null
  rejection_reason: string | null
  aql_major_pct: number | null
  aql_minor_pct: number | null
  supersedes: { id: number; inspection_no: string; verdict: Verdict } | null
  defects: InspectionDefectRow[]
}

export type QualityTotals = {
  inspections: number
  pending: number
  passed: number
  passed_with_rework: number
  failed: number
  defect_rate_pct: number
  critical_defects: number
  /** Failures nobody has cleared — each one blocks a shipment. */
  standing_failures: number
}

export type DefectAnalysisRow = {
  code: string | null
  name: string | null
  category: string | null
  severity: "Critical" | "Major" | "Minor"
  responsible_stage: string | null
  quantity: number
  occurrences: number
}

export type QualityReference = {
  defect_types: Array<{
    id: number
    code: string
    name: string
    category: string
    severity: "Critical" | "Major" | "Minor"
  }>
  checkpoints: Array<{
    id: number
    code: string
    name: string
    stage: InspectionStage
    aql_major_pct: string | number | null
    aql_minor_pct: string | number | null
    is_mandatory: boolean | number
  }>
}

export type InspectionDefectPayload = {
  defect_type_id: number
  defect_qty: number
  location?: string | null
  colour_id?: number | null
  size_id?: number | null
  responsible_stage_id?: number | null
  action_taken?: string | null
  remarks?: string | null
}

// ------------------------------------------------------------- the floors
//
// Knitting, linking and finishing keep the same four records — the plan, the
// day's work, what was asked of the store and what the store gave — and differ
// only by the stage they are filtered on. So these are one set of types and one
// set of hooks, taking the stage as an argument, exactly as the API does.

export type ProductionStage = "Knitting" | "Linking" | "Finishing" | "Packing"

export type ProductionPlanRow = {
  plan_id: number
  po_id: number
  po_number: string | null
  stage: ProductionStage | null
  unit_id: number | null
  planned_qty: number
  /** Both kept by the database from the progress recorded against the plan. */
  produced_qty: number
  completion_pct: number
  planned_start_date: string | null
  planned_end_date: string | null
  actual_start_date: string | null
  actual_end_date: string | null
  machine_allocation: string | null
  status: string
  remarks: string | null
}

export type ProductionProgressRow = {
  progress_id: number
  po_id: number
  plan_id: number | null
  stage: ProductionStage | null
  production_date: string | null
  shift: string
  produced_qty: number
  rejected_qty: number
  rework_qty: number
  /** Produced less rejected. Generated by the database, never sent. */
  good_qty: number
  manpower_count: number | null
  machine_hours: number | null
  remarks: string | null
}

export type FloorRequisitionRow = {
  requisition_id: number
  requisition_no: string
  po_id: number | null
  po_number: string | null
  requested_by: string | null
  line_count: number | null
  stage: ProductionStage
  required_by_date: string | null
  status: string
  requested_at: string | null
  remarks: string | null
}

export type FloorIssueRow = {
  issue_id: number
  issue_no: string
  requisition_id: number | null
  requisition_no: string | null
  po_id: number | null
  po_number: string | null
  line_count: number | null
  stage: ProductionStage
  issue_date: string | null
  received_by_name: string | null
  status: string
  remarks: string | null
}

// ----------------------------------------------------------- the commercial
//
// What happens after the price is approved: money out under a letter of credit
// or by transfer, and goods in against the invoice. Two figures here are never
// sent back to the server — a credit's utilised amount follows its payments,
// and a budget's spend follows the release of one.

export type LcStatus =
  | "Applied"
  | "Issued"
  | "Amended"
  | "Partially Utilised"
  | "Fully Utilised"
  | "Expired"
  | "Closed"
  | "Cancelled"

export type LcExpiryFlag = "Open" | "Expiring Soon" | "Expired" | "Closed" | "No Date"

export type LetterOfCreditRow = {
  id: number
  lc_number: string
  supplier: string | null
  supplier_id: number
  issuing_bank: string | null
  lc_type: "Sight" | "Usance" | "Deferred" | "Revolving"
  currency: string
  lc_amount: number
  /** What the bank first issued. Never moves; amendments move lc_amount. */
  original_amount: number
  utilised: number
  available: number
  issue_date: string | null
  expiry_date: string | null
  latest_shipment_date: string | null
  status: LcStatus
  expiry_flag: LcExpiryFlag
  amendment_count: number
  payment_count: number | null
}

export type LcAmendmentRow = {
  id: number
  amendment_no: number
  type: string
  date: string | null
  previous_amount: number | null
  new_amount: number | null
  previous_expiry: string | null
  new_expiry: string | null
  previous_shipment_date: string | null
  new_shipment_date: string | null
  reason: string
  bank_charge: number | null
  status: "Applied" | "Accepted" | "Rejected"
  requested_by: string | null
}

export type LetterOfCreditDetail = LetterOfCreditRow & {
  advising_bank: string | null
  account: string | null
  tolerance_pct: number
  tenor_days: number | null
  incoterm: string | null
  port_of_loading: string | null
  port_of_discharge: string | null
  application_date: string | null
  remarks: string | null
  created_by: string | null
  invoices: Array<{
    pi_id: number
    pi_no: string
    amount: number
    currency: string
    status: string
    covered_amount: number
  }>
  amendments: LcAmendmentRow[]
  payments: Array<{
    id: number
    payment_no: string
    instalment_no: number
    amount: number
    currency: string
    status: string
    payment_date: string | null
    paid_by: string | null
  }>
}

export type PaymentStatus = "Planned" | "Initiated" | "Paid" | "Failed" | "Cancelled"

export type SupplierPaymentRow = {
  id: number
  payment_no: string
  pi_id: number
  pi_no: string | null
  supplier: string | null
  method: "LC" | "RTGS" | "TT" | "Cash"
  type: "Advance" | "Partial" | "Balance" | "Full"
  instalment_no: number
  lc_id: number | null
  lc_number: string | null
  bank: string | null
  bank_ref_no: string | null
  currency: string
  amount: number
  fx_rate_used: number | null
  /** What the budget is charged. Null means no rate was on file. */
  amount_usd: number | null
  bank_charge: number | null
  payment_date: string | null
  value_date: string | null
  status: PaymentStatus
  paid_by: string | null
  remarks: string | null
}

/** One invoice's money position: what is owed, planned and paid. */
export type PaymentPipelineRow = {
  pi_id: number
  pi_no: string
  supplier: string | null
  method: "LC" | "RTGS"
  style_no: string | null
  currency: string
  invoice_amount: number
  paid: number
  planned: number
  outstanding: number
  status: string
  expected_delivery: string | null
}

export type GoodsReceiptRow = {
  id: number
  receipt_no: string
  pi_id: number
  pi_no: string | null
  supplier: string | null
  delivery_no: number
  challan_no: string | null
  bl_awb_no: string | null
  receive_date: string | null
  location: string | null
  status: string
  is_final_delivery: boolean
  line_count: number | null
  received_by: string | null
}

export type GoodsReceiptDetail = GoodsReceiptRow & {
  invoice_no: string | null
  remarks: string | null
  lines: Array<{
    id: number
    pi_line_id: number | null
    requirement_id: number | null
    material: string | null
    material_code: string | null
    uom: string | null
    lot_no: string | null
    received_qty: number
    accepted_qty: number
    rejected_qty: number
    stock_item_id: number | null
    movement_id: number | null
    remarks: string | null
  }>
}

/**
 * The export file for one shipment.
 *
 * The selling half: documents out, proceeds back. days_awaiting_proceeds is the
 * clock a commercial user watches — it starts when the documents reach the bank
 * and stops the day the money lands, which is why it goes null on realisation
 * rather than to zero.
 */
export type ExportStatus =
  | "Draft"
  | "Documents Prepared"
  | "Submitted To Bank"
  | "Negotiated"
  | "Realised"
  | "Discrepant"
  | "Cancelled"

export type ExportRow = {
  id: number
  shipment_id: number
  shipment_no: string | null
  buyer: string | null
  mode: string | null
  shipped_on: string | null
  invoice_value: number | null
  export_invoice_no: string | null
  export_lc_no: string | null
  bl_awb_no: string | null
  bank: string | null
  currency: string | null
  doc_submission_date: string | null
  negotiation_date: string | null
  realisation_date: string | null
  realised_amount: number | null
  status: ExportStatus
  days_awaiting_proceeds: number | null
  handled_by: string | null
}

export type ExportDetail = ExportRow & {
  packing_list_no: string | null
  coo_no: string | null
  gsp_no: string | null
  exp_form_no: string | null
  customs_ref: string | null
  bank_id: number | null
  remarks: string | null
  /** Invoiced less realised: what the bank kept, or what went missing. */
  shortfall: number | null
}

/** A shipment that has gone out with no export file opened for it. */
export type UndocumentedShipment = {
  shipment_id: number
  shipment_no: string
  buyer: string | null
  mode: string | null
  shipped_on: string | null
  invoice_no: string | null
  invoice_value: number | null
  currency: string | null
  days_since_shipment: number | null
}

// ------------------------------------------------------------- the sourcing
//
// What an order needs, what stock covers, and what is left to buy. The four
// figures are the server's: required comes from the consumption sheet, covered
// from the stock allocations, ordered from the approved invoice lines, and
// shortfall and uncovered are generated from those. None is added up here.

export type SourcingFlag = "Covered" | "On Track" | "Due Soon" | "Overdue" | "No Date"

export type RequirementStatus =
  | "Draft"
  | "Stock Checked"
  | "Covered By Stock"
  | "Sourcing"
  | "Partially Ordered"
  | "Fully Ordered"
  | "Received"
  | "Cancelled"

export type RequirementRow = {
  id: number
  requirement_no: string | null
  stage: BudgetStage
  po_id: number | null
  po_number: string | null
  sample_round_id: number | null
  sample_round: number | null
  style_id: number
  style_no: string | null
  buyer: string | null
  material_id: number
  material: string | null
  material_code: string | null
  colour: string | null
  uom: string | null
  order_qty: number
  gross_per_unit: number
  required_qty: number
  stock_covered_qty: number
  shortfall_qty: number
  ordered_qty: number
  received_qty: number
  uncovered_qty: number
  required_by_date: string | null
  stock_checked_at: string | null
  status: RequirementStatus
  sourcing_flag: SourcingFlag
  remarks: string | null
}

export type RequirementDetail = RequirementRow & {
  consumption_version: number | null
  allocations: Array<{
    id: number
    lot_no: string | null
    location: string | null
    quantity: number
    reservation_id: number | null
    allocated_by: string | null
    allocated_at: string | null
  }>
  invoice_lines: Array<{
    pi_id: number
    pi_no: string | null
    supplier: string | null
    status: string | null
    currency: string | null
    quantity: number
    unit_price: number
    line_amount: number
    received_qty: number
  }>
}

export type RequirementTotals = {
  requirement_count: number
  awaiting_stock_check: number
  to_be_sourced: number
  covered_by_stock: number
  flags: Record<SourcingFlag, number>
}

/** A lot a requirement could be covered from, and what is left of it. */
export type StockLot = {
  stock_item_id: number
  lot_no: string
  location: string | null
  location_code: string | null
  supplier: string | null
  uom: string | null
  qty_on_hand: number
  qty_reserved: number
  qty_available: number
  first_received_at: string | null
}

export type RequirementStock = {
  required_qty: number
  stock_covered_qty: number
  outstanding_qty: number
  uom: string | null
  lots: StockLot[]
}

export type SupplierPiPayload = {
  supplier_id: number
  currency_code: string
  total_amount: number
  supplier_pi_ref?: string | null
  buyer_id?: number | null
  style_id?: number | null
  po_id?: number | null
  sourcing_stage?: BudgetStage
  pi_date?: string | null
  valid_until?: string | null
  expected_delivery?: string | null
  payment_terms?: string | null
  delivery_terms?: string | null
  remarks?: string | null
  lines?: SupplierPiLinePayload[]
}

type AllowedTransition = {
  status_code: string
  status_label: string
  requires_remark: boolean
  required_role: string | null
}

const wait = (duration = 350) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, duration)
  })

/**
 * Run a real request and return it in the shape RTK Query expects.
 *
 * Failures come back as the API's own error contract - a code to branch on
 * and a message a person can read - rather than as a thrown axios error, so
 * a screen can show what the server actually said. A refused order explains
 * itself instead of becoming "Request failed with status code 422".
 */
async function request<T>(run: () => Promise<{ data: T }>) {
  try {
    return { data: (await run()).data }
  } catch (error) {
    const apiError = toApiError(error)
    return { error: { status: apiError.code, data: apiError } }
  }
}

/**
 * The API's idea of the signed-in person, as this interface holds it.
 *
 * Shared by signing in and by the refresh on every load, so a permission the
 * administrator changed reaches the menu without anybody signing out — which is
 * the whole point of having a screen to change them on.
 */
function toSessionUser(user: ApiSessionUser): User {
  return {
    id: String(user.user_id),
    name: user.full_name,
    email: user.email,
    role: user.role.code,
    department: user.department ?? "",
    avatar: user.avatar_url ?? "",
    // The API returns {module: {read, write}}, and both halves matter: which
    // modules to show, and which of those offer a button that will not be
    // refused. Filtered rather than cast — a module the server knows about and
    // this build does not should be ignored, not smuggled through.
    permissions: Object.keys(user.permissions ?? {}).filter(
      (key): key is AppModuleKey => (appModuleKeys as readonly string[]).includes(key)
    ),
    writable: Object.entries(user.permissions ?? {})
      .filter(([, grant]) => grant.write)
      .map(([key]) => key)
      .filter((key): key is AppModuleKey =>
        (appModuleKeys as readonly string[]).includes(key)
      ),
    companies: (user.companies ?? []).map((company: ApiCompany) => ({
      id: company.company_id,
      code: company.code,
      name: company.name,
      isDefault: company.is_default,
      isActing: company.is_acting,
    })),
    actingCompanyId: user.acting_company_id ?? null,
    mustChangePassword: Boolean(user.must_change_password),
    screens: Array.isArray(user.screens) ? user.screens : undefined,
  }
}

export const linkinApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    login: builder.mutation<Session, LoginPayload>({
      async queryFn(credentials) {
        return request(async () => {
          const response = await api.post("/auth/login", {
            email: credentials.email,
            password: credentials.password,
          })

          const payload = response.data.data
          const user = payload.user

          const session: Session = {
            accessToken: payload.access_token,
            refreshToken: payload.refresh_token,
            expiresAt: payload.expires_at,
            user: toSessionUser(user),
          }

          // Stored before the caller sees it, so the very next request already
          // carries the token.
          saveSession(session)

          return { data: session }
        })
      },
    }),
    logout: builder.mutation<{ signedOut: boolean }, void>({
      async queryFn() {
        try {
          await api.post("/auth/logout")
        } catch {
          // A token the server has already forgotten is still a signed-out
          // user as far as this device is concerned.
        }

        clearSession()

        return { data: { signedOut: true } }
      },
    }),
    // The person as they stand in the company switched to.
    switchCompany: builder.mutation<User, number>({
      async queryFn(companyId) {
        return request(async () => {
          const response = await api.post("/auth/switch-company", {
            company_id: companyId,
          })
          return { data: toSessionUser(response.data.data) }
        })
      },
      // Every list is the acting company's, so all of them are read again —
      // and Auth, so the session learns which company it is in now.
      invalidatesTags: [
        "Auth", "Admin", "Dashboard", "Merchandise", "PoDocument", "Sample", "Budget", "SupplierPi",
        "Requirement", "Commercial", "Yarn", "Store", "Production", "Quality", "Capacity", "PreBooking",
        "Reports", "Shipment", "Masters", "MasterSchedule", "Design", "Stock", "Notifications",
      ],
    }),
    forgotPassword: builder.mutation<{ message: string }, ForgotPasswordPayload>({
      async queryFn(payload) {
        await wait()

        return {
          data: {
            message: `Password reset instructions sent to ${payload.email}.`,
          },
        }
      },
    }),
    resetPassword: builder.mutation<{ message: string }, ResetPasswordPayload>({
      async queryFn(payload) {
        await wait()

        if (payload.password !== payload.confirmPassword) {
          return {
            error: {
              status: 400,
              data: { message: "Passwords do not match." },
            },
          }
        }

        return {
          data: {
            message: "Password reset successful. You can log in now.",
          },
        }
      },
    }),
    /**
     * Who the server says this person is now.
     *
     * Called on every load. Without it the permissions in browser storage are
     * whatever they were when the person last signed in, which is why a module
     * added to their role never appeared in the menu.
     */
    getMe: builder.query<Session | null, void>({
      async queryFn() {
        const stored = loadSession()

        if (!stored) {
          return { data: null }
        }

        return request(async () => {
          const response = await api.get("/auth/me")
          const refreshed: Session = {
            ...stored,
            user: toSessionUser(response.data.data),
          }

          saveSession(refreshed)

          return { data: refreshed }
        })
      },
      providesTags: ["Auth"],
    }),
    changeOwnPassword: builder.mutation<
      { mustChangePassword: boolean },
      { currentPassword: string; password: string }
    >({
      async queryFn(payload) {
        return request(async () => {
          const response = await api.post("/auth/change-password", {
            current_password: payload.currentPassword,
            password: payload.password,
            password_confirmation: payload.password,
          })

          const user = response.data.data

          // Every other session was just dropped; this one survives, so the
          // stored session only needs the flag cleared.
          const stored = loadSession()

          if (stored) {
            saveSession({
              ...stored,
              user: {
                ...stored.user,
                mustChangePassword: Boolean(user.must_change_password),
              },
            })
          }

          return { data: { mustChangePassword: Boolean(user.must_change_password) } }
        })
      },
      invalidatesTags: ["Auth"],
    }),
    /**
     * The front page.
     *
     * No module is required to read it: a dashboard everybody has is the point
     * of having one, and each figure is a count rather than a record.
     */
    getExecutiveDashboard: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/dashboard")
          return { data: response.data.data as DashboardPayload }
        })
      },
      providesTags: ["Dashboard"],
    }),
    getMerchandiseOrders: builder.query({
      queryFn: async (options?: { search?: string; withMaterials?: boolean }) => {
        return request(async () => {
          // Every order, a thousand at a time. A list that stopped at the first
          // two hundred hid every order behind them — searched for, and not there.
          const orders: ApiPurchaseOrder[] = []

          for (let page = 1; ; page += 1) {
            const response = await api.get("/orders", {
              params: {
                per_page: 1000,
                page,
                ...(options?.search ? { search: options.search } : {}),
                // The yarn and accessories columns. Asked for, because they cost
                // the server five extra queries and most callers do not draw them.
                ...(options?.withMaterials ? { with_materials: 1 } : {}),
              },
              timeout: 120000,
            })

            orders.push(...(response.data.data as ApiPurchaseOrder[]))

            const lastPage = Number(response.data.meta?.last_page ?? 1)
            if (page >= lastPage) break
          }

          return { data: orders.map(toPurchaseOrder) }
        })
      },
      providesTags: ["Merchandise"],
    }),
    createMerchandiseOrder: builder.mutation({
      async queryFn(payload: CreateOrderRequest) {
        return request(async () => {
          const response = await api.post("/orders", pruneEmpty(payload))
          return { data: toPurchaseOrder(response.data.data as ApiPurchaseOrder) }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise"],
    }),
    updateMerchandiseOrder: builder.mutation({
      async queryFn({ id, ...payload }: CreateOrderRequest & { id: string }) {
        return request(async () => {
          const response = await api.put("/orders/" + id, pruneEmpty(payload))
          return { data: toPurchaseOrder(response.data.data as ApiPurchaseOrder) }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise"],
    }),
    withdrawMerchandiseOrder: builder.mutation({
      async queryFn({ id, reason }: { id: string; reason?: string }) {
        return request(async () => {
          const response = await api.delete("/orders/" + id, { data: { reason } })
          return { data: response.data.data }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise"],
    }),
    advanceMerchandiseOrder: builder.mutation({
      async queryFn(input: { id: string; toStatus: string; remarks?: string }) {
        return request(async () => {
          const response = await api.post("/orders/" + input.id + "/advance", {
            to_status: input.toStatus,
            ...(input.remarks ? { remarks: input.remarks } : {}),
          })
          return { data: toPurchaseOrder(response.data.data as ApiPurchaseOrder) }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise"],
    }),
    /** Orders whose next move belongs to the signed-in user's department. */
    getOrdersWaitingForMe: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/orders/waiting-for-me", { params: { per_page: 100 } })
          return {
            data: {
              rows: response.data.data as OrderWaitingForMe[],
              total: (response.data.meta?.total ?? 0) as number,
            },
          }
        })
      },
      providesTags: ["Merchandise"],
    }),
    /** Straight to a department, from wherever the order is. Merchandising's. */
    sendOrderTo: builder.mutation({
      async queryFn(input: { poId: number; toStatus: string; remarks?: string }) {
        return request(async () => {
          await api.post("/orders/" + input.poId + "/send-to", { to_status: input.toStatus, remarks: input.remarks })
          return { data: true }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise"],
    }),
    moveOrderOn: builder.mutation({
      async queryFn(input: { poId: number; toStatus: string }) {
        return request(async () => {
          await api.post("/orders/" + input.poId + "/advance", { to_status: input.toStatus })
          return { data: true }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise"],
    }),
    /** A department's orders, with its block of the PO list for each. */
    getDepartmentOrders: builder.query({
      queryFn: async (input: { block: DepartmentBlock; scope: "with_us" | "all"; search?: string }) => {
        return request(async () => {
          const response = await api.get("/departments/" + input.block + "/orders", {
            params: { scope: input.scope, ...(input.search ? { search: input.search } : {}) },
          })
          return { data: response.data.data as DepartmentBoard }
        })
      },
      providesTags: ["Merchandise"],
    }),
    updateDepartmentProgress: builder.mutation({
      async queryFn(input: { poId: number; block: DepartmentBlock; values: Record<string, string | number | null> }) {
        return request(async () => {
          await api.patch("/orders/" + input.poId + "/progress/" + input.block, input.values)
          return { data: true }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise"],
    }),
    /** What this merchandiser typed on My PO and has not sent, order by order. */
    getMyPendingEdits: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/my-orders/pending")
          return { data: response.data.data as MyPendingEdits }
        })
      },
      providesTags: ["Merchandise"],
    }),
    /** Send whole orders' unsent edits to the GM for approval, as My PO's Send selected does. */
    sendMyPendingEdits: builder.mutation({
      async queryFn(poIds: number[]) {
        return request(async () => {
          const response = await api.post("/my-orders/send", { po_ids: poIds }, { timeout: 120000 })
          return { data: response.data.data as { rows: number; changes: number; removals: number; refused: string[] } }
        })
      },
      invalidatesTags: ["Merchandise", "MasterSchedule"],
    }),

    /** Put ticked orders on the master schedule; for a merchandiser they wait for the GM. */
    sendOrdersToSchedule: builder.mutation({
      async queryFn(poIds: number[]) {
        return request(async () => {
          const response = await api.post("/orders/send-to-schedule", { po_ids: poIds }, { timeout: 120000 })
          return {
            data: response.data.data as {
              placed: { po_id: number; po_number: string; month: string }[]
              already: number
              reminded: number
              approval: boolean
            },
          }
        })
      },
      invalidatesTags: ["Merchandise", "MasterSchedule", "Dashboard"],
    }),

    getPurchaseOrderById: builder.query({
      queryFn: async (poId: string) => {
        return request(async () => {
          const response = await api.get("/orders/" + poId)
          const row = response.data.data as ApiPurchaseOrder & {
            allowed_transitions?: AllowedTransition[]
          }

          const matchedOrder = toPurchaseOrder(row)

          return {
            data: {
              ...matchedOrder,
              // What this order may legally do next, read from the same table
              // the database enforces - so the buttons offered and the moves
              // accepted cannot disagree.
              allowedTransitions: row.allowed_transitions ?? [],
              lines: row.items ?? [],
              buyerInfo: "Global sourcing team aligned with revised shipment window.",
              designLayout: "Striped knit layout with chest branding and contrast rib cuff.",
              approvalInfo: "Color lab dip approved. Artwork revision 03 completed.",
              technicalPack: "Gauge 12, combed cotton, ribbed cuff, anti-pilling finish.",
              productionTimeline: [
                "PO created",
                "Yarn request issued",
                "Knitting in progress",
                "Linking planned",
                "Finishing scheduled",
              ],
              relatedDocuments: [],
            },
          }
        })
      },
      providesTags: ["Merchandise"],
    }),
    getSampleRounds: builder.query({
      queryFn: async (filters?: { buyerId?: number; styleId?: number; status?: string }) => {
        return request(async () => {
          const response = await api.get("/samples", {
            params: {
              per_page: 200,
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.styleId ? { style_id: filters.styleId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
            },
          })
          return { data: response.data.data as SampleRoundRow[] }
        })
      },
      providesTags: ["Sample"],
    }),
    getSampleStatusReport: builder.query({
      queryFn: async (filters?: SampleStatusFilters) => {
        return request(async () => {
          const response = await api.get("/samples/status-report", {
            params: {
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.brandId ? { brand_id: filters.brandId } : {}),
              ...(filters?.phaseId ? { phase_id: filters.phaseId } : {}),
              ...(filters?.custody ? { custody: filters.custody } : {}),
              ...(filters?.brand ? { brand: filters.brand } : {}),
              ...(filters?.merchandiserId ? { merchandiser_id: filters.merchandiserId } : {}),
              ...(filters?.sampleTypeId ? { sample_type_id: filters.sampleTypeId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.priority ? { priority: filters.priority } : {}),
              ...(filters?.requiredFrom ? { required_from: filters.requiredFrom } : {}),
              ...(filters?.requiredTo ? { required_to: filters.requiredTo } : {}),
              ...(filters?.outstandingOnly ? { outstanding_only: 1 } : {}),
            },
          })

          const meta = response.data.meta ?? {}

          return {
            data: {
              groups: response.data.data as SampleStatusGroup[],
              // The workbook is titled by the day it went out; the board says
              // the same, so a printed copy can be told from last week's.
              asAt: (meta.as_at ?? "") as string,
              totals: {
                groups: (meta.groups ?? 0) as number,
                samples: (meta.samples ?? 0) as number,
                overdue: (meta.overdue ?? 0) as number,
              },
              phases: (meta.phases ?? []) as SamplePhaseSummary[],
            } satisfies SampleStatusReport,
          }
        })
      },
      providesTags: ["Sample"],
    }),
    getSampleRoundById: builder.query({
      queryFn: async (roundId: number) => {
        return request(async () => {
          const response = await api.get("/samples/" + roundId)
          return { data: response.data.data as SampleRoundRow }
        })
      },
      providesTags: ["Sample"],
    }),
    openSampleRound: builder.mutation({
      async queryFn(
        payload: SampleBoardPayload & {
          buyer_id: number
          style_id: number
          phase_id?: number
          sample_name?: string
          sample_qty?: number
          previous_round_id?: number
          items?: Array<{ colour_id?: number; size_id?: number; quantity?: number }>
        }
      ) {
        return request(async () => {
          const response = await api.post("/samples", pruneEmpty(payload))
          return {
            data: {
              round: response.data.data as SampleRoundRow,
              // Rounds are unlimited; past the usual range the server warns
              // rather than refusing, and that warning is worth showing.
              warning: (response.data.meta?.warning ?? null) as string | null,
            },
          }
        })
      },
      invalidatesTags: ["Sample", "Merchandise"],
    }),
    updateSampleRound: builder.mutation({
      async queryFn(input: { id: number } & SampleBoardPayload) {
        const { id, ...board } = input

        return request(async () => {
          // Sent unpruned: clearing a priority note or a receiving date is a
          // real edit, and dropping the nulls would make it impossible to undo
          // one. The caller sends only the fields it means to change.
          const response = await api.patch("/samples/" + id, board)
          return { data: response.data.data as SampleRoundRow }
        })
      },
      invalidatesTags: ["Sample"],
    }),
    handOverSample: builder.mutation({
      async queryFn(input: {
        id: number
        to: SampleCustody
        receivedBy?: number
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/samples/" + input.id + "/hand-over", {
            to: input.to,
            ...(input.receivedBy ? { received_by: input.receivedBy } : {}),
            ...(input.remarks ? { remarks: input.remarks } : {}),
          })
          return { data: response.data.data as SampleRoundRow }
        })
      },
      invalidatesTags: ["Sample"],
    }),
    recordSampleFeedback: builder.mutation({
      async queryFn(input: {
        id: number
        receivedOn?: string
        aspects: Array<{ aspect: SampleAspect; verdict: SampleVerdict; comment?: string }>
      }) {
        return request(async () => {
          const response = await api.post("/samples/" + input.id + "/feedback", {
            ...(input.receivedOn ? { received_on: input.receivedOn } : {}),
            aspects: input.aspects,
          })
          return { data: response.data.data as SampleRoundRow }
        })
      },
      invalidatesTags: ["Sample"],
    }),
    /**
     * The sampling history — every style, or one of them.
     *
     * No style is required. The question a person opens this with is usually
     * "what is going on?", and only then "with this one", so the filters narrow
     * a full answer rather than unlocking one.
     */
    getSampleCycle: builder.query({
      queryFn: async (input: SampleCycleFilters) => {
        return request(async () => {
          const response = await api.get("/samples/cycle", {
            params: {
              ...(input.styleId ? { style_id: input.styleId } : {}),
              ...(input.buyerId ? { buyer_id: input.buyerId } : {}),
              ...(input.phaseId ? { phase_id: input.phaseId } : {}),
              ...(input.custody ? { custody: input.custody } : {}),
              ...(input.outcome ? { outcome: input.outcome } : {}),
              ...(input.search ? { search: input.search } : {}),
              ...(input.limit ? { limit: input.limit } : {}),
            },
          })

          const meta = response.data.meta ?? {}

          return {
            data: {
              styles: response.data.data as SampleCycleStyle[],
              asAt: (meta.as_at ?? "") as string,
              totals: {
                styles: (meta.styles ?? 0) as number,
                stylesShown: (meta.styles_shown ?? 0) as number,
                rounds: (meta.rounds ?? 0) as number,
                buyers: (meta.buyers ?? 0) as number,
              },
              /** True when there is more history than was drawn. */
              truncated: Boolean(meta.truncated),
            },
          }
        })
      },
      providesTags: ["Sample"],
    }),
    uploadSampleAttachment: builder.mutation({
      async queryFn(input: {
        id: number
        file: File
        kind?: SampleAttachmentKind
        caption?: string
      }) {
        return request(async () => {
          const form = new FormData()
          form.append("file", input.file)
          if (input.kind) form.append("kind", input.kind)
          if (input.caption) form.append("caption", input.caption)

          // Content-Type is left to the browser: it has to add the multipart
          // boundary, and setting the header by hand drops it.
          const response = await api.post("/samples/" + input.id + "/attachments", form)
          return { data: response.data.data as SampleAttachment }
        })
      },
      invalidatesTags: ["Sample"],
    }),
    deleteSampleAttachment: builder.mutation({
      async queryFn(input: { id: number; attachmentId: number }) {
        return request(async () => {
          await api.delete("/samples/" + input.id + "/attachments/" + input.attachmentId)
          return { data: { removed: input.attachmentId } }
        })
      },
      invalidatesTags: ["Sample"],
    }),
    submitSampleRound: builder.mutation({
      async queryFn(input: { id: number; submittedDate?: string }) {
        return request(async () => {
          const response = await api.post("/samples/" + input.id + "/submit", {
            ...(input.submittedDate ? { submitted_date: input.submittedDate } : {}),
          })
          return { data: response.data.data as SampleRoundRow }
        })
      },
      invalidatesTags: ["Sample"],
    }),
    decideSampleRound: builder.mutation({
      async queryFn(input: {
        id: number
        decision: "Approved" | "Rejected" | "Revision Requested"
        decisionDate: string
        remarks?: string
        buyerReference?: string
      }) {
        return request(async () => {
          const response = await api.post("/samples/" + input.id + "/decide", {
            decision: input.decision,
            decision_date: input.decisionDate,
            ...(input.remarks ? { remarks: input.remarks } : {}),
            ...(input.buyerReference ? { buyer_reference: input.buyerReference } : {}),
          })
          return {
            data: {
              round: response.data.data.round as SampleRoundRow,
              // A rejection or a revision request opens the next round inside
              // the same category. An approval ends that category — and the
              // round then carries next_phase, because the next category is
              // opened deliberately rather than by the verdict.
              nextRound: (response.data.data.next_round ?? null) as SampleRoundRow | null,
              warning: (response.data.meta?.warning ?? null) as string | null,
            },
          }
        })
      },
      invalidatesTags: ["Sample", "Merchandise"],
    }),
    /**
     * Open the next sampling category from a settled one.
     *
     * Sampling runs to the shipment: the approved development design is what
     * the SMS product is made from, and pre-production follows that. The
     * settled round is left alone — this opens a round 1 in the next category.
     */
    advanceSamplePhase: builder.mutation({
      async queryFn(input: { id: number; phaseId?: number; sampleName?: string }) {
        return request(async () => {
          const response = await api.post("/samples/" + input.id + "/advance-phase", {
            ...(input.phaseId ? { phase_id: input.phaseId } : {}),
            ...(input.sampleName ? { sample_name: input.sampleName } : {}),
          })

          return {
            data: {
              round: response.data.data as SampleRoundRow,
              warning: (response.data.meta?.warning ?? null) as string | null,
            },
          }
        })
      },
      invalidatesTags: ["Sample", "Merchandise"],
    }),
    getReferenceData: builder.query({
      queryFn: async (sets?: string) => {
        return request(async () => {
          const response = await api.get("/reference", {
            params: sets ? { sets } : {},
          })
          return { data: response.data.data as ReferenceData }
        })
      },
      providesTags: (_result, _error, sets) => !sets || sets.split(",").includes("styles") ? ["Masters"] : [],
    }),
    // The three floors had a mock summary each until they were given the
    // production endpoints above. Nothing reads them now: a floor's figures
    // come from its plans and its shift sheets, which are the same records the
    // database keeps the completion percentage from.

    // ------------------------------------------------- administration

    getUsers: builder.query({
      queryFn: async (filters?: {
        search?: string
        roleId?: number
        status?: string
        companyId?: number
        includeRemoved?: boolean
      }) => {
        return request(async () => {
          const response = await api.get("/users", {
            params: {
              ...(filters?.search ? { search: filters.search } : {}),
              ...(filters?.roleId ? { role_id: filters.roleId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.companyId ? { company_id: filters.companyId } : {}),
              ...(filters?.includeRemoved ? { include_removed: 1 } : {}),
            },
          })

          return {
            data: {
              users: response.data.data as AdminUser[],
              totals: (response.data.meta ?? {}) as {
                total: number
                locked: number
                inactive: number
              },
            },
          }
        })
      },
      providesTags: ["Admin"],
    }),
    getUser: builder.query({
      queryFn: async (userId: number) => {
        return request(async () => {
          const response = await api.get("/users/" + userId)
          return { data: response.data.data as AdminUserDetail }
        })
      },
      providesTags: ["Admin"],
    }),
    createUser: builder.mutation({
      async queryFn(payload: UserPayload) {
        return request(async () => {
          const response = await api.post("/users", pruneEmpty(payload))

          return {
            data: {
              user: response.data.data as AdminUserDetail,
              // Shown once, for the administrator to pass on. It cannot be
              // asked for again.
              temporaryPassword: (response.data.meta?.temporary_password ?? null) as string | null,
            },
          }
        })
      },
      invalidatesTags: ["Admin"],
    }),
    updateUser: builder.mutation({
      async queryFn({ id, ...payload }: UserPayload & { id: number }) {
        return request(async () => {
          const response = await api.put("/users/" + id, payload)
          return { data: response.data.data as AdminUserDetail }
        })
      },
      invalidatesTags: ["Admin", "Auth"],
    }),
    deactivateUser: builder.mutation({
      async queryFn(userId: number) {
        return request(async () => {
          const response = await api.delete("/users/" + userId)
          return { data: response.data.data as AdminUserDetail }
        })
      },
      invalidatesTags: ["Admin"],
    }),
    restoreUser: builder.mutation({
      async queryFn(userId: number) {
        return request(async () => {
          const response = await api.post("/users/" + userId + "/restore")
          return { data: response.data.data as AdminUserDetail }
        })
      },
      invalidatesTags: ["Admin"],
    }),
    unlockUser: builder.mutation({
      async queryFn(userId: number) {
        return request(async () => {
          const response = await api.post("/users/" + userId + "/unlock")
          return { data: response.data.data as AdminUserDetail }
        })
      },
      invalidatesTags: ["Admin"],
    }),
    resetUserPassword: builder.mutation({
      async queryFn(input: { id: number; password?: string }) {
        return request(async () => {
          const response = await api.post("/users/" + input.id + "/reset-password", {
            ...(input.password ? { password: input.password } : {}),
          })

          return {
            data: {
              user: response.data.data as AdminUserDetail,
              temporaryPassword: (response.data.meta?.temporary_password ?? "") as string,
            },
          }
        })
      },
      invalidatesTags: ["Admin"],
    }),
    revokeUserSessions: builder.mutation({
      async queryFn(userId: number) {
        return request(async () => {
          const response = await api.post("/users/" + userId + "/revoke-sessions")
          return { data: response.data.data as { revoked: number } }
        })
      },
      invalidatesTags: ["Admin"],
    }),

    getRoles: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/roles")

          return {
            data: {
              roles: response.data.data as AdminRole[],
              modules: (response.data.meta?.modules ?? []) as AdminModule[],
              screens: (response.data.meta?.screens ?? []) as AdminScreen[],
            },
          }
        })
      },
      providesTags: ["Admin"],
    }),
    createRole: builder.mutation({
      async queryFn(payload: {
        role_name: string
        description?: string
        permissions?: Array<{ module_id: number; can_read: boolean; can_write: boolean }>
      }) {
        return request(async () => {
          const response = await api.post("/roles", payload)
          return { data: response.data.data as AdminRole }
        })
      },
      invalidatesTags: ["Admin"],
    }),
    updateRole: builder.mutation({
      async queryFn({
        id,
        ...payload
      }: {
        id: number
        role_name?: string
        description?: string
        permissions?: Array<{ module_id: number; can_read: boolean; can_write: boolean }>
        screens?: Array<{ screen_id: number; is_allowed: boolean }>
      }) {
        return request(async () => {
          const response = await api.put("/roles/" + id, payload)
          return { data: response.data.data as AdminRole }
        })
      },
      // A permission change alters what the signed-in person may open, so the
      // shell's own idea of their access is stale.
      invalidatesTags: ["Admin", "Auth"],
    }),
    deleteRole: builder.mutation({
      async queryFn(roleId: number) {
        return request(async () => {
          const response = await api.delete("/roles/" + roleId)
          return { data: response.data.data as { deleted: boolean } }
        })
      },
      invalidatesTags: ["Admin"],
    }),

    // ------------------------------------------ reading buyer documents

    /**
     * The purchase order form.
     *
     * Fetched rather than written into the screen, because the client maintains
     * it: a buyer starts sending a floorset date and it becomes a field without
     * anyone waiting for a release. Pass a buyer to get their own fields too.
     */
    getPoForm: builder.query({
      queryFn: async (buyerId?: number) => {
        return request(async () => {
          const response = await api.get("/po-documents/form", {
            params: buyerId ? { buyer_id: buyerId } : {},
          })

          return {
            data: {
              fields: response.data.data as PoFormField[],
              sections: (response.data.meta?.sections ?? []) as string[],
              ocrAvailable: Boolean(response.data.meta?.ocr_available),
            },
          }
        })
      },
      providesTags: ["PoDocument"],
    }),
    addPoField: builder.mutation({
      async queryFn(input: {
        label: string
        section: PoFormSection
        data_type: PoFieldType
        buyer_id?: number
        is_required?: boolean
        synonyms?: string[]
        help_text?: string
      }) {
        return request(async () => {
          const response = await api.post("/po-fields", pruneEmpty(input))
          return { data: response.data.data as PoFormField }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),
    removePoField: builder.mutation({
      async queryFn(fieldId: number) {
        return request(async () => {
          const response = await api.delete("/po-fields/" + fieldId)
          return { data: response.data.data as { field_key: string } }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),

    uploadPoDocument: builder.mutation({
      async queryFn(input: { file: File; buyerId?: number }) {
        return request(async () => {
          const form = new FormData()
          form.append("file", input.file)
          if (input.buyerId) form.append("buyer_id", String(input.buyerId))

          // Content-Type is left to the browser: it has to add the multipart
          // boundary, and setting the header by hand drops it.
          //
          // The reading happens inside this request, so it waits as long as the
          // OCR service takes rather than the twenty seconds an ordinary call
          // gets. Under the ordinary timeout the browser gave up on documents
          // the server went on to read successfully.
          const response = await api.post("/po-documents", form, {
            timeout: READING_TIMEOUT,
          })

          return {
            data: {
              file: response.data.data.file as PoSourceFile,
              staging: (response.data.data.staging ?? null) as PoDocument | null,
              warnings: (response.data.meta?.warnings ?? []) as string[],
            },
          }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),
    getPoDocuments: builder.query({
      queryFn: async (filters?: { reviewStatus?: PoReviewStatus; buyerId?: number }) => {
        return request(async () => {
          const response = await api.get("/po-documents", {
            params: {
              ...(filters?.reviewStatus ? { review_status: filters.reviewStatus } : {}),
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              per_page: 100,
            },
          })

          return { data: response.data.data as PoDocumentSummary[] }
        })
      },
      providesTags: ["PoDocument"],
    }),
    /**
     * Files taken in that never became a reading.
     *
     * Separate from the queue because the queue is readings. When the reading
     * service is down these are the only trace an upload leaves, and without
     * them the file looks lost.
     */
    getOcrServiceStatus: builder.query<OcrServiceStatus, void>({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/po-documents/service-status")

          return { data: response.data.data as OcrServiceStatus }
        })
      },
      providesTags: ["PoDocument"],
    }),
    getUnreadPoFiles: builder.query<PoSourceFile[], void>({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/po-documents/files/unread")

          return { data: response.data.data as PoSourceFile[] }
        })
      },
      providesTags: ["PoDocument"],
    }),
    rereadPoFile: builder.mutation({
      async queryFn(fileId: number) {
        return request(async () => {
          const response = await api.post(
            "/po-documents/files/" + fileId + "/read",
            {},
            { timeout: READING_TIMEOUT }
          )

          return { data: response.data.data }
        })
      },
      invalidatesTags: ["PoDocument", "Merchandise"],
    }),
    getPoDocument: builder.query({
      queryFn: async (stagingId: number) => {
        return request(async () => {
          const response = await api.get("/po-documents/" + stagingId)
          return { data: response.data.data as PoDocument }
        })
      },
      providesTags: ["PoDocument"],
    }),
    /** What the reading service saw, for checking a doubtful value against. */
    getPoDocumentText: builder.query({
      queryFn: async (stagingId: number) => {
        return request(async () => {
          const response = await api.get("/po-documents/" + stagingId + "/text")
          return {
            data: response.data.data as {
              file_name: string | null
              page_count: number | null
              text: string | null
            },
          }
        })
      },
      providesTags: ["PoDocument"],
    }),
    revisePoDocument: builder.mutation({
      async queryFn(input: {
        id: number
        fields?: Record<string, string | null>
        buyer_id?: number
        style_id?: number
      }) {
        return request(async () => {
          const response = await api.patch("/po-documents/" + input.id, {
            ...(input.fields ? { fields: input.fields } : {}),
            ...(input.buyer_id ? { buyer_id: input.buyer_id } : {}),
            ...(input.style_id ? { style_id: input.style_id } : {}),
          })

          return { data: response.data.data as PoDocument }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),
    revisePoLine: builder.mutation({
      async queryFn(input: { id: number; lineId: number } & Partial<PoDocumentLine>) {
        return request(async () => {
          const { id, lineId, ...rest } = input
          const response = await api.patch(
            "/po-documents/" + id + "/lines/" + lineId,
            pruneEmpty(rest)
          )

          return { data: response.data.data as PoDocumentLine }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),
    addPoLine: builder.mutation({
      async queryFn(input: { id: number } & Partial<PoDocumentLine> & { quantity: number }) {
        return request(async () => {
          const { id, ...rest } = input
          const response = await api.post("/po-documents/" + id + "/lines", pruneEmpty(rest))
          return { data: response.data.data as PoDocumentLine }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),
    deletePoLine: builder.mutation({
      async queryFn(input: { id: number; lineId: number }) {
        return request(async () => {
          await api.delete("/po-documents/" + input.id + "/lines/" + input.lineId)
          return { data: { deleted: true } }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),
    confirmPoDocument: builder.mutation({
      async queryFn(input: { id: number; remarks?: string }) {
        return request(async () => {
          const response = await api.post("/po-documents/" + input.id + "/confirm", {
            ...(input.remarks ? { remarks: input.remarks } : {}),
          })

          return { data: response.data.data as PoDocument }
        })
      },
      // The order is real now, so the merchandise lists are stale too.
      invalidatesTags: ["PoDocument", "Merchandise"],
    }),
    /**
     * Take a reading out of the queue.
     *
     * For a file that should never have been read — the wrong document, a test,
     * a page scanned twice. Rejecting is the other thing: a decision about an
     * order, kept with its reason. A confirmed document is refused, because it
     * is the record of where a live order came from.
     */
    deletePoDocument: builder.mutation({
      async queryFn(stagingId: number) {
        return request(async () => {
          const response = await api.delete("/po-documents/" + stagingId)
          return { data: response.data.data as { deleted: boolean; staging_id: number } }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),
    rejectPoDocument: builder.mutation({
      async queryFn(input: { id: number; reason: string }) {
        return request(async () => {
          const response = await api.post("/po-documents/" + input.id + "/reject", {
            reason: input.reason,
          })

          return { data: response.data.data as PoDocumentSummary }
        })
      },
      invalidatesTags: ["PoDocument"],
    }),

    // ------------------------------------------------------------ the budget
    //
    // The ceiling, and the decisions taken against it. Every mutation here
    // invalidates Budget rather than a narrower tag: approving one invoice
    // moves the committed figure, the remaining figure, the utilisation band
    // and the queue count all at once, and a screen showing three of the four
    // updated is worse than one that refetches.

    getBudgets: builder.query({
      queryFn: async (filters?: {
        buyerId?: number
        styleId?: number
        budgetType?: BudgetStage
        status?: string
        health?: BudgetHealth
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/budgets", {
            params: {
              per_page: 200,
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.styleId ? { style_id: filters.styleId } : {}),
              ...(filters?.budgetType ? { budget_type: filters.budgetType } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.health ? { health: filters.health } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as BudgetRow[] }
        })
      },
      providesTags: ["Budget"],
    }),
    getBudgetTotals: builder.query({
      queryFn: async (filters?: { budgetType?: BudgetStage }) => {
        return request(async () => {
          const response = await api.get("/budgets/summary", {
            params: filters?.budgetType ? { budget_type: filters.budgetType } : {},
          })

          return { data: response.data.data as BudgetTotals }
        })
      },
      providesTags: ["Budget"],
    }),
    getBudget: builder.query({
      queryFn: async (budgetId: number) => {
        return request(async () => {
          const response = await api.get("/budgets/" + budgetId)
          return { data: response.data.data as BudgetDetail }
        })
      },
      providesTags: ["Budget"],
    }),
    createBudget: builder.mutation({
      async queryFn(payload: {
        buyer_id: number
        style_id: number
        budget_type?: BudgetStage
        allocated_amount: number
        season_id?: number
        valid_from?: string
        valid_to?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/budgets", pruneEmpty(payload))
          return { data: response.data.data as BudgetDetail }
        })
      },
      invalidatesTags: ["Budget"],
    }),
    /**
     * Move a ceiling. The reason is not optional anywhere in the stack — not
     * here, not in the procedure, not in the trigger behind it — because the
     * revision history is the whole answer to "why is this budget 60,000?".
     */
    reviseBudget: builder.mutation({
      async queryFn(input: { id: number; allocated_amount: number; reason: string }) {
        return request(async () => {
          const response = await api.post("/budgets/" + input.id + "/revise", {
            allocated_amount: input.allocated_amount,
            reason: input.reason,
          })

          return { data: response.data.data as BudgetDetail }
        })
      },
      invalidatesTags: ["Budget"],
    }),
    setBudgetStatus: builder.mutation({
      async queryFn(input: { id: number; status: string }) {
        return request(async () => {
          const response = await api.patch("/budgets/" + input.id + "/status", {
            status: input.status,
          })

          return { data: response.data.data as BudgetDetail }
        })
      },
      invalidatesTags: ["Budget"],
    }),
    getFxRates: builder.query({
      queryFn: async (filters?: { currencyCode?: string; currentOnly?: boolean }) => {
        return request(async () => {
          const response = await api.get("/fx-rates", {
            params: {
              ...(filters?.currencyCode ? { currency_code: filters.currencyCode } : {}),
              ...(filters?.currentOnly ? { current_only: 1 } : {}),
            },
          })

          return { data: response.data.data as FxRateRow[] }
        })
      },
      providesTags: ["Budget"],
    }),
    createFxRate: builder.mutation({
      async queryFn(payload: {
        currency_code: string
        rate_to_usd: number
        effective_from: string
        rate_source?: string
      }) {
        return request(async () => {
          const response = await api.post("/fx-rates", pruneEmpty(payload))
          return { data: response.data.data as FxRateRow }
        })
      },
      // A new rate changes what every waiting invoice converts to, so the
      // queue is stale the moment one is entered.
      invalidatesTags: ["Budget"],
    }),

    // -------------------------------------------------------------- the gate

    getPiApprovalQueue: builder.query({
      queryFn: async (filters?: {
        supplierId?: number
        buyerId?: number
        sourcingStage?: BudgetStage
        budgetCheck?: string
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/pi-approvals", {
            params: {
              per_page: 200,
              ...(filters?.supplierId ? { supplier_id: filters.supplierId } : {}),
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.sourcingStage ? { sourcing_stage: filters.sourcingStage } : {}),
              ...(filters?.budgetCheck ? { budget_check: filters.budgetCheck } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as PiQueueRow[] }
        })
      },
      providesTags: ["Budget"],
    }),
    getPiApproval: builder.query({
      queryFn: async (piId: number) => {
        return request(async () => {
          const response = await api.get("/pi-approvals/" + piId)
          return { data: response.data.data as PiApprovalView }
        })
      },
      providesTags: ["Budget"],
    }),
    /**
     * Approve or refuse.
     *
     * A refusal carries its reason as far as the database, which will not write
     * the decision without one. Both tags go: the invoice has changed for the
     * merchandiser watching it, and the ceiling has changed for everybody else.
     */
    decidePi: builder.mutation({
      async queryFn(input: { id: number; decision: "Approved" | "Rejected"; reason?: string }) {
        return request(async () => {
          const response = await api.post("/pi-approvals/" + input.id + "/decide", {
            decision: input.decision,
            ...(input.reason ? { reason: input.reason } : {}),
          })

          return { data: response.data.data as SupplierPiDetail }
        })
      },
      invalidatesTags: ["Budget", "SupplierPi"],
    }),
    getPiDecisions: builder.query({
      queryFn: async (filters?: {
        decision?: "Approved" | "Rejected"
        budgetId?: number
        from?: string
        to?: string
      }) => {
        return request(async () => {
          const response = await api.get("/pi-approvals/decisions", {
            params: {
              per_page: 200,
              ...(filters?.decision ? { decision: filters.decision } : {}),
              ...(filters?.budgetId ? { budget_id: filters.budgetId } : {}),
              ...(filters?.from ? { from: filters.from } : {}),
              ...(filters?.to ? { to: filters.to } : {}),
            },
          })

          return {
            data: response.data.data as Array<
              PiDecisionRow & {
                pi_id: number
                pi_no: string | null
                supplier: string | null
                budget_no: string | null
              }
            >,
          }
        })
      },
      providesTags: ["Budget"],
    }),

    // ----------------------------------------------------- money and goods

    getLettersOfCredit: builder.query({
      queryFn: async (filters?: { supplierId?: number; status?: string; openOnly?: boolean; search?: string }) => {
        return request(async () => {
          const response = await api.get("/letters-of-credit", {
            params: {
              per_page: 200,
              ...(filters?.supplierId ? { supplier_id: filters.supplierId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.openOnly ? { open_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as LetterOfCreditRow[] }
        })
      },
      providesTags: ["Commercial"],
    }),
    getLetterOfCredit: builder.query({
      queryFn: async (lcId: number) => {
        return request(async () => {
          const response = await api.get("/letters-of-credit/" + lcId)
          return { data: response.data.data as LetterOfCreditDetail }
        })
      },
      providesTags: ["Commercial"],
    }),
    openLetterOfCredit: builder.mutation({
      async queryFn(payload: {
        supplier_id: number
        currency_code: string
        lc_amount: number
        lc_number?: string
        lc_type?: string
        issuing_bank_id?: number
        advising_bank_id?: number
        account_id?: number
        tolerance_pct?: number
        issue_date?: string
        expiry_date?: string
        latest_shipment_date?: string
        incoterm?: string
        remarks?: string
        invoices?: Array<{ pi_id: number; covered_amount: number }>
      }) {
        return request(async () => {
          const response = await api.post("/letters-of-credit", pruneEmpty(payload))
          return { data: response.data.data as LetterOfCreditDetail }
        })
      },
      invalidatesTags: ["Commercial"],
    }),
    linkInvoiceToCredit: builder.mutation({
      async queryFn(input: { id: number; pi_id: number; covered_amount: number }) {
        return request(async () => {
          const response = await api.post("/letters-of-credit/" + input.id + "/invoices", {
            pi_id: input.pi_id,
            covered_amount: input.covered_amount,
          })

          return { data: response.data.data as LetterOfCreditDetail }
        })
      },
      invalidatesTags: ["Commercial", "SupplierPi"],
    }),
    /**
     * Amend a credit.
     *
     * The amendment is the record and the credit follows it, so the reason is
     * not optional — a credit whose value moved for no stated reason is a
     * credit nobody can reconcile against the bank's own file.
     */
    amendLetterOfCredit: builder.mutation({
      async queryFn(input: {
        id: number
        amendment_type: string
        reason: string
        new_amount?: number
        new_expiry?: string
        new_shipment_date?: string
        bank_charge?: number
        status?: "Applied" | "Accepted" | "Rejected"
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post(
            "/letters-of-credit/" + id + "/amendments",
            pruneEmpty(payload)
          )

          return { data: response.data.data as LetterOfCreditDetail }
        })
      },
      invalidatesTags: ["Commercial"],
    }),
    setLetterOfCreditStatus: builder.mutation({
      async queryFn(input: { id: number; status: string }) {
        return request(async () => {
          const response = await api.patch("/letters-of-credit/" + input.id + "/status", {
            status: input.status,
          })

          return { data: response.data.data as LetterOfCreditDetail }
        })
      },
      invalidatesTags: ["Commercial"],
    }),

    getPayments: builder.query({
      queryFn: async (filters?: {
        piId?: number
        lcId?: number
        status?: string
        paymentMethod?: string
        outstandingOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/payments", {
            params: {
              per_page: 200,
              ...(filters?.piId ? { pi_id: filters.piId } : {}),
              ...(filters?.lcId ? { lc_id: filters.lcId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.paymentMethod ? { payment_method: filters.paymentMethod } : {}),
              ...(filters?.outstandingOnly ? { outstanding_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as SupplierPaymentRow[] }
        })
      },
      providesTags: ["Commercial"],
    }),
    getPaymentPipeline: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/payments/pipeline")
          return { data: response.data.data as PaymentPipelineRow[] }
        })
      },
      providesTags: ["Commercial"],
    }),
    planPayment: builder.mutation({
      async queryFn(payload: {
        pi_id: number
        amount: number
        payment_method?: string
        payment_type?: string
        lc_id?: number
        account_id?: number
        bank_id?: number
        bank_ref_no?: string
        currency_code?: string
        payment_date?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/payments", pruneEmpty(payload))
          return { data: response.data.data as SupplierPaymentRow }
        })
      },
      invalidatesTags: ["Commercial", "SupplierPi"],
    }),
    /**
     * Release a payment.
     *
     * The one call in this module that spends the budget — committed money
     * becomes spent money and a credit is drawn down, both in the database. So
     * the budget is invalidated alongside the commercial screens.
     */
    payInstalment: builder.mutation({
      async queryFn(input: {
        id: number
        bank_ref_no?: string
        payment_date?: string
        value_date?: string
        bank_charge?: number
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/payments/" + id + "/pay", pruneEmpty(payload))
          return { data: response.data.data as SupplierPaymentRow }
        })
      },
      invalidatesTags: ["Commercial", "Budget", "SupplierPi"],
    }),
    cancelPayment: builder.mutation({
      async queryFn(input: { id: number; reason?: string }) {
        return request(async () => {
          const response = await api.post("/payments/" + input.id + "/cancel", {
            ...(input.reason ? { reason: input.reason } : {}),
          })

          return { data: response.data.data as SupplierPaymentRow }
        })
      },
      invalidatesTags: ["Commercial"],
    }),

    getGoodsReceipts: builder.query({
      queryFn: async (filters?: { piId?: number; status?: string; search?: string }) => {
        return request(async () => {
          const response = await api.get("/goods-receipts", {
            params: {
              per_page: 200,
              ...(filters?.piId ? { pi_id: filters.piId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as GoodsReceiptRow[] }
        })
      },
      providesTags: ["Commercial"],
    }),
    getGoodsReceipt: builder.query({
      queryFn: async (receiptId: number) => {
        return request(async () => {
          const response = await api.get("/goods-receipts/" + receiptId)
          return { data: response.data.data as GoodsReceiptDetail }
        })
      },
      providesTags: ["Commercial"],
    }),
    /**
     * Book a delivery.
     *
     * The accepted quantity reaches the stock ledger and advances the
     * requirement it was bought for, so Requirement goes too.
     */
    receiveGoods: builder.mutation({
      async queryFn(payload: {
        pi_id: number
        location_id: number
        challan_no?: string
        invoice_no?: string
        bl_awb_no?: string
        receive_date?: string
        is_final_delivery?: boolean
        remarks?: string
        lines: Array<{
          pi_line_id?: number
          material_id?: number
          uom_id?: number
          lot_no?: string
          received_qty: number
          accepted_qty?: number
          rejected_qty?: number
        }>
      }) {
        return request(async () => {
          const response = await api.post("/goods-receipts", payload)
          return { data: response.data.data as GoodsReceiptDetail }
        })
      },
      invalidatesTags: ["Commercial", "Requirement", "SupplierPi"],
    }),

    // ---------------------------------------------------- the pre-booking

    getPreBookings: builder.query({
      queryFn: async (filters?: {
        buyerId?: number
        status?: string
        openOnly?: boolean
        fromMonth?: string
        toMonth?: string
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/pre-bookings", {
            params: {
              per_page: 200,
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.openOnly ? { open_only: 1 } : {}),
              ...(filters?.fromMonth ? { from_month: filters.fromMonth } : {}),
              ...(filters?.toMonth ? { to_month: filters.toMonth } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as PreBookingRow[] }
        })
      },
      providesTags: ["PreBooking"],
    }),
    getPreBooking: builder.query({
      queryFn: async (bookingId: number) => {
        return request(async () => {
          const response = await api.get("/pre-bookings/" + bookingId)
          return { data: response.data.data as PreBookingDetail }
        })
      },
      providesTags: ["PreBooking"],
    }),
    getPreBookingTotals: builder.query({
      queryFn: async (filters?: { fromMonth?: string; toMonth?: string }) => {
        return request(async () => {
          const response = await api.get("/pre-bookings/summary", {
            params: {
              ...(filters?.fromMonth ? { from_month: filters.fromMonth } : {}),
              ...(filters?.toMonth ? { to_month: filters.toMonth } : {}),
            },
          })

          return { data: response.data.data as PreBookingTotals }
        })
      },
      providesTags: ["PreBooking"],
    }),
    createPreBooking: builder.mutation({
      async queryFn(payload: {
        buyer_id: number
        booking_month: string
        booking_qty: number
        booking_no?: string
        style_id?: number
        season_id?: number
        gauge_id?: number
        inspection_date?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/pre-bookings", pruneEmpty(payload))
          return { data: response.data.data as PreBookingDetail }
        })
      },
      invalidatesTags: ["PreBooking", "Reports"],
    }),
    updatePreBooking: builder.mutation({
      async queryFn(input: {
        id: number
        booking_qty?: number
        confirmed_qty?: number
        booking_month?: string
        style_id?: number
        season_id?: number
        gauge_id?: number
        inspection_date?: string
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/pre-bookings/" + id, pruneEmpty(payload))
          return { data: response.data.data as PreBookingDetail }
        })
      },
      invalidatesTags: ["PreBooking", "Reports"],
    }),
    /**
     * Say that an order was raised against a booking.
     *
     * This is the reconciliation: the variance report sums these links rather
     * than trusting a figure anybody typed.
     */
    linkOrderToBooking: builder.mutation({
      async queryFn(input: { id: number; po_id: number; applied_qty?: number }) {
        return request(async () => {
          const response = await api.post("/pre-bookings/" + input.id + "/orders", {
            po_id: input.po_id,
            ...(input.applied_qty ? { applied_qty: input.applied_qty } : {}),
          })

          return { data: response.data.data as PreBookingDetail }
        })
      },
      invalidatesTags: ["PreBooking", "Reports"],
    }),
    unlinkOrderFromBooking: builder.mutation({
      async queryFn(input: { id: number; poId: number }) {
        return request(async () => {
          const response = await api.delete(
            "/pre-bookings/" + input.id + "/orders/" + input.poId
          )

          return { data: response.data.data as PreBookingDetail }
        })
      },
      invalidatesTags: ["PreBooking", "Reports"],
    }),
    cancelPreBooking: builder.mutation({
      async queryFn(input: { id: number; reason?: string }) {
        return request(async () => {
          const response = await api.post("/pre-bookings/" + input.id + "/cancel", {
            ...(input.reason ? { reason: input.reason } : {}),
          })

          return { data: response.data.data as PreBookingDetail }
        })
      },
      invalidatesTags: ["PreBooking", "Reports"],
    }),

    // ------------------------------------------------ the management reports

    getManagementDashboard: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/reports/dashboard")
          return { data: response.data.data as ManagementDashboard }
        })
      },
      providesTags: ["Reports"],
    }),
    getPoTracker: builder.query({
      queryFn: async (filters?: { buyer?: string; stage?: string; search?: string }) => {
        return request(async () => {
          const response = await api.get("/reports/po-tracker", {
            params: {
              ...(filters?.buyer ? { buyer: filters.buyer } : {}),
              ...(filters?.stage ? { stage: filters.stage } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as PoTrackerRow[] }
        })
      },
      providesTags: ["Reports"],
    }),
    getOrderBookingSummary: builder.query({
      queryFn: async (filters?: { fromMonth?: string; toMonth?: string }) => {
        return request(async () => {
          const response = await api.get("/reports/order-booking-summary", {
            params: {
              ...(filters?.fromMonth ? { from_month: filters.fromMonth } : {}),
              ...(filters?.toMonth ? { to_month: filters.toMonth } : {}),
            },
          })

          return {
            data: response.data.data as {
              by_buyer: OrderSummaryRow[]
              by_month: OrderSummaryRow[]
            },
          }
        })
      },
      providesTags: ["Reports"],
    }),
    getMonthlyConfirmedQty: builder.query({
      queryFn: async (filters?: { buyer?: string; year?: number }) => {
        return request(async () => {
          const response = await api.get("/reports/monthly-confirmed-qty", {
            params: {
              ...(filters?.buyer ? { buyer: filters.buyer } : {}),
              ...(filters?.year ? { year: filters.year } : {}),
            },
          })

          return { data: response.data.data as MonthlyConfirmedRow[] }
        })
      },
      providesTags: ["Reports"],
    }),
    getBookingVariance: builder.query({
      queryFn: async (filters?: { buyer?: string; status?: string; gapsOnly?: boolean }) => {
        return request(async () => {
          const response = await api.get("/reports/booking-vs-confirmed", {
            params: {
              ...(filters?.buyer ? { buyer: filters.buyer } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.gapsOnly ? { gaps_only: 1 } : {}),
            },
          })

          return { data: response.data.data as BookingVarianceRow[] }
        })
      },
      providesTags: ["Reports"],
    }),
    /** The one report read across both companies — and only when asked. */
    getProductionSummary: builder.query({
      queryFn: async (filters?: { bothCompanies?: boolean; stage?: string }) => {
        return request(async () => {
          const response = await api.get("/reports/production-summary", {
            params: {
              ...(filters?.bothCompanies ? { both_companies: 1 } : {}),
              ...(filters?.stage ? { stage: filters.stage } : {}),
            },
          })

          return { data: response.data.data as ProductionSummaryRow[] }
        })
      },
      providesTags: ["Reports"],
    }),
    getProductionDashboard: builder.query({
      queryFn: async (filters?: { month?: string; bothCompanies?: boolean }) => {
        return request(async () => {
          const response = await api.get("/reports/production-dashboard", {
            params: {
              ...(filters?.month ? { month: filters.month } : {}),
              ...(filters?.bothCompanies ? { both_companies: 1 } : {}),
            },
          })

          // With no acting company and one company asked for, the server
          // answers with an empty list rather than a dashboard.
          const data = response.data.data as ProductionDashboardData | []

          return { data: Array.isArray(data) ? null : data }
        })
      },
      providesTags: ["Reports"],
    }),

    // --------------------------------- the container, and its contents

    getShipments: builder.query({
      queryFn: async (filters?: {
        buyerId?: number
        status?: string
        openOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/shipments", {
            params: {
              per_page: 200,
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.openOnly ? { open_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as ShipmentRow[] }
        })
      },
      providesTags: ["Shipment"],
    }),
    getShipment: builder.query({
      queryFn: async (shipmentId: number) => {
        return request(async () => {
          const response = await api.get("/shipments/" + shipmentId)
          return { data: response.data.data as ShipmentRow }
        })
      },
      providesTags: ["Shipment"],
    }),
    getShipmentSummary: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/shipments/summary")
          return { data: response.data.data as ShipmentSummary }
        })
      },
      providesTags: ["Shipment"],
    }),
    createShipment: builder.mutation({
      async queryFn(payload: {
        buyer_id: number
        shipment_mode?: string
        port_of_loading?: string
        port_of_discharge?: string
        planned_ship_date?: string
        eta_destination?: string
        currency_code?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/shipments", pruneEmpty(payload))
          return { data: response.data.data as ShipmentRow }
        })
      },
      invalidatesTags: ["Shipment"],
    }),
    updateShipment: builder.mutation({
      async queryFn(input: {
        id: number
        shipment_mode?: string
        invoice_no?: string
        bl_awb_no?: string
        container_no?: string
        port_of_loading?: string
        port_of_discharge?: string
        planned_ship_date?: string
        eta_destination?: string
        total_cartons?: number
        gross_weight_kg?: number
        invoice_value?: number
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/shipments/" + id, pruneEmpty(payload))
          return { data: response.data.data as ShipmentRow }
        })
      },
      invalidatesTags: ["Shipment"],
    }),
    /** What is going in the container. Replaced whole: a loading list is one decision. */
    replaceShipmentItems: builder.mutation({
      async queryFn(input: {
        id: number
        items: Array<{
          po_id: number
          shipped_qty: number
          po_item_id?: number
          carton_count?: number
          remarks?: string
        }>
      }) {
        return request(async () => {
          const response = await api.put("/shipments/" + input.id + "/items", {
            items: input.items,
          })

          return { data: response.data.data as ShipmentRow }
        })
      },
      invalidatesTags: ["Shipment"],
    }),
    markShipmentReady: builder.mutation({
      async queryFn(shipmentId: number) {
        return request(async () => {
          const response = await api.post("/shipments/" + shipmentId + "/ready")
          return { data: response.data.data as ShipmentRow }
        })
      },
      invalidatesTags: ["Shipment"],
    }),
    /**
     * Let it go.
     *
     * The database decides: a shipment carrying an order with an outstanding
     * failed inspection is refused, and it is refused there rather than here so
     * the rule holds for every route into the data.
     */
    releaseShipment: builder.mutation({
      async queryFn(shipmentId: number) {
        return request(async () => {
          const response = await api.post("/shipments/" + shipmentId + "/release")
          return { data: response.data.data as ShipmentRow }
        })
      },
      invalidatesTags: ["Shipment", "Commercial"],
    }),

    getMerchandiseSummary: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/orders/summary")
          const body = response.data.data as Record<string, unknown>

          return {
            data: {
              ...body,
              new_orders: (body.new_orders as ApiPurchaseOrder[]).map(toPurchaseOrder),
              due_this_month_orders: (
                body.due_this_month_orders as ApiPurchaseOrder[]
              ).map(toPurchaseOrder),
            } as MerchandiseSummary,
          }
        })
      },
      providesTags: ["Merchandise", "Dashboard"],
    }),

    // ---------------------------- what the rest of the building can see

    getStockLots: builder.query({
      queryFn: async (filters?: {
        category?: string
        locationType?: string
        poId?: number
        inStockOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/stock/inventory", {
            params: {
              ...(filters?.category ? { category: filters.category } : {}),
              ...(filters?.locationType ? { location_type: filters.locationType } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.inStockOnly ? { in_stock_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as StockLotRow[] }
        })
      },
      providesTags: ["Stock"],
    }),
    /** Has anybody bought what my order needs, and will it arrive in time. */
    getSourcingOrders: builder.query({
      queryFn: async (filters?: {
        poId?: number
        supplierId?: number
        liveOnly?: boolean
        overdueOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/sourcing/supplier-orders", {
            params: {
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.supplierId ? { supplier_id: filters.supplierId } : {}),
              ...(filters?.liveOnly ? { live_only: 1 } : {}),
              ...(filters?.overdueOnly ? { overdue_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as SourcingOrderRow[] }
        })
      },
      providesTags: ["Requirement", "Yarn"],
    }),

    // ---------------------------------------------- the master schedule
    //
    // The client's own planning workbook, served as the workbook rather than
    // as a tidier arrangement of the same facts.

    getScheduleTabs: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/master-schedule/tabs")
          return { data: response.data.data as ScheduleTabs }
        })
      },
      providesTags: ["MasterSchedule"],
    }),
    getScheduleMonth: builder.query({
      queryFn: async (month: string) => {
        return request(async () => {
          const response = await api.get("/master-schedule/month/" + month)
          return { data: response.data.data as ScheduleMonth }
        })
      },
      providesTags: ["MasterSchedule"],
    }),
    getScheduleSheet: builder.query({
      queryFn: async (key: string) => {
        return request(async () => {
          const response = await api.get("/master-schedule/sheet/" + key)
          return { data: response.data.data as ScheduleSheet }
        })
      },
      providesTags: ["MasterSchedule"],
    }),
    insertScheduleRow: builder.mutation({
      async queryFn(input: { month: string; after_po_id?: number; position?: number }) {
        const { month, ...payload } = input

        return request(async () => {
          const response = await api.post("/master-schedule/month/" + month + "/rows", payload)
          return { data: response.data.data as { row: ScheduleRow } }
        })
      },
      invalidatesTags: ["MasterSchedule", "Merchandise", "Reports"],
    }),
    deleteScheduleRow: builder.mutation({
      async queryFn(poId: number) {
        return request(async () => {
          const response = await api.delete("/master-schedule/rows/" + poId)
          return { data: response.data.data as { removed: number } }
        })
      },
      invalidatesTags: ["MasterSchedule", "Merchandise", "Reports"],
    }),
    updateScheduleRow: builder.mutation({
      async queryFn(input: { po_id: number } & Record<string, unknown>) {
        const { po_id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/master-schedule/rows/" + po_id, payload)
          return { data: response.data.data as { row: ScheduleRow } }
        })
      },
      // The order is the same record the rest of the system reads, so a cell
      // changed here changes the order book too.
      invalidatesTags: ["MasterSchedule", "Merchandise", "Reports"],
    }),

    // -------------------------------------------------- the master data

    getMasterBuyers: builder.query({
      queryFn: async (filters?: { search?: string; activeOnly?: boolean }) => {
        return request(async () => {
          const response = await api.get("/masters/buyers", {
            params: {
              ...(filters?.search ? { search: filters.search } : {}),
              ...(filters?.activeOnly ? { active_only: 1 } : {}),
            },
          })

          return { data: response.data.data as MasterBuyer[] }
        })
      },
      providesTags: ["Masters"],
    }),
    createMasterBuyer: builder.mutation({
      async queryFn(payload: {
        buyer_code: string
        buyer_name: string
        country?: string
        default_currency?: string
        payment_terms?: string
      }) {
        return request(async () => {
          const response = await api.post("/masters/buyers", pruneEmpty(payload))
          return { data: response.data.data as { id: number; buyer_code: string } }
        })
      },
      invalidatesTags: ["Masters", "Merchandise"],
    }),
    updateMasterBuyer: builder.mutation({
      async queryFn(input: {
        id: number
        buyer_name?: string
        country?: string
        default_currency?: string
        payment_terms?: string
        status?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/masters/buyers/" + id, pruneEmpty(payload))
          return { data: response.data.data as { id: number } }
        })
      },
      invalidatesTags: ["Masters", "Merchandise"],
    }),
    createBuyerBrand: builder.mutation({
      async queryFn(input: { id: number; brand_name: string; brand_code?: string }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/masters/buyers/" + id + "/brands", pruneEmpty(payload))
          return { data: response.data.data as { id: number; brand_name: string } }
        })
      },
      invalidatesTags: ["Masters"],
    }),
    deactivateMasterBuyer: builder.mutation({
      async queryFn(buyerId: number) {
        return request(async () => {
          const response = await api.post("/masters/buyers/" + buyerId + "/deactivate")
          return { data: response.data.data as { id: number; status: string } }
        })
      },
      invalidatesTags: ["Masters", "Merchandise"],
    }),

    getMasterSuppliers: builder.query({
      queryFn: async (filters?: {
        search?: string
        supplierType?: string
        activeOnly?: boolean
      }) => {
        return request(async () => {
          const response = await api.get("/masters/suppliers", {
            params: {
              ...(filters?.search ? { search: filters.search } : {}),
              ...(filters?.supplierType ? { supplier_type: filters.supplierType } : {}),
              ...(filters?.activeOnly ? { active_only: 1 } : {}),
            },
          })

          return { data: response.data.data as MasterSupplier[] }
        })
      },
      providesTags: ["Masters"],
    }),
    createMasterSupplier: builder.mutation({
      async queryFn(payload: {
        supplier_code: string
        supplier_name: string
        supplier_type: string
        country?: string
        address?: string
        default_currency?: string
        lead_time_days?: number
        notes?: string
      }) {
        return request(async () => {
          const response = await api.post("/masters/suppliers", pruneEmpty(payload))
          return { data: response.data.data as { id: number; supplier_code: string } }
        })
      },
      invalidatesTags: ["Masters", "Yarn", "Store"],
    }),
    updateMasterSupplier: builder.mutation({
      async queryFn(input: {
        id: number
        supplier_name?: string
        supplier_type?: string
        country?: string
        address?: string
        default_currency?: string
        lead_time_days?: number
        rating?: number
        notes?: string
        status?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/masters/suppliers/" + id, pruneEmpty(payload))
          return { data: response.data.data as { id: number } }
        })
      },
      invalidatesTags: ["Masters", "Yarn", "Store"],
    }),
    deactivateMasterSupplier: builder.mutation({
      async queryFn(supplierId: number) {
        return request(async () => {
          const response = await api.post("/masters/suppliers/" + supplierId + "/deactivate")
          return { data: response.data.data as { id: number; status: string } }
        })
      },
      invalidatesTags: ["Masters", "Yarn", "Store"],
    }),

    getMasterStyles: builder.query({
      queryFn: async (filters?: { buyerId?: number; search?: string }) => {
        return request(async () => {
          const response = await api.get("/masters/styles", {
            params: {
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as MasterStyle[] }
        })
      },
      providesTags: ["Masters"],
    }),
    createMasterStyle: builder.mutation({
      async queryFn(payload: {
        style_no: string
        style_name: string
        buyer_id: number
        season_id?: number
        gauge_id?: number
        quality?: string
        description?: string
      }) {
        return request(async () => {
          const response = await api.post("/masters/styles", pruneEmpty(payload))
          return { data: response.data.data as { id: number; style_no: string } }
        })
      },
      invalidatesTags: ["Masters", "Merchandise"],
    }),
    updateMasterStyle: builder.mutation({
      async queryFn(input: {
        id: number
        style_name?: string
        season_id?: number
        gauge_id?: number
        quality?: string
        description?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/masters/styles/" + id, pruneEmpty(payload))
          return { data: response.data.data as { id: number } }
        })
      },
      invalidatesTags: ["Masters", "Merchandise"],
    }),

    getMasterMaterials: builder.query({
      queryFn: async (filters?: {
        category?: string
        search?: string
        activeOnly?: boolean
      }) => {
        return request(async () => {
          const response = await api.get("/masters/materials", {
            params: {
              ...(filters?.category ? { category: filters.category } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
              ...(filters?.activeOnly ? { active_only: 1 } : {}),
            },
          })

          return { data: response.data.data as MasterMaterial[] }
        })
      },
      providesTags: ["Masters"],
    }),
    createMasterMaterial: builder.mutation({
      async queryFn(payload: {
        material_code: string
        material_name: string
        material_category: string
        uom_id: number
        type_id?: number
        composition?: string
        count_or_spec?: string
        colour_id?: number
        reorder_level?: number
      }) {
        return request(async () => {
          const response = await api.post("/masters/materials", pruneEmpty(payload))
          return { data: response.data.data as { id: number; material_code: string } }
        })
      },
      invalidatesTags: ["Masters", "Yarn", "Store"],
    }),
    updateMasterMaterial: builder.mutation({
      async queryFn(input: {
        id: number
        material_name?: string
        material_category?: string
        uom_id?: number
        type_id?: number
        composition?: string
        count_or_spec?: string
        colour_id?: number
        reorder_level?: number
        is_active?: boolean
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/masters/materials/" + id, pruneEmpty(payload))
          return { data: response.data.data as { id: number } }
        })
      },
      invalidatesTags: ["Masters", "Yarn", "Store"],
    }),

    // ----------------------------------------- what one garment takes

    getDesignRequests: builder.query({
      queryFn: async (filters?: {
        poId?: number
        status?: string
        queue?: "design" | "merchandising" | "all"
        includeSuperseded?: boolean
      }) => {
        return request(async () => {
          const response = await api.get("/design-requests", {
            params: {
              per_page: 200,
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.queue ? { queue: filters.queue } : {}),
              ...(filters?.includeSuperseded ? { include_superseded: 1 } : {}),
            },
          })

          return { data: response.data.data as DesignRequest[] }
        })
      },
      providesTags: ["Design"],
    }),
    getDesignRequest: builder.query({
      queryFn: async (requestId: number) => {
        return request(async () => {
          const response = await api.get("/design-requests/" + requestId)
          return { data: response.data.data as DesignRequest }
        })
      },
      providesTags: ["Design"],
    }),
    getDesignQueueSummary: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/design-requests/summary")
          return { data: response.data.data as DesignQueueSummary }
        })
      },
      providesTags: ["Design"],
    }),
    createStyleDesignRequests: builder.mutation({
      async queryFn(payload: { style_ids?: number[]; new_style_numbers?: string[]; buyer_id?: number; remarks?: string }) {
        return request(async () => {
          const response = await api.post("/design-requests/styles", pruneEmpty(payload))
          return { data: response.data.data as { created: string[]; already_requested: string[] } }
        })
      },
      invalidatesTags: (result, _error, payload) => result
        ? ["Design", "Merchandise", ...(payload.new_style_numbers ? ["Masters" as const] : [])]
        : [],
    }),
    /** The lines are replaced whole: a sheet is reviewed as a document. */
    replaceDesignLines: builder.mutation({
      async queryFn(input: {
        id: number
        sheet_details?: DesignSheetDetails
        lines: Array<{
          source_item_id?: number
          material_id?: number
          uom_id?: number
          consumption_per_unit: number
          colour_id?: number
          size_id?: number
          yarn_count?: string
          combo_name?: string | null
          yarn_colour_name?: string | null
          yarn_colour_code?: string | null
          yarn_composition?: string | null
          wastage_pct?: number
          remarks?: string
        }>
      }) {
        return request(async () => {
          const response = await api.put("/design-requests/" + input.id + "/lines", {
            lines: input.lines,
            sheet_details: input.sheet_details,
          })

          return { data: response.data.data as DesignRequest }
        })
      },
      invalidatesTags: ["Design"],
    }),
    getDesignYarnBreakdowns: builder.query<DesignYarnBreakdown[], number>({
      async queryFn(id) {
        return request(async () => {
          const response = await api.get("/design-requests/" + id + "/breakdowns")
          return { data: response.data.data }
        })
      },
      providesTags: (_result, _error, id) => [{ type: "Design", id: `breakdowns-${id}` }],
    }),
    saveDesignYarnBreakdown: builder.mutation<DesignYarnBreakdown, { id: number; breakdown: DesignYarnBreakdown }>({
      async queryFn({ id, breakdown }) {
        return request(async () => {
          const response = await api.put("/design-requests/" + id + "/breakdowns", breakdown)
          return { data: response.data.data }
        })
      },
      invalidatesTags: (_result, _error, { id }) => [{ type: "Design", id: `breakdowns-${id}` }],
    }),
    submitDesignRequest: builder.mutation({
      async queryFn(requestId: number) {
        return request(async () => {
          const response = await api.post("/design-requests/" + requestId + "/submit")
          return { data: response.data.data as DesignRequest }
        })
      },
      invalidatesTags: ["Design"],
    }),
    approveDesignRequest: builder.mutation({
      async queryFn(requestId: number) {
        return request(async () => {
          const response = await api.post("/design-requests/" + requestId + "/approve")
          return { data: response.data.data as DesignRequest }
        })
      },
      invalidatesTags: ["Design", "Requirement"],
    }),
    rejectDesignRequest: builder.mutation({
      async queryFn(input: { id: number; reason: string }) {
        return request(async () => {
          const response = await api.post("/design-requests/" + input.id + "/reject", {
            reason: input.reason,
          })

          return { data: response.data.data as DesignRequest }
        })
      },
      invalidatesTags: ["Design"],
    }),
    /** A new revision starting from the approved one, which stays as it was. */
    reviseDesignRequest: builder.mutation({
      async queryFn(input: { id: number; reason: string }) {
        return request(async () => {
          const response = await api.post("/design-requests/" + input.id + "/revise", {
            reason: input.reason,
          })

          return { data: response.data.data as DesignRequest }
        })
      },
      invalidatesTags: ["Design"],
    }),

    // ---------------------------------- the ledger and the hand-overs

    /** The nine floors, in the order work passes through them. */
    getProductionStages: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/production/stages")
          return { data: response.data.data as ProductionStageRow[] }
        })
      },
      providesTags: ["Production"],
    }),
    getStockMovements: builder.query({
      queryFn: async (filters?: {
        stockItemId?: number
        materialId?: number
        poId?: number
        movementType?: string
        fromDate?: string
        toDate?: string
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/stock/movements", {
            params: {
              per_page: 200,
              ...(filters?.stockItemId ? { stock_item_id: filters.stockItemId } : {}),
              ...(filters?.materialId ? { material_id: filters.materialId } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.movementType ? { movement_type: filters.movementType } : {}),
              ...(filters?.fromDate ? { from_date: filters.fromDate } : {}),
              ...(filters?.toDate ? { to_date: filters.toDate } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as StockMovementRow[] }
        })
      },
      providesTags: ["Stock"],
    }),
    /** One lot's whole story, oldest first, with the balance after each entry. */
    getLotHistory: builder.query({
      queryFn: async (stockItemId: number) => {
        return request(async () => {
          const response = await api.get("/stock/lots/" + stockItemId + "/history")
          return { data: response.data.data as LotHistory }
        })
      },
      providesTags: ["Stock"],
    }),

    getTransfers: builder.query({
      queryFn: async (filters?: {
        poId?: number
        toStageId?: number
        status?: string
        openOnly?: boolean
      }) => {
        return request(async () => {
          const response = await api.get("/transfers", {
            params: {
              per_page: 200,
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.toStageId ? { to_stage_id: filters.toStageId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.openOnly ? { open_only: 1 } : {}),
            },
          })

          return { data: response.data.data as ProductionTransferRow[] }
        })
      },
      providesTags: ["Production"],
    }),
    getTransferSummary: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/transfers/summary")
          return { data: response.data.data as TransferSummary }
        })
      },
      providesTags: ["Production"],
    }),
    createTransfer: builder.mutation({
      async queryFn(payload: {
        po_id: number
        to_stage_id: number
        transferred_qty: number
        from_stage_id?: number
        transfer_date?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/transfers", pruneEmpty(payload))
          return { data: response.data.data as ProductionTransferRow }
        })
      },
      invalidatesTags: ["Production"],
    }),
    /** The receiving floor's own count, which is what gets recorded. */
    receiveTransfer: builder.mutation({
      async queryFn(input: { id: number; received_qty: number; remarks?: string }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/transfers/" + id + "/receive", pruneEmpty(payload))
          return { data: response.data.data as ProductionTransferRow }
        })
      },
      invalidatesTags: ["Production"],
    }),
    /**
     * Close a dispute by explaining it.
     *
     * The counts stay exactly as they were taken — rewriting one to make them
     * agree is how a floor's losses stop being visible.
     */
    settleTransfer: builder.mutation({
      async queryFn(input: { id: number; explanation: string }) {
        return request(async () => {
          const response = await api.post("/transfers/" + input.id + "/settle", {
            explanation: input.explanation,
          })

          return { data: response.data.data as ProductionTransferRow }
        })
      },
      invalidatesTags: ["Production"],
    }),

    // --------------------------------------------------- the notifications

    getNotifications: builder.query({
      queryFn: async (filters?: { unreadOnly?: boolean; category?: string; limit?: number }) => {
        return request(async () => {
          const response = await api.get("/notifications", {
            params: {
              ...(filters?.unreadOnly ? { unread_only: 1 } : {}),
              ...(filters?.category ? { category: filters.category } : {}),
              ...(filters?.limit ? { limit: filters.limit } : {}),
            },
          })

          return { data: response.data.data as AppNotification[] }
        })
      },
      providesTags: ["Notifications"],
    }),
    /** Its own endpoint because it is polled and the list is not. */
    getNotificationCount: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/notifications/unread-count")
          return { data: response.data.data as NotificationCount }
        })
      },
      providesTags: ["Notifications"],
    }),
    markNotificationRead: builder.mutation({
      async queryFn(notificationId: number) {
        return request(async () => {
          const response = await api.post("/notifications/" + notificationId + "/read")
          return { data: response.data.data as { id: number; is_read: boolean } }
        })
      },
      invalidatesTags: ["Notifications"],
    }),
    markAllNotificationsRead: builder.mutation({
      async queryFn() {
        return request(async () => {
          const response = await api.post("/notifications/read-all")
          return { data: response.data.data as { marked: number } }
        })
      },
      invalidatesTags: ["Notifications"],
    }),
    /** Off this person's bell; it stays in the record and on everyone else's. */
    clearNotification: builder.mutation({
      async queryFn(notificationId: number) {
        return request(async () => {
          const response = await api.post("/notifications/" + notificationId + "/clear")
          return { data: response.data.data as { id: number; cleared: boolean } }
        })
      },
      invalidatesTags: ["Notifications"],
    }),
    clearAllNotifications: builder.mutation({
      async queryFn() {
        return request(async () => {
          const response = await api.post("/notifications/clear-all")
          return { data: response.data.data as { cleared: number } }
        })
      },
      invalidatesTags: ["Notifications"],
    }),

    getNotificationRules: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/notification-rules")
          return { data: response.data.data as NotificationRule[] }
        })
      },
      providesTags: ["Notifications"],
    }),
    updateNotificationRule: builder.mutation({
      async queryFn(input: {
        id: number
        notify_role_id?: number
        notify_creator?: boolean
        notification_type?: NotificationTone
        threshold_value?: number
        is_active?: boolean
        event_name?: string
        description?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/notification-rules/" + id, payload)
          return { data: response.data.data as NotificationRule[] }
        })
      },
      invalidatesTags: ["Notifications"],
    }),

    // ------------------------------------ the shape of a buyer's order

    getPoStructure: builder.query({
      queryFn: async (poId: number) => {
        return request(async () => {
          const response = await api.get("/orders/" + poId + "/structure")
          return { data: response.data.data as PoStructure }
        })
      },
      providesTags: ["Merchandise"],
    }),
    getParties: builder.query({
      queryFn: async (filters?: { buyerId?: number; partyType?: string; search?: string }) => {
        return request(async () => {
          const response = await api.get("/parties", {
            params: {
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.partyType ? { party_type: filters.partyType } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as PartyRecord[] }
        })
      },
      providesTags: ["Merchandise"],
    }),
    createParty: builder.mutation({
      async queryFn(payload: {
        party_name: string
        party_type: string
        party_code?: string
        buyer_id?: number
        contact_person?: string
        phone?: string
        email?: string
        address?: string
        country?: string
        country_code?: string
      }) {
        return request(async () => {
          const response = await api.post("/parties", pruneEmpty(payload))
          return { data: response.data.data as { id: number; party_name: string } }
        })
      },
      invalidatesTags: ["Merchandise"],
    }),

    /**
     * Each part is replaced whole.
     *
     * These come off a document as a set, so a re-read is a new set rather than
     * an edit of the old one — merging two sets of countries by hand is how a
     * country stays behind after the buyer has dropped it.
     */
    replacePoReferences: builder.mutation({
      async queryFn(input: {
        poId: number
        references: Array<{
          ref_type: string
          ref_value: string
          ref_label?: string
          is_primary?: boolean
        }>
      }) {
        return request(async () => {
          const response = await api.put("/orders/" + input.poId + "/references", {
            references: input.references,
          })

          return { data: response.data.data as PoStructure }
        })
      },
      invalidatesTags: ["Merchandise"],
    }),
    replacePoParties: builder.mutation({
      async queryFn(input: {
        poId: number
        parties: Array<{
          role_type: PartyRoleType
          party_id?: number
          party_name?: string
          address?: string
          country?: string
          contact_person?: string
          po_item_id?: number
          distribution_id?: number
        }>
      }) {
        return request(async () => {
          const response = await api.put("/orders/" + input.poId + "/parties", {
            parties: input.parties,
          })

          return { data: response.data.data as PoStructure }
        })
      },
      invalidatesTags: ["Merchandise"],
    }),
    replacePoDistributions: builder.mutation({
      async queryFn(input: {
        poId: number
        distributions: Array<{
          country_code?: string
          country_name?: string
          assortment_code?: string
          colourway?: string
          colour_id?: number
          ship_to_party_id?: number
          distribution_qty?: number
          port_of_loading?: string
          transport_mode?: string
          cargo_closing_date?: string
          cancel_date?: string
          delivery_date?: string
          remarks?: string
        }>
      }) {
        return request(async () => {
          const response = await api.put("/orders/" + input.poId + "/distributions", {
            distributions: input.distributions,
          })

          return { data: response.data.data as PoStructure }
        })
      },
      invalidatesTags: ["Merchandise"],
    }),
    replacePoPacking: builder.mutation({
      async queryFn(input: {
        poId: number
        packing: Array<{
          distribution_id?: number
          po_item_id?: number
          box_no?: string
          carton_no?: string
          pack_type?: string
          colour_id?: number
          size_id?: number
          ean_code?: string
          qty_per_box?: number
          box_count?: number
          packs_per_bundle?: number
          net_weight_kg?: number
          gross_weight_kg?: number
          carton_dimensions?: string
        }>
      }) {
        return request(async () => {
          const response = await api.put("/orders/" + input.poId + "/packing", {
            packing: input.packing,
          })

          return { data: response.data.data as PoStructure }
        })
      },
      invalidatesTags: ["Merchandise"],
    }),
    replaceLinePrices: builder.mutation({
      async queryFn(input: {
        poItemId: number
        prices: Array<{
          price_type: string
          amount: number
          currency_code?: string
          is_total?: boolean
        }>
      }) {
        return request(async () => {
          const response = await api.put("/order-lines/" + input.poItemId + "/prices", {
            prices: input.prices,
          })

          return { data: response.data.data as PoStructure }
        })
      },
      invalidatesTags: ["Merchandise"],
    }),
    replaceLineCodes: builder.mutation({
      async queryFn(input: {
        poItemId: number
        codes: Array<{ code_type: string; code_value: string }>
      }) {
        return request(async () => {
          const response = await api.put("/order-lines/" + input.poItemId + "/codes", {
            codes: input.codes,
          })

          return { data: response.data.data as PoStructure }
        })
      },
      invalidatesTags: ["Merchandise"],
    }),

    // ----------------------------------------------------------- the store

    getStoreDashboard: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/store/dashboard")
          return { data: response.data.data as StoreDashboard }
        })
      },
      providesTags: ["Store"],
    }),
    getStoreOrders: builder.query({
      queryFn: async (filters?: { inspectionStatus?: string; search?: string }) => {
        return request(async () => {
          const response = await api.get("/store/orders", {
            params: {
              ...(filters?.inspectionStatus ? { inspection_status: filters.inspectionStatus } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as StoreOrderSnapshot[] }
        })
      },
      providesTags: ["Store"],
    }),
    updateStoreOrder: builder.mutation({
      async queryFn(input: { poId: number; eta?: string; supplier_id?: number; remarks?: string }) {
        const { poId, ...payload } = input

        return request(async () => {
          const response = await api.patch("/store/orders/" + poId, pruneEmpty(payload))
          return { data: response.data.data as { po_id: number } }
        })
      },
      invalidatesTags: ["Store"],
    }),

    getStoreReceipts: builder.query({
      queryFn: async (filters?: {
        poId?: number
        status?: string
        awaitingOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/store/receipts", {
            params: {
              per_page: 200,
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.awaitingOnly ? { awaiting_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as StoreReceipt[] }
        })
      },
      providesTags: ["Store"],
    }),
    /** A delivery at the gate. Nothing is stock until a line is inspected. */
    createStoreReceipt: builder.mutation({
      async queryFn(payload: {
        po_id: number
        supplier_id: number
        location_id: number
        lines: Array<{
          material_id: number
          uom_id: number
          received_qty: number
          remarks?: string
        }>
        supplier_order_id?: number
        challan_no?: string
        batch_number?: string
        receive_date?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/store/receipts", pruneEmpty(payload))
          return { data: response.data.data as StoreReceipt }
        })
      },
      invalidatesTags: ["Store"],
    }),
    /** The verdict on one line — and the thing that puts it on the shelf. */
    inspectStoreLine: builder.mutation({
      async queryFn(input: {
        lineId: number
        accepted_qty: number
        rejected_qty?: number
        rejection_reason?: string
        remarks?: string
      }) {
        const { lineId, ...payload } = input

        return request(async () => {
          const response = await api.post(
            "/store/receipt-lines/" + lineId + "/inspect",
            pruneEmpty(payload)
          )

          return { data: response.data.data as StoreReceipt }
        })
      },
      invalidatesTags: ["Store"],
    }),
    getStoreInspections: builder.query({
      queryFn: async (filters?: {
        receiptId?: number
        inspectionStatus?: string
        rejectedOnly?: boolean
      }) => {
        return request(async () => {
          const response = await api.get("/store/inspections", {
            params: {
              per_page: 200,
              ...(filters?.receiptId ? { receipt_id: filters.receiptId } : {}),
              ...(filters?.inspectionStatus ? { inspection_status: filters.inspectionStatus } : {}),
              ...(filters?.rejectedOnly ? { rejected_only: 1 } : {}),
            },
          })

          return { data: response.data.data as StoreInspectionRow[] }
        })
      },
      providesTags: ["Store"],
    }),

    getStoreRequisitions: builder.query({
      queryFn: async (filters?: { status?: string; stage?: string; openOnly?: boolean }) => {
        return request(async () => {
          const response = await api.get("/store/requisitions", {
            params: {
              per_page: 200,
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.stage ? { stage: filters.stage } : {}),
              ...(filters?.openOnly ? { open_only: 1 } : {}),
            },
          })

          return { data: response.data.data as StoreRequisitionRow[] }
        })
      },
      providesTags: ["Store", "Production"],
    }),
    approveStoreRequisition: builder.mutation({
      async queryFn(requisitionId: number) {
        return request(async () => {
          const response = await api.post("/store/requisitions/" + requisitionId + "/approve")
          return { data: response.data.data as { id: number; status: string } }
        })
      },
      invalidatesTags: ["Store", "Production"],
    }),

    getStoreIssues: builder.query({
      queryFn: async (filters?: { poId?: number; requisitionId?: number; stage?: string }) => {
        return request(async () => {
          const response = await api.get("/store/issues", {
            params: {
              per_page: 200,
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.requisitionId ? { requisition_id: filters.requisitionId } : {}),
              ...(filters?.stage ? { stage: filters.stage } : {}),
            },
          })

          return { data: response.data.data as StoreIssueRow[] }
        })
      },
      providesTags: ["Store", "Production"],
    }),
    /**
     * Hand the goods over.
     *
     * Naming the requisition line is what makes the floor's request fill up as
     * the goods leave, so the store does not send them twice.
     */
    createStoreIssue: builder.mutation({
      async queryFn(payload: {
        lines: Array<{
          stock_item_id: number
          issued_qty: number
          requisition_line_id?: number
          remarks?: string
        }>
        to_location_id: number
        requisition_id?: number
        po_id?: number
        to_stage?: string
        issue_date?: string
        received_by_name?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/store/issues", pruneEmpty(payload))
          return { data: response.data.data as StoreIssueRow }
        })
      },
      invalidatesTags: ["Store", "Production"],
    }),

    getStoreInventory: builder.query({
      queryFn: async (filters?: {
        materialId?: number
        poId?: number
        inStockOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/store/inventory", {
            params: {
              ...(filters?.materialId ? { material_id: filters.materialId } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.inStockOnly ? { in_stock_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as StoreStockRow[] }
        })
      },
      providesTags: ["Store"],
    }),

    // ------------------------------------------------------------ the yarn

    getYarnDashboard: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/yarn/dashboard")
          return { data: response.data.data as YarnDashboard }
        })
      },
      providesTags: ["Yarn"],
    }),

    getYarnRequests: builder.query({
      queryFn: async (filters?: {
        poId?: number
        status?: string
        openOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/yarn/requests", {
            params: {
              per_page: 200,
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.openOnly ? { open_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as YarnCheckRequest[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    getYarnRequest: builder.query({
      queryFn: async (requestId: number) => {
        return request(async () => {
          const response = await api.get("/yarn/requests/" + requestId)
          return { data: response.data.data as YarnCheckRequestDetail }
        })
      },
      providesTags: ["Yarn"],
    }),
    createYarnRequest: builder.mutation({
      async queryFn(payload: {
        po_id: number
        yarn_composition: string
        uom_id: number
        required_qty: number
        material_id?: number
        colour_id?: number
        required_by_date?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/yarn/requests", pruneEmpty(payload))
          return { data: response.data.data as YarnCheckRequest }
        })
      },
      invalidatesTags: ["Yarn"],
    }),
    /** The store's answer. The shortfall follows from it; nobody types one. */
    recordYarnAvailability: builder.mutation({
      async queryFn(input: {
        id: number
        available_qty: number
        material_id?: number
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/yarn/requests/" + id + "/availability", payload)
          return { data: response.data.data as YarnCheckRequest }
        })
      },
      invalidatesTags: ["Yarn"],
    }),

    createYarnQuotation: builder.mutation({
      async queryFn(input: {
        id: number
        supplier_id: number
        unit_price: number
        quoted_qty?: number
        item_category?: string
        item_description?: string
        currency_code?: string
        lead_time_days?: number
        valid_until?: string
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post(
            "/yarn/requests/" + id + "/quotations",
            pruneEmpty(payload)
          )

          return { data: response.data.data as YarnQuotation }
        })
      },
      invalidatesTags: ["Yarn"],
    }),
    selectYarnQuotation: builder.mutation({
      async queryFn(quotationId: number) {
        return request(async () => {
          const response = await api.post("/yarn/quotations/" + quotationId + "/select")
          return { data: response.data.data as YarnQuotation }
        })
      },
      invalidatesTags: ["Yarn"],
    }),

    getYarnOrders: builder.query({
      queryFn: async (filters?: {
        supplierId?: number
        poId?: number
        status?: string
        liveOnly?: boolean
        overdueOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/yarn/orders", {
            params: {
              per_page: 200,
              ...(filters?.supplierId ? { supplier_id: filters.supplierId } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.liveOnly ? { live_only: 1 } : {}),
              ...(filters?.overdueOnly ? { overdue_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as YarnSupplierOrder[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    getYarnOrder: builder.query({
      queryFn: async (orderId: number) => {
        return request(async () => {
          const response = await api.get("/yarn/orders/" + orderId)
          return { data: response.data.data as YarnSupplierOrderDetail }
        })
      },
      providesTags: ["Yarn"],
    }),
    createYarnOrder: builder.mutation({
      async queryFn(payload: {
        ordered_qty: number
        supplier_id?: number
        quotation_id?: number
        request_id?: number
        po_id?: number
        material_id?: number
        item_category?: string
        yarn_type?: string
        item_name?: string
        colour_id?: number
        uom_id?: number
        unit_price?: number
        currency_code?: string
        expected_arrival?: string
        status?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/yarn/orders", pruneEmpty(payload))
          return { data: response.data.data as YarnSupplierOrder }
        })
      },
      invalidatesTags: ["Yarn"],
    }),
    updateYarnOrder: builder.mutation({
      async queryFn(input: {
        id: number
        expected_arrival?: string
        delivery_date?: string
        status?: string
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/yarn/orders/" + id, pruneEmpty(payload))
          return { data: response.data.data as YarnSupplierOrder }
        })
      },
      invalidatesTags: ["Yarn"],
    }),

    getYarnBatches: builder.query({
      queryFn: async (filters?: {
        supplierOrderId?: number
        inspectionStatus?: string
        awaitingOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/yarn/batches", {
            params: {
              per_page: 200,
              ...(filters?.supplierOrderId ? { supplier_order_id: filters.supplierOrderId } : {}),
              ...(filters?.inspectionStatus ? { inspection_status: filters.inspectionStatus } : {}),
              ...(filters?.awaitingOnly ? { awaiting_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as YarnDeliveryBatch[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    /** A lot at the gate. Arriving is not receiving: no stock moves yet. */
    recordYarnArrival: builder.mutation({
      async queryFn(input: {
        id: number
        batch_number: string
        quantity: number
        challan_no?: string
        po_id?: number
        uom_id?: number
        delivery_date?: string
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/yarn/orders/" + id + "/batches", pruneEmpty(payload))
          return { data: response.data.data as YarnDeliveryBatch }
        })
      },
      invalidatesTags: ["Yarn"],
    }),
    /** The verdict, and the thing that actually puts the lot in stock. */
    inspectYarnBatch: builder.mutation({
      async queryFn(input: {
        id: number
        accepted_qty: number
        rejected_qty?: number
        location_id?: number
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/yarn/batches/" + id + "/inspect", pruneEmpty(payload))
          return { data: response.data.data as YarnDeliveryBatch }
        })
      },
      invalidatesTags: ["Yarn", "Production"],
    }),

    getSwatchCards: builder.query({
      queryFn: async (filters?: {
        poId?: number
        approvalStatus?: string
        pendingOnly?: boolean
      }) => {
        return request(async () => {
          const response = await api.get("/yarn/swatches", {
            params: {
              per_page: 200,
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.approvalStatus ? { approval_status: filters.approvalStatus } : {}),
              ...(filters?.pendingOnly ? { pending_only: 1 } : {}),
            },
          })

          return { data: response.data.data as SwatchCard[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    submitSwatchCard: builder.mutation({
      async queryFn(payload: {
        po_id?: number
        supplier_order_id?: number
        batch_id?: number
        colour_id?: number
        submitted_at?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/yarn/swatches", pruneEmpty(payload))
          return { data: response.data.data as SwatchCard }
        })
      },
      invalidatesTags: ["Yarn"],
    }),
    /** The buyer's answer on shade — which is what opens or shuts the floor. */
    decideSwatchCard: builder.mutation({
      async queryFn(input: {
        id: number
        approval_status: "Approved" | "Rejected" | "Resubmit"
        reason?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/yarn/swatches/" + id + "/decision", payload)
          return { data: response.data.data as SwatchCard }
        })
      },
      invalidatesTags: ["Yarn"],
    }),

    getYarnTestReports: builder.query({
      queryFn: async (filters?: {
        batchId?: number
        swatchId?: number
        overallResult?: string
      }) => {
        return request(async () => {
          const response = await api.get("/yarn/test-reports", {
            params: {
              per_page: 200,
              ...(filters?.batchId ? { batch_id: filters.batchId } : {}),
              ...(filters?.swatchId ? { swatch_id: filters.swatchId } : {}),
              ...(filters?.overallResult ? { overall_result: filters.overallResult } : {}),
            },
          })

          return { data: response.data.data as YarnTestReport[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    createYarnTestReport: builder.mutation({
      async queryFn(payload: {
        overall_result: "Pass" | "Fail" | "Conditional Pass"
        batch_id?: number
        inspection_id?: number
        swatch_id?: number
        test_category?: string
        tested_at?: string
        remarks?: string
        parameters?: Array<{
          parameter_name: string
          measured_value: string
          tolerance_min?: number
          tolerance_max?: number
          result: "Pass" | "Fail"
        }>
      }) {
        return request(async () => {
          const response = await api.post("/yarn/test-reports", pruneEmpty(payload))
          return { data: response.data.data as YarnTestReport }
        })
      },
      invalidatesTags: ["Yarn"],
    }),

    getYarnInventory: builder.query({
      queryFn: async (filters?: {
        locationCode?: string
        supplierId?: number
        poId?: number
        lowOnly?: boolean
        inStockOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/yarn/inventory", {
            params: {
              ...(filters?.locationCode ? { location_code: filters.locationCode } : {}),
              ...(filters?.supplierId ? { supplier_id: filters.supplierId } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.lowOnly ? { low_only: 1 } : {}),
              ...(filters?.inStockOnly ? { in_stock_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as YarnInventoryRow[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    /** Lead times against what was agreed, and lots rejected as a share. */
    getSupplierPerformance: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/yarn/supplier-performance")
          return { data: response.data.data as SupplierPerformanceRow[] }
        })
      },
      providesTags: ["Yarn"],
    }),

    getIssuableLots: builder.query({
      queryFn: async (filters?: { poId?: number; materialId?: number }) => {
        return request(async () => {
          const response = await api.get("/yarn/issuable-lots", {
            params: {
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.materialId ? { material_id: filters.materialId } : {}),
            },
          })

          return { data: response.data.data as IssuableLot[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    getYarnIssues: builder.query({
      queryFn: async (filters?: { poId?: number; status?: string }) => {
        return request(async () => {
          const response = await api.get("/yarn/issues", {
            params: {
              per_page: 200,
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
            },
          })

          return { data: response.data.data as YarnIssue[] }
        })
      },
      providesTags: ["Yarn"],
    }),
    createYarnIssue: builder.mutation({
      async queryFn(payload: {
        lines: Array<{ stock_item_id: number; issued_qty: number; remarks?: string }>
        po_id?: number
        to_location_id?: number
        issue_date?: string
        received_by_name?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/yarn/issues", pruneEmpty(payload))
          return { data: response.data.data as YarnIssue }
        })
      },
      invalidatesTags: ["Yarn", "Production"],
    }),

    // -------------------------------------------------------- the capacity

    getCapacityPools: builder.query({
      queryFn: async (filters?: {
        unitId?: number
        gaugeId?: number
        fromMonth?: string
        toMonth?: string
      }) => {
        return request(async () => {
          const response = await api.get("/capacity", {
            params: {
              per_page: 200,
              ...(filters?.unitId ? { unit_id: filters.unitId } : {}),
              ...(filters?.gaugeId ? { gauge_id: filters.gaugeId } : {}),
              ...(filters?.fromMonth ? { from_month: filters.fromMonth } : {}),
              ...(filters?.toMonth ? { to_month: filters.toMonth } : {}),
            },
          })

          return { data: response.data.data as CapacityPoolRow[] }
        })
      },
      providesTags: ["Capacity"],
    }),
    getCapacityPool: builder.query({
      queryFn: async (capacityId: number) => {
        return request(async () => {
          const response = await api.get("/capacity/" + capacityId)
          return { data: response.data.data as CapacityPoolDetail }
        })
      },
      providesTags: ["Capacity"],
    }),
    getCapacityTotals: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/capacity/summary")
          return { data: response.data.data as CapacityTotals }
        })
      },
      providesTags: ["Capacity"],
    }),
    getMachines: builder.query({
      queryFn: async (filters?: { unitId?: number; gaugeId?: number; status?: string }) => {
        return request(async () => {
          const response = await api.get("/capacity/machines", {
            params: {
              ...(filters?.unitId ? { unit_id: filters.unitId } : {}),
              ...(filters?.gaugeId ? { gauge_id: filters.gaugeId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
            },
          })

          return { data: response.data.data as MachineRow[] }
        })
      },
      providesTags: ["Capacity"],
    }),
    getStandardMinutes: builder.query({
      queryFn: async (filters?: { styleId?: number }) => {
        return request(async () => {
          const response = await api.get("/capacity/standard-minutes", {
            params: filters?.styleId ? { style_id: filters.styleId } : {},
          })

          return { data: response.data.data as StandardMinutesRow[] }
        })
      },
      providesTags: ["Capacity"],
    }),
    openCapacityMonth: builder.mutation({
      async queryFn(payload: {
        unit_id: number
        gauge_id: number
        capacity_month: string
        prod_stage_id?: number
        machine_count?: number
        working_days?: number
        shifts_per_day?: number
        minutes_per_shift?: number
        efficiency_pct?: number
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/capacity", pruneEmpty(payload))
          return { data: response.data.data as CapacityPoolRow }
        })
      },
      invalidatesTags: ["Capacity"],
    }),
    reviseCapacityMonth: builder.mutation({
      async queryFn(input: {
        id: number
        machine_count?: number
        working_days?: number
        shifts_per_day?: number
        minutes_per_shift?: number
        efficiency_pct?: number
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/capacity/" + id, pruneEmpty(payload))
          return { data: response.data.data as CapacityPoolRow }
        })
      },
      invalidatesTags: ["Capacity"],
    }),
    /**
     * Book an order onto a month.
     *
     * The standard minutes come from the style unless stated. A style that has
     * never been measured is refused rather than guessed at: a plan built on a
     * guessed figure is a plan built on nothing.
     */
    allocateCapacity: builder.mutation({
      async queryFn(payload: {
        capacity_id: number
        allocated_qty: number
        po_id?: number
        booking_id?: number
        sam_minutes?: number
        planned_start_date?: string
        planned_end_date?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/capacity/allocations", pruneEmpty(payload))
          return { data: response.data.data as CapacityAllocationRow }
        })
      },
      invalidatesTags: ["Capacity"],
    }),
    /** Releasing minutes is a status change: the month remembers the promise. */
    setAllocationStatus: builder.mutation({
      async queryFn(input: { id: number; status: string; reason?: string }) {
        return request(async () => {
          const response = await api.patch("/capacity/allocations/" + input.id, {
            status: input.status,
            ...(input.reason ? { reason: input.reason } : {}),
          })

          return { data: response.data.data as { id: number; status: string } }
        })
      },
      invalidatesTags: ["Capacity"],
    }),

    // --------------------------------------------------------- the quality

    getInspections: builder.query({
      queryFn: async (filters?: {
        stage?: InspectionStage
        subjectType?: InspectionSubject
        verdict?: Verdict
        poId?: number
        standingFailures?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/inspections", {
            params: {
              per_page: 200,
              ...(filters?.stage ? { inspection_stage: filters.stage } : {}),
              ...(filters?.subjectType ? { subject_type: filters.subjectType } : {}),
              ...(filters?.verdict ? { verdict: filters.verdict } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.standingFailures ? { standing_failures: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as InspectionRow[] }
        })
      },
      providesTags: ["Quality"],
    }),
    getInspection: builder.query({
      queryFn: async (inspectionId: number) => {
        return request(async () => {
          const response = await api.get("/inspections/" + inspectionId)
          return { data: response.data.data as InspectionDetail }
        })
      },
      providesTags: ["Quality"],
    }),
    getQualityTotals: builder.query({
      queryFn: async (filters?: { from?: string; to?: string }) => {
        return request(async () => {
          const response = await api.get("/inspections/summary", {
            params: {
              ...(filters?.from ? { from: filters.from } : {}),
              ...(filters?.to ? { to: filters.to } : {}),
            },
          })

          return { data: response.data.data as QualityTotals }
        })
      },
      providesTags: ["Quality"],
    }),
    getDefectAnalysis: builder.query({
      queryFn: async (filters?: { from?: string; to?: string }) => {
        return request(async () => {
          const response = await api.get("/inspections/defect-analysis", {
            params: {
              ...(filters?.from ? { from: filters.from } : {}),
              ...(filters?.to ? { to: filters.to } : {}),
            },
          })

          return { data: response.data.data as DefectAnalysisRow[] }
        })
      },
      providesTags: ["Quality"],
    }),
    getQualityReference: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/inspections/reference")
          return { data: response.data.data as QualityReference }
        })
      },
      providesTags: ["Quality"],
    }),
    openInspection: builder.mutation({
      async queryFn(payload: {
        inspection_stage: InspectionStage
        subject_type: InspectionSubject
        lot_qty: number
        inspected_qty: number
        checkpoint_id?: number
        po_id?: number
        yarn_batch_id?: number
        store_receipt_id?: number
        progress_id?: number
        shipment_id?: number
        prod_stage_id?: number
        machine_id?: number
        passed_qty?: number
        rejected_qty?: number
        rework_qty?: number
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/inspections", pruneEmpty(payload))
          return { data: response.data.data as InspectionDetail }
        })
      },
      invalidatesTags: ["Quality"],
    }),
    /** Replaces the findings wholesale — a corrected count is a corrected sheet. */
    recordInspectionDefects: builder.mutation({
      async queryFn(input: { id: number; defects: InspectionDefectPayload[] }) {
        return request(async () => {
          const response = await api.put("/inspections/" + input.id + "/defects", {
            defects: input.defects,
          })

          return { data: response.data.data as InspectionDetail }
        })
      },
      invalidatesTags: ["Quality"],
    }),
    /**
     * Settle it.
     *
     * Deliberately takes nothing but the id: the verdict is worked out by the
     * database from the counts and the findings against the checkpoint's
     * limits. There is no verdict for a screen to send.
     */
    decideInspection: builder.mutation({
      async queryFn(inspectionId: number) {
        return request(async () => {
          const response = await api.post("/inspections/" + inspectionId + "/decide")
          return { data: response.data.data as InspectionDetail }
        })
      },
      invalidatesTags: ["Quality"],
    }),
    reinspect: builder.mutation({
      async queryFn(input: {
        id: number
        inspected_qty: number
        lot_qty?: number
        passed_qty?: number
        rejected_qty?: number
        rework_qty?: number
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/inspections/" + id + "/reinspect", pruneEmpty(payload))
          return { data: response.data.data as InspectionDetail }
        })
      },
      invalidatesTags: ["Quality"],
    }),
    /** Ship against a failure — recorded as a concession, with who decided. */
    concedeInspection: builder.mutation({
      async queryFn(input: { id: number; reason: string }) {
        return request(async () => {
          const response = await api.post("/inspections/" + input.id + "/concede", {
            reason: input.reason,
          })

          return { data: response.data.data as InspectionDetail }
        })
      },
      invalidatesTags: ["Quality"],
    }),

    // --------------------------------------------------------- the floors

    getProductionPlans: builder.query({
      queryFn: async (filters?: { stage?: ProductionStage; poId?: number; status?: string }) => {
        return request(async () => {
          const response = await api.get("/production/plans", {
            params: {
              per_page: 200,
              ...(filters?.stage ? { stage: filters.stage } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
            },
          })

          return { data: response.data.data as ProductionPlanRow[] }
        })
      },
      providesTags: ["Production"],
    }),
    createProductionPlan: builder.mutation({
      async queryFn(payload: {
        po_id: number
        stage: ProductionStage
        planned_qty: number
        planned_start_date?: string
        planned_end_date?: string
        machine_allocation?: string
        unit_id?: number
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/production/plans", pruneEmpty(payload))
          return { data: response.data.data as ProductionPlanRow }
        })
      },
      invalidatesTags: ["Production"],
    }),
    updateProductionPlan: builder.mutation({
      async queryFn(input: {
        id: number
        planned_qty?: number
        planned_start_date?: string
        planned_end_date?: string
        machine_allocation?: string
        status?: string
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/production/plans/" + id, pruneEmpty(payload))
          return { data: response.data.data as ProductionPlanRow }
        })
      },
      invalidatesTags: ["Production"],
    }),

    getProductionProgress: builder.query({
      queryFn: async (filters?: {
        stage?: ProductionStage
        poId?: number
        planId?: number
        from?: string
        to?: string
      }) => {
        return request(async () => {
          const response = await api.get("/production/progress", {
            params: {
              per_page: 200,
              ...(filters?.stage ? { stage: filters.stage } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.planId ? { plan_id: filters.planId } : {}),
              ...(filters?.from ? { from: filters.from } : {}),
              ...(filters?.to ? { to: filters.to } : {}),
            },
          })

          return { data: response.data.data as ProductionProgressRow[] }
        })
      },
      providesTags: ["Production"],
    }),
    /**
     * A shift's sheet.
     *
     * One shift is reported once — a second sheet for the same day and shift is
     * two answers to what the floor made, and the server refuses it. Good pieces
     * are worked out by the database from produced and rejected, so they are
     * never sent.
     */
    recordProductionProgress: builder.mutation({
      async queryFn(payload: {
        po_id: number
        stage: ProductionStage
        production_date: string
        shift?: string
        produced_qty: number
        rejected_qty?: number
        rework_qty?: number
        plan_id?: number
        manpower_count?: number
        machine_hours?: number
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/production/progress", pruneEmpty(payload))
          return { data: response.data.data as ProductionProgressRow }
        })
      },
      invalidatesTags: ["Production"],
    }),
    updateProductionProgress: builder.mutation({
      async queryFn(input: {
        id: number
        produced_qty?: number
        rejected_qty?: number
        rework_qty?: number
        manpower_count?: number
        machine_hours?: number
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/production/progress/" + id, pruneEmpty(payload))
          return { data: response.data.data as ProductionProgressRow }
        })
      },
      invalidatesTags: ["Production"],
    }),

    getFloorRequisitions: builder.query({
      queryFn: async (filters?: { stage?: ProductionStage; status?: string }) => {
        return request(async () => {
          const response = await api.get("/production/requisitions", {
            params: {
              per_page: 200,
              ...(filters?.stage ? { stage: filters.stage } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
            },
          })

          return { data: response.data.data as FloorRequisitionRow[] }
        })
      },
      providesTags: ["Production"],
    }),
    createStoreRequisition: builder.mutation({
      async queryFn(payload: {
        po_id: number
        stage: ProductionStage
        required_by_date?: string
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/production/requisitions", pruneEmpty(payload))
          return { data: response.data.data as FloorRequisitionRow }
        })
      },
      invalidatesTags: ["Production"],
    }),

    /** What the store actually gave the floor. Read-only here; the store issues. */
    getFloorIssues: builder.query({
      queryFn: async (filters?: { stage?: ProductionStage; status?: string }) => {
        return request(async () => {
          const response = await api.get("/production/issues", {
            params: {
              per_page: 200,
              ...(filters?.stage ? { stage: filters.stage } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
            },
          })

          return { data: response.data.data as FloorIssueRow[] }
        })
      },
      providesTags: ["Production"],
    }),

    getExports: builder.query({
      queryFn: async (filters?: { status?: string; outstandingOnly?: boolean; search?: string }) => {
        return request(async () => {
          const response = await api.get("/exports", {
            params: {
              per_page: 200,
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.outstandingOnly ? { outstanding_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as ExportRow[] }
        })
      },
      providesTags: ["Commercial"],
    }),
    getExport: builder.query({
      queryFn: async (exportId: number) => {
        return request(async () => {
          const response = await api.get("/exports/" + exportId)
          return { data: response.data.data as ExportDetail }
        })
      },
      providesTags: ["Commercial"],
    }),
    /** Shipments that have gone out with nobody documenting them. */
    getUndocumentedShipments: builder.query({
      queryFn: async () => {
        return request(async () => {
          const response = await api.get("/exports/undocumented")
          return { data: response.data.data as UndocumentedShipment[] }
        })
      },
      providesTags: ["Commercial"],
    }),
    openExportFile: builder.mutation({
      async queryFn(payload: {
        shipment_id: number
        export_lc_no?: string
        export_invoice_no?: string
        packing_list_no?: string
        bl_awb_no?: string
        coo_no?: string
        gsp_no?: string
        exp_form_no?: string
        customs_ref?: string
        currency_code?: string
        bank_id?: number
        remarks?: string
      }) {
        return request(async () => {
          const response = await api.post("/exports", pruneEmpty(payload))
          return { data: response.data.data as ExportDetail }
        })
      },
      invalidatesTags: ["Commercial"],
    }),
    updateExportFile: builder.mutation({
      async queryFn(input: { id: number } & Record<string, string | number | undefined>) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.patch("/exports/" + id, pruneEmpty(payload))
          return { data: response.data.data as ExportDetail }
        })
      },
      invalidatesTags: ["Commercial"],
    }),
    /**
     * Move the file to its next step.
     *
     * Documents sent with the step are kept, so the packing list can be typed
     * on the same screen that marks the set prepared.
     */
    advanceExportFile: builder.mutation({
      async queryFn(input: {
        id: number
        status: ExportStatus
        doc_submission_date?: string
        negotiation_date?: string
        realisation_date?: string
        realised_amount?: number
        currency_code?: string
        bank_id?: number
        export_invoice_no?: string
        packing_list_no?: string
        remarks?: string
      }) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post("/exports/" + id + "/advance", pruneEmpty(payload))
          return { data: response.data.data as ExportDetail }
        })
      },
      invalidatesTags: ["Commercial"],
    }),

    // ------------------------------------------------------- what is needed

    getRequirements: builder.query({
      queryFn: async (filters?: {
        sourcingStage?: BudgetStage
        poId?: number
        styleId?: number
        materialId?: number
        status?: string
        outstandingOnly?: boolean
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/requirements", {
            params: {
              per_page: 200,
              ...(filters?.sourcingStage ? { sourcing_stage: filters.sourcingStage } : {}),
              ...(filters?.poId ? { po_id: filters.poId } : {}),
              ...(filters?.styleId ? { style_id: filters.styleId } : {}),
              ...(filters?.materialId ? { material_id: filters.materialId } : {}),
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.outstandingOnly ? { outstanding_only: 1 } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as RequirementRow[] }
        })
      },
      providesTags: ["Requirement"],
    }),
    getRequirementTotals: builder.query({
      queryFn: async (filters?: { sourcingStage?: BudgetStage }) => {
        return request(async () => {
          const response = await api.get("/requirements/summary", {
            params: filters?.sourcingStage ? { sourcing_stage: filters.sourcingStage } : {},
          })

          return { data: response.data.data as RequirementTotals }
        })
      },
      providesTags: ["Requirement"],
    }),
    getRequirement: builder.query({
      queryFn: async (requirementId: number) => {
        return request(async () => {
          const response = await api.get("/requirements/" + requirementId)
          return { data: response.data.data as RequirementDetail }
        })
      },
      providesTags: ["Requirement"],
    }),
    /**
     * The lots this requirement could be covered from.
     *
     * Read fresh rather than cached with the requirement: another order may
     * have claimed the same lot since the page was opened, and a list of stock
     * that is no longer there is worse than no list.
     */
    getRequirementStock: builder.query({
      queryFn: async (requirementId: number) => {
        return request(async () => {
          const response = await api.get("/requirements/" + requirementId + "/stock")
          return { data: response.data.data as RequirementStock }
        })
      },
      providesTags: ["Requirement"],
    }),
    calculateRequirements: builder.mutation({
      async queryFn(payload: {
        sourcing_stage: BudgetStage
        po_id?: number
        sample_round_id?: number
        required_by_date?: string
      }) {
        return request(async () => {
          const response = await api.post("/requirements/calculate", pruneEmpty(payload))
          return { data: response.data.data as RequirementRow[] }
        })
      },
      invalidatesTags: ["Requirement"],
    }),
    /**
     * Cover part of a requirement from stock.
     *
     * Claiming stock holds it against every other order, so this invalidates
     * the requirement list as a whole rather than the one row: the lot that
     * just disappeared was on somebody else's screen too.
     */
    allocateRequirementStock: builder.mutation({
      async queryFn(input: {
        id: number
        allocations: Array<{ stock_item_id: number; quantity: number }>
      }) {
        return request(async () => {
          const response = await api.post(
            "/requirements/" + input.id + "/allocate-stock",
            { allocations: input.allocations }
          )

          return { data: response.data.data as RequirementDetail }
        })
      },
      invalidatesTags: ["Requirement"],
    }),
    markRequirementStockChecked: builder.mutation({
      async queryFn(requirementId: number) {
        return request(async () => {
          const response = await api.post("/requirements/" + requirementId + "/stock-checked")
          return { data: response.data.data as RequirementRow }
        })
      },
      invalidatesTags: ["Requirement"],
    }),
    updateRequirement: builder.mutation({
      async queryFn(input: {
        id: number
        required_by_date?: string | null
        remarks?: string | null
        status?: "Sourcing" | "Cancelled"
      }) {
        const { id, ...changes } = input

        return request(async () => {
          const response = await api.patch("/requirements/" + id, changes)
          return { data: response.data.data as RequirementRow }
        })
      },
      invalidatesTags: ["Requirement"],
    }),

    // ---------------------------------------------------- the invoice itself

    getSupplierPis: builder.query({
      queryFn: async (filters?: {
        status?: string
        supplierId?: number
        buyerId?: number
        styleId?: number
        budgetId?: number
        sourcingStage?: BudgetStage
        search?: string
      }) => {
        return request(async () => {
          const response = await api.get("/supplier-pis", {
            params: {
              per_page: 200,
              ...(filters?.status ? { status: filters.status } : {}),
              ...(filters?.supplierId ? { supplier_id: filters.supplierId } : {}),
              ...(filters?.buyerId ? { buyer_id: filters.buyerId } : {}),
              ...(filters?.styleId ? { style_id: filters.styleId } : {}),
              ...(filters?.budgetId ? { budget_id: filters.budgetId } : {}),
              ...(filters?.sourcingStage ? { sourcing_stage: filters.sourcingStage } : {}),
              ...(filters?.search ? { search: filters.search } : {}),
            },
          })

          return { data: response.data.data as SupplierPiRow[] }
        })
      },
      providesTags: ["SupplierPi"],
    }),
    getSupplierPi: builder.query({
      queryFn: async (piId: number) => {
        return request(async () => {
          const response = await api.get("/supplier-pis/" + piId)
          return { data: response.data.data as SupplierPiDetail }
        })
      },
      providesTags: ["SupplierPi"],
    }),
    createSupplierPi: builder.mutation({
      async queryFn(payload: SupplierPiPayload) {
        return request(async () => {
          const response = await api.post("/supplier-pis", pruneEmpty(payload))
          return { data: response.data.data as SupplierPiDetail }
        })
      },
      invalidatesTags: ["SupplierPi"],
    }),
    updateSupplierPi: builder.mutation({
      async queryFn(input: { id: number } & Partial<SupplierPiPayload>) {
        const { id, ...changes } = input

        return request(async () => {
          const response = await api.patch("/supplier-pis/" + id, changes)
          return { data: response.data.data as SupplierPiDetail }
        })
      },
      invalidatesTags: ["SupplierPi"],
    }),
    replaceSupplierPiLines: builder.mutation({
      async queryFn(input: { id: number; lines: SupplierPiLinePayload[] }) {
        return request(async () => {
          const response = await api.put("/supplier-pis/" + input.id + "/lines", {
            lines: input.lines,
          })

          return { data: response.data.data as SupplierPiDetail }
        })
      },
      invalidatesTags: ["SupplierPi"],
    }),
    /**
     * Send it for a decision. From here the document is read-only, which is why
     * the screen asks before doing it.
     */
    submitSupplierPi: builder.mutation({
      async queryFn(piId: number) {
        return request(async () => {
          const response = await api.post("/supplier-pis/" + piId + "/submit")
          return { data: response.data.data as SupplierPiDetail }
        })
      },
      invalidatesTags: ["SupplierPi", "Budget"],
    }),
    /**
     * Raise the replacement for an invoice that was refused.
     *
     * The refused document is never edited — it is the record of the price that
     * was turned down, and the replacement points back at it so the negotiation
     * reads as one thread.
     */
    raiseReplacementPi: builder.mutation({
      async queryFn(
        input: { id: number } & Omit<SupplierPiPayload, "supplier_id" | "currency_code"> & {
            currency_code?: string
          }
      ) {
        const { id, ...payload } = input

        return request(async () => {
          const response = await api.post(
            "/supplier-pis/" + id + "/replacement",
            pruneEmpty(payload)
          )

          return { data: response.data.data as SupplierPiDetail }
        })
      },
      invalidatesTags: ["SupplierPi"],
    }),
    cancelSupplierPi: builder.mutation({
      async queryFn(input: { id: number; reason?: string }) {
        return request(async () => {
          const response = await api.post("/supplier-pis/" + input.id + "/cancel", {
            ...(input.reason ? { reason: input.reason } : {}),
          })

          return { data: response.data.data as SupplierPiDetail }
        })
      },
      invalidatesTags: ["SupplierPi", "Budget"],
    }),
  }),
})

/**
 * Open an attachment in a new tab.
 *
 * Not a plain link: the file is behind the same bearer token as everything
 * else, and an <a href> carries no Authorization header. It is fetched with the
 * session's token and handed to the browser as a blob instead.
 */
export async function openSampleAttachment(attachment: SampleAttachment) {
  const response = await api.get(attachment.download_path, { responseType: "blob" })
  const url = URL.createObjectURL(response.data as Blob)

  window.open(url, "_blank", "noopener")

  // Left alive long enough for the new tab to read it, then released — a blob
  // URL holds the whole file in memory until it is revoked.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export const {
  useGetBudgetsQuery,
  useGetBudgetQuery,
  useGetBudgetTotalsQuery,
  useCreateBudgetMutation,
  useReviseBudgetMutation,
  useSetBudgetStatusMutation,
  useGetFxRatesQuery,
  useCreateFxRateMutation,
  useGetPiApprovalQueueQuery,
  useGetPiApprovalQuery,
  useDecidePiMutation,
  useGetPiDecisionsQuery,
  useGetPreBookingsQuery,
  useGetPreBookingQuery,
  useGetPreBookingTotalsQuery,
  useCreatePreBookingMutation,
  useUpdatePreBookingMutation,
  useLinkOrderToBookingMutation,
  useUnlinkOrderFromBookingMutation,
  useCancelPreBookingMutation,
  useGetManagementDashboardQuery,
  useGetProductionDashboardQuery,
  useGetPoTrackerQuery,
  useGetOrderBookingSummaryQuery,
  useGetMonthlyConfirmedQtyQuery,
  useGetBookingVarianceQuery,
  useGetProductionSummaryQuery,
  useGetShipmentsQuery,
  useGetShipmentQuery,
  useGetShipmentSummaryQuery,
  useCreateShipmentMutation,
  useUpdateShipmentMutation,
  useReplaceShipmentItemsMutation,
  useMarkShipmentReadyMutation,
  useReleaseShipmentMutation,
  useGetMerchandiseSummaryQuery,
  useGetStockLotsQuery,
  useGetSourcingOrdersQuery,
  useGetMasterBuyersQuery,
  useCreateMasterBuyerMutation,
  useUpdateMasterBuyerMutation,
  useCreateBuyerBrandMutation,
  useDeactivateMasterBuyerMutation,
  useGetMasterSuppliersQuery,
  useCreateMasterSupplierMutation,
  useUpdateMasterSupplierMutation,
  useDeactivateMasterSupplierMutation,
  useGetMasterStylesQuery,
  useCreateMasterStyleMutation,
  useUpdateMasterStyleMutation,
  useGetMasterMaterialsQuery,
  useCreateMasterMaterialMutation,
  useUpdateMasterMaterialMutation,
  useGetDesignRequestsQuery,
  useGetDesignRequestQuery,
  useGetDesignQueueSummaryQuery,
  useCreateStyleDesignRequestsMutation,
  useReplaceDesignLinesMutation,
  useGetDesignYarnBreakdownsQuery,
  useSaveDesignYarnBreakdownMutation,
  useSubmitDesignRequestMutation,
  useApproveDesignRequestMutation,
  useRejectDesignRequestMutation,
  useReviseDesignRequestMutation,
  useGetProductionStagesQuery,
  useGetStockMovementsQuery,
  useGetLotHistoryQuery,
  useGetTransfersQuery,
  useGetTransferSummaryQuery,
  useCreateTransferMutation,
  useReceiveTransferMutation,
  useSettleTransferMutation,
  useGetNotificationsQuery,
  useGetNotificationCountQuery,
  useMarkNotificationReadMutation,
  useMarkAllNotificationsReadMutation,
  useClearNotificationMutation,
  useClearAllNotificationsMutation,
  useGetNotificationRulesQuery,
  useUpdateNotificationRuleMutation,
  useGetPoStructureQuery,
  useGetPartiesQuery,
  useCreatePartyMutation,
  useReplacePoReferencesMutation,
  useReplacePoPartiesMutation,
  useReplacePoDistributionsMutation,
  useReplacePoPackingMutation,
  useReplaceLinePricesMutation,
  useReplaceLineCodesMutation,
  useGetStoreDashboardQuery,
  useGetStoreOrdersQuery,
  useUpdateStoreOrderMutation,
  useGetStoreReceiptsQuery,
  useCreateStoreReceiptMutation,
  useInspectStoreLineMutation,
  useGetStoreInspectionsQuery,
  useGetStoreRequisitionsQuery,
  useApproveStoreRequisitionMutation,
  useGetStoreIssuesQuery,
  useCreateStoreIssueMutation,
  useGetStoreInventoryQuery,
  useGetYarnDashboardQuery,
  useGetMyPendingEditsQuery,
  useSendMyPendingEditsMutation,
  useSendOrdersToScheduleMutation,
  useGetYarnRequestsQuery,
  useGetYarnRequestQuery,
  useCreateYarnRequestMutation,
  useRecordYarnAvailabilityMutation,
  useCreateYarnQuotationMutation,
  useSelectYarnQuotationMutation,
  useGetYarnOrdersQuery,
  useGetYarnOrderQuery,
  useCreateYarnOrderMutation,
  useUpdateYarnOrderMutation,
  useGetYarnBatchesQuery,
  useRecordYarnArrivalMutation,
  useInspectYarnBatchMutation,
  useGetSwatchCardsQuery,
  useSubmitSwatchCardMutation,
  useDecideSwatchCardMutation,
  useGetYarnTestReportsQuery,
  useCreateYarnTestReportMutation,
  useGetYarnInventoryQuery,
  useGetSupplierPerformanceQuery,
  useGetIssuableLotsQuery,
  useGetYarnIssuesQuery,
  useCreateYarnIssueMutation,
  useGetCapacityPoolsQuery,
  useGetCapacityPoolQuery,
  useGetCapacityTotalsQuery,
  useGetMachinesQuery,
  useGetStandardMinutesQuery,
  useOpenCapacityMonthMutation,
  useReviseCapacityMonthMutation,
  useAllocateCapacityMutation,
  useSetAllocationStatusMutation,
  useGetInspectionsQuery,
  useGetInspectionQuery,
  useGetQualityTotalsQuery,
  useGetDefectAnalysisQuery,
  useGetQualityReferenceQuery,
  useOpenInspectionMutation,
  useRecordInspectionDefectsMutation,
  useDecideInspectionMutation,
  useReinspectMutation,
  useConcedeInspectionMutation,
  useGetProductionPlansQuery,
  useCreateProductionPlanMutation,
  useUpdateProductionPlanMutation,
  useGetProductionProgressQuery,
  useRecordProductionProgressMutation,
  useUpdateProductionProgressMutation,
  useGetFloorRequisitionsQuery,
  useCreateStoreRequisitionMutation,
  useGetFloorIssuesQuery,
  useGetExportsQuery,
  useGetExportQuery,
  useGetUndocumentedShipmentsQuery,
  useOpenExportFileMutation,
  useUpdateExportFileMutation,
  useAdvanceExportFileMutation,
  useGetLettersOfCreditQuery,
  useGetLetterOfCreditQuery,
  useOpenLetterOfCreditMutation,
  useLinkInvoiceToCreditMutation,
  useAmendLetterOfCreditMutation,
  useSetLetterOfCreditStatusMutation,
  useGetPaymentsQuery,
  useGetPaymentPipelineQuery,
  usePlanPaymentMutation,
  usePayInstalmentMutation,
  useCancelPaymentMutation,
  useGetGoodsReceiptsQuery,
  useGetGoodsReceiptQuery,
  useReceiveGoodsMutation,
  useGetRequirementsQuery,
  useGetRequirementQuery,
  useGetRequirementTotalsQuery,
  useGetRequirementStockQuery,
  useCalculateRequirementsMutation,
  useAllocateRequirementStockMutation,
  useMarkRequirementStockCheckedMutation,
  useUpdateRequirementMutation,
  useGetSupplierPisQuery,
  useGetSupplierPiQuery,
  useCreateSupplierPiMutation,
  useUpdateSupplierPiMutation,
  useReplaceSupplierPiLinesMutation,
  useSubmitSupplierPiMutation,
  useRaiseReplacementPiMutation,
  useCancelSupplierPiMutation,
  useAdvanceMerchandiseOrderMutation,
  useGetOrdersWaitingForMeQuery,
  useMoveOrderOnMutation,
  useSendOrderToMutation,
  useGetDepartmentOrdersQuery,
  useUpdateDepartmentProgressMutation,
  useDeleteSampleAttachmentMutation,
  useUploadSampleAttachmentMutation,
  useDecideSampleRoundMutation,
  useAdvanceSamplePhaseMutation,
  useGetPoFormQuery,
  useAddPoFieldMutation,
  useRemovePoFieldMutation,
  useUploadPoDocumentMutation,
  useGetPoDocumentsQuery,
  useGetOcrServiceStatusQuery,
  useGetUnreadPoFilesQuery,
  useRereadPoFileMutation,
  useGetPoDocumentQuery,
  useGetPoDocumentTextQuery,
  useRevisePoDocumentMutation,
  useRevisePoLineMutation,
  useAddPoLineMutation,
  useDeletePoLineMutation,
  useConfirmPoDocumentMutation,
  useGetUsersQuery,
  useGetUserQuery,
  useCreateUserMutation,
  useUpdateUserMutation,
  useDeactivateUserMutation,
  useRestoreUserMutation,
  useUnlockUserMutation,
  useResetUserPasswordMutation,
  useRevokeUserSessionsMutation,
  useGetRolesQuery,
  useCreateRoleMutation,
  useUpdateRoleMutation,
  useDeleteRoleMutation,
  useDeletePoDocumentMutation,
  useRejectPoDocumentMutation,
  useGetReferenceDataQuery,
  useGetSampleRoundByIdQuery,
  useGetSampleRoundsQuery,
  useGetSampleCycleQuery,
  useGetSampleStatusReportQuery,
  useHandOverSampleMutation,
  useRecordSampleFeedbackMutation,
  useOpenSampleRoundMutation,
  useSubmitSampleRoundMutation,
  useUpdateSampleRoundMutation,
  useCreateMerchandiseOrderMutation,
  useLogoutMutation,
  useSwitchCompanyMutation,
  useUpdateMerchandiseOrderMutation,
  useWithdrawMerchandiseOrderMutation,
  useForgotPasswordMutation,
  useChangeOwnPasswordMutation,
  useGetScheduleTabsQuery,
  useGetScheduleMonthQuery,
  useGetScheduleSheetQuery,
  useInsertScheduleRowMutation,
  useDeleteScheduleRowMutation,
  useUpdateScheduleRowMutation,
  useGetMeQuery,
  useGetExecutiveDashboardQuery,
  useGetMerchandiseOrdersQuery,
  useGetPurchaseOrderByIdQuery,
  useLoginMutation,
  useResetPasswordMutation,
} = linkinApi


