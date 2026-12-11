import { api, toApiError } from "@/lib/api"
import { baseApi } from "@/services/base-api"

/**
 * The production flowchart (IE-PF-SWT-001, Rev 01) — Phase 01 to 08B.
 *
 * The server owns the chart (which boxes, in what order, with what words) and
 * the arithmetic (what is waiting at a box, what is out for repair, what a
 * section has let through). The screens draw it.
 */

export type StepKind = "external" | "setup" | "receive" | "op" | "check" | "handover" | "end" | "report" | "route" | "gate"

export type RouteFlags = {
  attachment_required: boolean
  yarn_winding: boolean
  inline_sewing_qc: boolean
  poly_sticker: boolean
  blister_packing: boolean
  fg_warehouse: boolean
}

export type Setup = { status: string; date: string; note: string | null; by: string | null }

export type Figures = {
  code: string
  kind: StepKind
  on: boolean
  // work boxes
  input?: number | null
  done?: number
  waiting?: number | null
  // decisions
  pass?: number
  repair?: number
  reject?: number
  repaired?: number
  in_repair?: number
  queue?: number | null
  // once-per-order boxes
  setup?: Setup | null
  // the attachment diamond
  decision?: boolean
}

export type StepDef = {
  code: string
  kind: StepKind
  label: string
  decision?: string
  repair?: string
  reject?: string
  note?: string
  flag?: keyof RouteFlags
  accept?: boolean
  inspect?: boolean
  needs?: string
  source?: string
  branch?: string
  yes?: string
  no?: string
}

export type Step = StepDef & {
  figures: Figures
  external?: { state: "done" | "pending"; text: string } | null
}

export type SectionSummary = {
  on: boolean
  waiting: number | null
  started: number
  output: number
  rejected: number
  in_repair: number
  wip: number
}

export type OrderMeta = {
  po_id: number
  po_number: string
  buyer: string | null
  style: string | null
  style_name: string | null
  gauge: string | null
  gauge_sort: number
  order_qty: number
  delivery_date: string | null
}

export type SectionCode =
  | "planning"
  | "knitting"
  | "linking"
  | "trimming"
  | "washing"
  | "attachment"
  | "sewing"
  | "pqc"
  | "finishing"
  | "shipment"

export type SectionHead = { code: SectionCode; phase: string; name: string; short: string }

export type OrderFlow = {
  order: OrderMeta
  route: RouteFlags
  route_flags: Record<keyof RouteFlags, string>
  sections: (SectionHead & { summary: SectionSummary; steps: Step[] })[]
  entries: {
    id: number
    step: string
    step_label: string
    section: SectionCode
    outcome: "done" | "pass" | "repair" | "reject" | "repaired"
    qty: number
    date: string
    shift: string
    remarks: string | null
    recorded_by: string | null
  }[]
}

export type Overview = {
  sections: SectionHead[]
  orders: (OrderMeta & { route: RouteFlags; sections: Record<SectionCode, SectionSummary>; bulk_approved: boolean })[]
}

export type Board = {
  section: SectionHead & { steps: StepDef[] }
  orders: (OrderMeta & { route: RouteFlags; summary: SectionSummary; bulk_approved: boolean; active: boolean; steps: Record<string, Figures> })[]
}

export type FoundOrder = { po_id: number; po_number: string; buyer: string | null; style: string | null; order_qty: number; in_flow: boolean }

export type MeasureKey = "knit_rcvd" | "linking" | "trimming" | "mending" | "wash" | "attachment" | "sewing" | "ironing" | "packing" | "shipped"

export type ExtraCode =
  | "link_fatlock" | "link_zipper" | "link_hidding" | "link_ov" | "link_gpq"
  | "trim_fatlock" | "trim_zipper" | "trim_hidding" | "trim_ov" | "trim_gpq"
  | "mend_fatlock" | "mend_zipper" | "mend_hidding" | "mend_ov" | "mend_gpq"
  | "side_joint" | "out_rec_trim" | "out_rec_mend"

export type DailyReport = {
  date: string
  company: { code: string | null; name: string | null; address: string | null }
  extras: Record<ExtraCode, { today: number; month: number }>
  measures: { key: MeasureKey; label: string }[]
  rows: (OrderMeta & { group: "8GG" | "12GG"; remark: string | null; measures: Record<MeasureKey, { today: number; total: number; month: number }> })[]
}

export type DayLine = { step: string; qty?: number; pass?: number; repair?: number; reject?: number; repaired?: number }

