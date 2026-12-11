import { api, toApiError } from "@/lib/api"
import { baseApi } from "@/services/base-api"

/**
 * The IE department's knitting sheets ("All Summary"). The floor types the
 * day — each block's target, achieve and minutes by shift, how the machines
 * were used, what each inspector checked — and every report is added up from
 * those days on the page.
 */

export type Floor = {
  floor_id: number
  floor_name: string
  avg_smv: number | null
  incharge_a: string | null
  incharge_b: string | null
  sort_order: number
  is_active: boolean
}

export type Block = {
  block_id: number
  floor_id: number
  block_name: string
  gauge: string
  supervisor_a: string | null
  supervisor_b: string | null
  sort_order: number
  is_active: boolean
}

export type Setup = { floors: Floor[]; blocks: Block[] }

export const MACHINE_FIELDS = ["body", "size_set", "inline_mc", "lab_test", "development", "sms", "component", "alter_mc", "off_mc", "servicing"] as const
export type MachineField = (typeof MACHINE_FIELDS)[number]

export const MACHINE_LABELS: Record<MachineField, string> = {
  body: "Body",
  size_set: "Size Set",
  inline_mc: "In Line",
  lab_test: "Lab Test",
  development: "Development",
  sms: "SMS",
  component: "Component",
  alter_mc: "Alter",
  off_mc: "OFF",
  servicing: "Servicing",
}

export type Machines = Record<MachineField, number> & { idle_by_gauge: Record<string, number> }

export type Shift = "A" | "B"

export type ShiftFigures = { supervisor: string | null; target: number | null; achieve: number | null; avl_min: number | null; earn_min: number | null }

export type Inspector = { auditor_no: string; auditor_name: string; target: number; achieve: number }

export type FloorDay = {
  date: string
  floor_id: number
  blocks: { block_id: number; block_name: string; gauge: string; shifts: Record<Shift, ShiftFigures> }[]
  machines: Machines | null
  inspection: Inspector[]
  last_inspectors: { auditor_no: string; auditor_name: string }[]
}

export type SaveDay = {
  date: string
  floor_id: number
  blocks: ({ block_id: number; shift: Shift } & ShiftFigures)[]
  machines: (Partial<Record<MachineField, number | null>> & { idle_by_gauge: Record<string, number> }) | null
  inspection: { auditor_no: string; auditor_name: string; target: number | null; achieve: number | null }[]
}

export type BlockDay = { block_id: number; date: string; shift: Shift; supervisor: string | null; target: number; achieve: number; avl_min: number; earn_min: number }
export type MachineDay = { floor_id: number; date: string; idle_by_gauge: Record<string, number> } & Record<MachineField, number>

export type SmvRow = {
  po_id: number
  floor_id: number | null
  po_number: string
  buyer: string | null
  style: string | null
  style_name: string | null
  gauge: string | null
  order_qty: number
  mc_brand: string | null
  sample_smv: number | null
  production_smv: number | null
  remarks: string | null
}

export type GoalSection = "jacquard" | "linking" | "finishing"
export type GoalStep = { step: string; responsible?: string | null; follow_up?: string | null }
export type Goal = {
  section: GoalSection
  floor_id: number | null
  goal_pct: number | null
  /** Month (1–12) → efficiency % typed by hand; knitting months come from the days. */
  monthly: Record<string, number>
  causes: Record<string, string>
  steps: GoalStep[]
}
export type MonthEfficiency = { floor_id: number; month: number; earn: number; avl: number }
export type Goals = { year: number; company: IeMonth["company"]; goals: Goal[]; efficiency: MonthEfficiency[]; floors: Floor[] }

export type IeMonth = {
  month: string
  days: number
  company: { code: string | null; name: string | null; address: string | null }
  setup: Setup
  block_days: BlockDay[]
  machine_days: MachineDay[]
  inspection: (Inspector & { floor_id: number })[]
  smv: SmvRow[]
  efficiency: MonthEfficiency[]
  goals: Goal[]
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
const put = async <T>(url: string, body: unknown) => (await api.put(url, body)).data.data as T

const ieApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getIeSetup: builder.query<Setup, void>({
      queryFn: () => call(() => get<Setup>("/production/ie/setup")),
      providesTags: ["Production"],
    }),
    saveIeSetup: builder.mutation<Setup, { floors: unknown[]; blocks: unknown[] }>({
      queryFn: (body) => call(() => put<Setup>("/production/ie/setup", body)),
      invalidatesTags: ["Production"],
    }),
    getIeDay: builder.query<FloorDay, { date: string; floorId: number }>({
      queryFn: ({ date, floorId }) => call(() => get<FloorDay>(`/production/ie/day?date=${date}&floor_id=${floorId}`)),
      providesTags: ["Production"],
    }),
    saveIeDay: builder.mutation<FloorDay, SaveDay>({
      queryFn: (body) => call(() => put<FloorDay>("/production/ie/day", body)),
      invalidatesTags: ["Production"],
    }),
    getIeMonth: builder.query<IeMonth, string>({
      queryFn: (month) => call(() => get<IeMonth>(`/production/ie/month?month=${month}`)),
      providesTags: ["Production"],
    }),
    getSmv: builder.query<SmvRow[], string>({
      queryFn: (q) => call(() => get<SmvRow[]>(`/production/ie/smv${q ? `?q=${encodeURIComponent(q)}` : ""}`)),
      providesTags: ["Production"],
    }),
    saveSmv: builder.mutation<{ saved: number }, Pick<SmvRow, "po_id" | "floor_id" | "mc_brand" | "sample_smv" | "production_smv" | "remarks">[]>({
      queryFn: (rows) => call(() => put<{ saved: number }>("/production/ie/smv", { rows })),
      invalidatesTags: ["Production"],
    }),
    getGoals: builder.query<Goals, number>({
      queryFn: (year) => call(() => get<Goals>(`/production/ie/goals?year=${year}`)),
      providesTags: ["Production"],
    }),
    saveGoal: builder.mutation<Goals, Goal & { year: number }>({
      queryFn: (body) => call(() => put<Goals>("/production/ie/goals", body)),
      invalidatesTags: ["Production"],
    }),
  }),
})

export const {
  useGetIeSetupQuery,
  useSaveIeSetupMutation,
  useGetIeDayQuery,
  useSaveIeDayMutation,
  useGetIeMonthQuery,
  useGetSmvQuery,
  useSaveSmvMutation,
  useGetGoalsQuery,
  useSaveGoalMutation,
} = ieApi

// ------------------------------------------------------------------ helpers

/** "7", "7gg", "7 GG" → "7GG". */
export function gg(gauge: string | null | undefined) {
  const n = String(gauge ?? "").match(/\d+(\.\d+)?/)
  return n ? `${n[0]}GG` : String(gauge ?? "").trim().toUpperCase()
}

export const ggNumber = (gauge: string) => Number(gg(gauge).replace(/GG$/, "")) || 0

/** Finer first, as the sheets list them: 14GG, 12GG, 9GG, 7GG, 3GG. */
export const byGauge = (a: string, b: string) => ggNumber(b) - ggNumber(a)

export function thisMonth() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

export function monthTitle(month: string) {
  const [y, m] = month.split("-").map(Number)
  return { name: MONTHS[m - 1], short: MONTHS[m - 1].slice(0, 3), year: y }
}

/** A number box: "" stays empty, anything else becomes a number. */
export function num(value: string): number | null {
  if (value.trim() === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export const ratio = (a: number, b: number) => (b ? a / b : 0)

export function pct(value: number, digits = 0) {
  return `${(value * 100).toFixed(digits)}%`
}
