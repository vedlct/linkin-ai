import { api, toApiError } from "@/lib/api"
import { baseApi } from "@/services/base-api"

/**
 * The yarn department workflow (Yarn_Department_Workflow_v3), as the three
 * departments that work it reach it:
 *
 *   merchandise  stages 3–5  requirement, dyeing order, PI handover   /merchandise/yarn/…
 *   yarn         stages 5–8  record PI, receive, confirm              /yarn/flow/…
 *   quality      stage 7     QC report                                /quality/yarn/…
 *
 * PI qty, received, accepted, rejected and outstanding are worked out by the
 * server; the screens filter and group.
 */

export const QC_STATUSES = ["Passed", "Partially Accepted", "Rejected"] as const
export type QcStatus = (typeof QC_STATUSES)[number]

/** Which module's door a screen reads through. */
export type Door = "yarn" | "merchandise" | "quality"

export type OrderChoice = { id: number; po_no: string; style: string | null; buyer: string | null; mine: boolean }

export type RequirementLine = {
  composition: string
  colour: string
  sample_consumption: number
  unit: string
  confirmed_qty: number
  required_qty: number | null
  ordered_qty: number
}

export type Requirement = {
  po_id: number
  po_no: string
  style: string
  buyer: string
  confirmed_qty: number
  design: string | null
  blocked: "not_confirmed" | "no_consumption" | "no_breakdown" | "no_yarn" | null
  calculation_qty?: number | null
  lines: RequirementLine[]
}

export type DyeingOrderLine = {
  id: number
  po_id: number
  po_no: string
  buyer: string
  style: string
  composition: string
  colour: string
  sample_consumption: number
  unit: string
  confirmed_qty: number
  required_qty: number
  order_qty: number
  pi_qty: number
}

export type DyeingOrder = {
  id: number
  do_no: string
  do_date: string
  supplier: string
  merchandiser_id: number | null
  merchandiser: string | null
  remarks: string | null
  lines: DyeingOrderLine[]
}

export type PiLine = {
  id: number
  pi_id: number
  pi_no: string
  pi_date: string | null
  do_no: string
  supplier: string
  merchandiser_id: number | null
  merchandiser: string | null
  recorded: boolean
  po_id: number
  po_no: string
  buyer: string
  style: string
  composition: string
  colour: string
  /** The PO's confirmed garment qty, Design's consumption and the requirement it gave. */
  order_qty: number
  sample_consumption: number
  unit: string
  required_qty: number
  expected_date: string | null
  pi_qty: number
  received: number
  accepted: number
  rejected: number
  outstanding: number
}

export type PiState = "Handed over" | "Waiting for delivery" | "Partly delivered" | "Delivered"

export type Pi = {
  id: number
  pi_no: string
  pi_date: string | null
  expected_date: string | null
  supplier: string
  remarks: string | null
  file_name: string | null
  has_file: boolean
  merchandiser_id: number | null
  merchandiser: string | null
  handed_over_at: string
  recorded_at: string | null
  recorded_by: string | null
  pi_qty: number
  received: number
  accepted: number
  rejected: number
  outstanding: number
  state: PiState
  lines: PiLine[]
}

export type QcFigures = { inspected: number; accepted: number; rejected: number }

export type QcReport = {
  rev: number
  date: string
  status: QcStatus
  remarks: string | null
  inspected_by: string | null
  confirmed_by: string | null
  confirmed_at: string | null
  rows: Record<number, QcFigures>
}

export type DeliveryStage = "Waiting for QC" | "To confirm" | "Confirmed"

export type AllocationRow = {
  id: number
  line_id: number
  pi_no: string
  po_id: number
  po_no: string
  buyer: string
  style: string
  composition: string
  colour: string
  received: number
  lot: string | null
  merchandiser: string | null
}

export type Delivery = {
  id: number
  ref: string
  date: string
  supplier: string
  challan: string | null
  remarks: string | null
  received_by: string | null
  stage: DeliveryStage
  rows: AllocationRow[]
  qc: QcReport[]
  confirmed: QcReport | null
}