export type NewEntry = {
  poId: number
  step: string
  date: string
  shift?: string
  qty?: number
  pass?: number
  repair?: number
  reject?: number
  repaired?: number
  remarks?: string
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

const flowApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getFlowOverview: builder.query<Overview, void>({
      queryFn: () => call(() => get<Overview>("/production/flow")),
      providesTags: ["Production"],
    }),
    getFlowBoard: builder.query<Board, SectionCode>({
      queryFn: (section) => call(() => get<Board>(`/production/flow/sections/${section}`)),
      providesTags: ["Production"],
    }),
    getOrderFlow: builder.query<OrderFlow, number>({
      queryFn: (poId) => call(() => get<OrderFlow>(`/production/flow/orders/${poId}`)),
      providesTags: ["Production"],
    }),
    searchFlowOrders: builder.query<FoundOrder[], string>({
      queryFn: (q) => call(() => get<FoundOrder[]>(`/production/flow/search?q=${encodeURIComponent(q)}`)),
    }),
    getDailyProductionReport: builder.query<DailyReport, string>({
      queryFn: (date) => call(() => get<DailyReport>(`/production/flow/daily-report?date=${date}`)),
      providesTags: ["Production"],
    }),
    saveReportExtras: builder.mutation<DailyReport, { date: string; items: Partial<Record<ExtraCode, number>>; remarks: Record<number, string> }>({
      queryFn: (body) => call(async () => (await api.put("/production/flow/daily-report/extras", body)).data.data),
      invalidatesTags: ["Production"],
    }),
    recordFlowEntry: builder.mutation<{ entry_ids: number[] }, NewEntry>({
      queryFn: ({ poId, ...body }) => call(async () => (await api.post(`/production/flow/orders/${poId}/entries`, body)).data.data),
      invalidatesTags: ["Production"],
    }),
    recordFlowDay: builder.mutation<{ entry_ids: number[] }, { poId: number; date: string; shift: string; remarks?: string; lines: DayLine[] }>({
      queryFn: ({ poId, ...body }) => call(async () => (await api.post(`/production/flow/orders/${poId}/entries/batch`, body)).data.data),
      invalidatesTags: ["Production"],
    }),
    deleteFlowEntry: builder.mutation<void, number>({
      queryFn: (id) => call(async () => void (await api.delete(`/production/flow/entries/${id}`))),
      invalidatesTags: ["Production"],
    }),
    setFlowSetup: builder.mutation<void, { poId: number; step: string; date: string; note?: string }>({
      queryFn: ({ poId, ...body }) => call(async () => void (await api.post(`/production/flow/orders/${poId}/setups`, body))),
      invalidatesTags: ["Production"],
    }),
    undoFlowSetup: builder.mutation<void, { poId: number; step: string }>({
      queryFn: ({ poId, step }) => call(async () => void (await api.post(`/production/flow/orders/${poId}/setups/undo`, { step }))),
      invalidatesTags: ["Production"],
    }),
    updateFlowRoute: builder.mutation<RouteFlags, { poId: number; flags: Partial<RouteFlags> }>({
      queryFn: ({ poId, flags }) => call(async () => (await api.put(`/production/flow/orders/${poId}/route`, flags)).data.data),
      invalidatesTags: ["Production"],
    }),
  }),
})

export const {
  useGetFlowOverviewQuery,
  useGetFlowBoardQuery,
  useGetOrderFlowQuery,
  useSearchFlowOrdersQuery,
  useGetDailyProductionReportQuery,
  useSaveReportExtrasMutation,
  useRecordFlowEntryMutation,
  useRecordFlowDayMutation,
  useDeleteFlowEntryMutation,
  useSetFlowSetupMutation,
  useUndoFlowSetupMutation,
  useUpdateFlowRouteMutation,
} = flowApi

// ------------------------------------------------------------------ the sections

export const SECTIONS: { code: SectionCode; phase: string; short: string; tiny: string; route: string }[] = [
  { code: "planning", phase: "01", short: "Planning & Size Set", tiny: "Planning", route: "/production/flow/planning" },
  { code: "knitting", phase: "02", short: "Knitting", tiny: "Knit", route: "/production/flow/knitting" },
  { code: "linking", phase: "03", short: "Linking", tiny: "Link", route: "/production/flow/linking" },
  { code: "trimming", phase: "04", short: "Trimming & Mending", tiny: "Trim", route: "/production/flow/trimming" },
  { code: "washing", phase: "05", short: "Washing", tiny: "Wash", route: "/production/flow/washing" },
  { code: "attachment", phase: "05B", short: "Attachment", tiny: "Attach", route: "/production/flow/attachment" },
  { code: "sewing", phase: "06", short: "Sewing", tiny: "Sew", route: "/production/flow/sewing" },
  { code: "pqc", phase: "07", short: "PQC & Pressing", tiny: "PQC", route: "/production/flow/pqc" },
  { code: "finishing", phase: "08A", short: "Finishing & Packing", tiny: "Pack", route: "/production/flow/finishing" },
  { code: "shipment", phase: "08B", short: "Final Inspection & Shipment", tiny: "Ship", route: "/production/flow/shipment" },
]

export const sectionMeta = (code: SectionCode) => SECTIONS.find((s) => s.code === code)!

/** Where an order's work stands, in a few words. */
export function stageText(order: { order_qty: number; bulk_approved: boolean; sections: Record<SectionCode, SectionSummary> }) {
  if (!order.bulk_approved) return { text: "Planning — waiting for PP approval", tone: "wait" as const }
  const shipped = order.sections.shipment?.output ?? 0
  if (order.order_qty > 0 && shipped >= order.order_qty) return { text: "Shipped", tone: "done" as const }
  const working = SECTIONS.filter((s) => s.code !== "planning" && order.sections[s.code]?.on && (order.sections[s.code].wip > 0 || (order.sections[s.code].waiting ?? 0) > 0))
  if (working.length === 0) {
    return order.sections.knitting?.started ? { text: "Nothing in work right now", tone: "idle" as const } : { text: "Ready for knitting", tone: "idle" as const }
  }
  const last = working[working.length - 1]
  return { text: working.length === 1 ? `In ${last.short}` : `From ${working[0].short} to ${last.short}`, tone: "work" as const }
}

// ------------------------------------------------------------------ formatting

export function pcs(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—"
  return new Intl.NumberFormat("en-US").format(value)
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

/** Whether a box takes a count at all. */
export function counts(kind: StepKind) {
  return kind === "receive" || kind === "op" || kind === "handover" || kind === "end" || kind === "check"
}
