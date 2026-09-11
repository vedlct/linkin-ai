import { baseApi } from "@/services/base-api"
import { api, READING_TIMEOUT, toApiError } from "@/lib/api"
import {
  pruneEmpty,
  toPurchaseOrder,
  type ApiPurchaseOrder,
  type CreateOrderRequest,
} from "@/lib/adapters/purchase-order"
import { clearSession, loadSession, saveSession } from "@/lib/session"
import { getPurchaseOrders } from "@/lib/purchase-orders"
import {
  dashboardMetrics,
  inventoryAlerts,
  moduleSummaries,
  recentActivities,
  yarnInspectionRecords,
} from "@/mock/modules"
import { appModuleKeys } from "@/types/auth"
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

export type PoFormSection = "order" | "style" | "commercial" | "delivery" | "production" | "line"

export type PoFieldType = "text" | "number" | "date" | "money" | "boolean" | "longtext"

export type PoReviewStatus = "Pending" | "Needs Attention" | "Confirmed" | "Rejected" | "Duplicate"

/**
 * One field of the purchase order form.
 *
 * The form is the same for every buyer and grows a field where one of them
 * needs it: buyer_id is null for the fields everybody has, and set for a
 * buyer's own. is_core marks what came with the system and cannot be removed.
 */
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
  options: string[] | null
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
}

export type ReferenceData = Record<string, ReferenceOption[]>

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
    // The API returns {module: {read, write}}. This interface asks only which
    // modules to show, so the keys are what it needs. Filtered rather than
    // cast: a module the server knows about and this build does not should be
    // ignored, not smuggled through.
    permissions: Object.keys(user.permissions ?? {}).filter(
      (key): key is AppModuleKey => (appModuleKeys as readonly string[]).includes(key)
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
    switchCompany: builder.mutation<unknown, number>({
      async queryFn(companyId) {
        return request(async () => {
          const response = await api.post("/auth/switch-company", {
            company_id: companyId,
          })
          return { data: response.data.data }
        })
      },
      invalidatesTags: ["Dashboard", "Merchandise", "Yarn", "Store", "Reports"],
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
    getExecutiveDashboard: builder.query({
      queryFn: async () => {
        await wait()
        return {
          data: {
            metrics: dashboardMetrics,
            activities: recentActivities,
            inventory: inventoryAlerts,
            orders: getPurchaseOrders(),
          },
        }
      },
      providesTags: ["Dashboard"],
    }),
    getMerchandiseOrders: builder.query({
      queryFn: async (search?: string) => {
        return request(async () => {
          const response = await api.get("/orders", {
            params: { per_page: 200, ...(search ? { search } : {}) },
          })
          return {
            data: (response.data.data as ApiPurchaseOrder[]).map(toPurchaseOrder),
          }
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
    }),
    getYarnModule: builder.query({
      queryFn: async () => {
        await wait()
        return {
          data: {
            ...moduleSummaries.yarn,
            inspections: yarnInspectionRecords,
          },
        }
      },
      providesTags: ["Yarn"],
    }),
    getStoreModule: builder.query({
      queryFn: async () => {
        await wait()
        return { data: moduleSummaries.store }
      },
      providesTags: ["Store"],
    }),
    getKnittingModule: builder.query({
      queryFn: async () => {
        await wait()
        return { data: moduleSummaries.knitting }
      },
      providesTags: ["Knitting"],
    }),
    getLinkingModule: builder.query({
      queryFn: async () => {
        await wait()
        return { data: moduleSummaries.linking }
      },
      providesTags: ["Linking"],
    }),
    getFinishingModule: builder.query({
      queryFn: async () => {
        await wait()
        return { data: moduleSummaries.finishing }
      },
      providesTags: ["Finishing"],
    }),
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

    getReportsModule: builder.query({
      queryFn: async () => {
        await wait()
        return { data: moduleSummaries.reports }
      },
      providesTags: ["Reports"],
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
  useAdvanceMerchandiseOrderMutation,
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
  useGetMeQuery,
  useGetExecutiveDashboardQuery,
  useGetFinishingModuleQuery,
  useGetKnittingModuleQuery,
  useGetLinkingModuleQuery,
  useGetMerchandiseOrdersQuery,
  useGetPurchaseOrderByIdQuery,
  useGetReportsModuleQuery,
  useGetStoreModuleQuery,
  useGetYarnModuleQuery,
  useLoginMutation,
  useResetPasswordMutation,
} = linkinApi