export type NewDyeingOrder = {
  do_no: string
  do_date: string
  supplier: string
  remarks?: string
  lines: { po_id: number; composition: string; colour: string; order_qty: number }[]
}

export type HandOver = {
  pi_no: string
  pi_date?: string
  expected_date?: string
  supplier: string
  remarks?: string
  file?: File | null
  lines: { do_line_id: number; pi_qty: number }[]
}

/** Sent as a form, so the PI file can travel with it. */
function handOverForm(body: HandOver): FormData {
  const form = new FormData()
  form.append("pi_no", body.pi_no)
  form.append("supplier", body.supplier)
  if (body.pi_date) form.append("pi_date", body.pi_date)
  if (body.expected_date) form.append("expected_date", body.expected_date)
  if (body.remarks) form.append("remarks", body.remarks)
  if (body.file) form.append("file", body.file)
  body.lines.forEach((line, i) => {
    form.append(`lines[${i}][do_line_id]`, String(line.do_line_id))
    form.append(`lines[${i}][pi_qty]`, String(line.pi_qty))
  })
  return form
}

/**
 * Open the PI file in a new tab. Fetched with the session token, since a
 * plain link carries no Authorization header.
 */
export async function openPiFile(door: Door, piId: number) {
  const base = door === "merchandise" ? "/merchandise/yarn/pis" : "/yarn/flow/pis"
  const response = await api.get(`${base}/${piId}/file`, { responseType: "blob" })
  const url = URL.createObjectURL(response.data as Blob)
  window.open(url, "_blank", "noopener")
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export type NewDelivery = {
  receive_date: string
  supplier: string
  challan_no?: string
  remarks?: string
  rows: { line_id: number; qty: number; lot_no?: string }[]
}

export type NewQcReport = {
  qc_date: string
  qc_status: QcStatus
  remarks?: string
  rows: { row_id: number; inspected: number; accepted: number; rejected: number }[]
}

async function call<T>(run: () => Promise<T>) {
  try {
    return { data: await run() }
  } catch (error) {
    const apiError = toApiError(error)
    return { error: { status: apiError.code, data: apiError } }
  }
}

const get = async <T>(url: string) => (await api.get(url)).data.data as T

const prefix: Record<Door, string> = { yarn: "/yarn/flow", merchandise: "/merchandise/yarn", quality: "/quality/yarn" }
const mine = (door: Door, all?: boolean) => (door === "merchandise" && !all ? "?mine=1" : "")

const yarnFlowApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getYarnPiOrders: builder.query<{ orders: OrderChoice[]; suppliers: string[] }, void>({
      queryFn: () => call(() => get("/merchandise/yarn/orders")),
      providesTags: ["Yarn"],
    }),
    getYarnDyeingOrders: builder.query<DyeingOrder[], { all?: boolean }>({
      queryFn: ({ all }) => call(() => get<DyeingOrder[]>(`/merchandise/yarn/dyeing-orders${all ? "" : "?mine=1"}`)),
      providesTags: ["Yarn"],
    }),
    getYarnPis: builder.query<Pi[], { door: "yarn" | "merchandise"; all?: boolean }>({
      queryFn: ({ door, all }) => call(() => get<Pi[]>(`${prefix[door]}/pis${mine(door, all)}`)),
      providesTags: ["Yarn"],
    }),
    getYarnLines: builder.query<PiLine[], { door: "yarn" | "merchandise"; all?: boolean }>({
      queryFn: ({ door, all }) => call(() => get<PiLine[]>(`${prefix[door]}/lines${mine(door, all)}`)),
      providesTags: ["Yarn"],
    }),
    getYarnDeliveries: builder.query<Delivery[], { door: Door; all?: boolean }>({
      queryFn: ({ door, all }) => call(() => get<Delivery[]>(`${prefix[door]}/deliveries${mine(door, all)}`)),
      providesTags: ["Yarn"],
    }),
    getYarnNextRef: builder.query<{ ref: string }, void>({
      queryFn: () => call(() => get("/yarn/flow/next-ref")),
      providesTags: ["Yarn"],
    }),
    placeDyeingOrder: builder.mutation<{ id: number; do_no: string }, NewDyeingOrder>({
      queryFn: (body) => call(async () => (await api.post("/merchandise/yarn/dyeing-orders", body)).data.data),
      invalidatesTags: ["Yarn"],
    }),
    handOverPi: builder.mutation<{ pi_id: number; pi_no: string }, HandOver>({
      queryFn: (body) => call(async () => (await api.post("/merchandise/yarn/pis", handOverForm(body))).data.data),
      invalidatesTags: ["Yarn", "Notifications"],
    }),
    recordPi: builder.mutation<void, number>({
      queryFn: (id) => call(async () => void (await api.post(`/yarn/flow/pis/${id}/record`))),
      invalidatesTags: ["Yarn", "Notifications"],
    }),
    receiveYarn: builder.mutation<{ ref: string }, NewDelivery>({
      queryFn: (body) => call(async () => (await api.post("/yarn/flow/deliveries", body)).data.data),
      invalidatesTags: ["Yarn", "Notifications"],
    }),
    reportQc: builder.mutation<{ rev: number }, { id: number; body: NewQcReport }>({
      queryFn: ({ id, body }) => call(async () => (await api.post(`/quality/yarn/deliveries/${id}/qc`, body)).data.data),
      invalidatesTags: ["Yarn", "Notifications"],
    }),
    confirmYarn: builder.mutation<{ rev: number }, number>({
      queryFn: (id) => call(async () => (await api.post(`/yarn/flow/deliveries/${id}/confirm`)).data.data),
      invalidatesTags: ["Yarn", "Notifications"],
    }),
  }),
})

export const {
  useGetYarnPiOrdersQuery,
  useGetYarnDyeingOrdersQuery,
  useGetYarnPisQuery,
  useGetYarnLinesQuery,
  useGetYarnDeliveriesQuery,
  useGetYarnNextRefQuery,
  usePlaceDyeingOrderMutation,
  useHandOverPiMutation,
  useRecordPiMutation,
  useReceiveYarnMutation,
  useReportQcMutation,
  useConfirmYarnMutation,
} = yarnFlowApi

// --------------------------------------------------------------- formatting

/** KG to three decimals at most, as the yarn sheets write them. */
export function kg(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—"
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value)
}

export function today() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export function day(value: string | null | undefined) {
  if (!value) return "—"
  const parsed = new Date(value.length <= 10 ? `${value}T00:00:00` : value.replace(" ", "T"))
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
}

export function errorText(error: unknown, fallback: string) {
  const data = (error as { data?: { message?: string; details?: Record<string, string[]> } } | undefined)?.data
  const first = data?.details ? Object.values(data.details)[0]?.[0] : undefined
  return first ?? data?.message ?? fallback
}

/** The tone each state is drawn in, everywhere it appears. */
export const tone = {
  slate: "bg-slate-100 text-slate-700 dark:bg-slate-400/15 dark:text-slate-200",
  sky: "bg-sky-100 text-sky-800 dark:bg-sky-400/15 dark:text-sky-200",
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-100",
  violet: "bg-violet-100 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200",
  emerald: "bg-emerald-100 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200",
  rose: "bg-rose-100 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200",
} as const

export const piTone: Record<PiState, string> = {
  "Handed over": tone.violet,
  "Waiting for delivery": tone.sky,
  "Partly delivered": tone.amber,
  Delivered: tone.emerald,
}

export const stageTone: Record<DeliveryStage, string> = {
  "Waiting for QC": tone.amber,
  "To confirm": tone.violet,
  Confirmed: tone.emerald,
}

export const qcTone: Record<QcStatus, string> = {
  Passed: tone.emerald,
  "Partially Accepted": tone.amber,
  Rejected: tone.rose,
}

export const chip = "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap"
export const field =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
export const cellField =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
export const label = "mb-1 block text-xs font-medium text-muted-foreground"
export const card = "rounded-2xl border border-border bg-card shadow-sm"
export const th = "px-3 py-2.5 text-left text-xs font-semibold whitespace-nowrap text-muted-foreground"
export const td = "px-3 py-2 align-middle"
export const num = "px-3 py-2 align-middle text-right tabular-nums"
