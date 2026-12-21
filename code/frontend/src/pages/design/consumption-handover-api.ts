import { api, toApiError } from "@/lib/api"
import { baseApi } from "@/services/base-api"

export type ReceiptRow = {
  source_item_id?: number
  category: "Yarn" | "Accessory"
  name: string
  unit: string
  received: number
  lot_no?: string
}
export type YarnInventoryReport = {
  version: number
  columns: {
    date: string
    kind: "receipt" | "replacement" | "return"
    reference?: string | null
  }[]
  rows: {
    source_item_id: number
    supplier?: string | null
    remarks?: string | null
    quantities: (number | null)[]
  }[]
}
export type SheetHandover = {
  id: number
  request_id: number
  po_number: string
  stage: "Sent to Yarn" | "With QC" | "QC Complete" | "Shared final"
  sent_at: string
  received_at: string | null
  inspected_at: string | null
  shared_at: string | null
  snapshot: {
    style: string
    buyer: string
    pieces: number
    revision: number
    sheet_details?: { yarn_type?: string | null } | null
    lines: Array<{
      source_item_id: number
      combo: string
      name: string
      category: string
      colour: string
      composition: string
      supplier: string
      pieces: number
      wastage_pct: number
      unit: string
      required_qty: number
      dozen_lbs: number | null
      net_lbs: number | null
      gross_lbs: number | null
    }>
  }
  receipt: { rows: ReceiptRow[]; remarks?: string } | null
  inventory?: YarnInventoryReport | null
  qc_result: {
    status: "Pass" | "Fail" | "Conditional"
    remarks?: string
    rows: Array<{ index: number; accepted: number; rejected: number }>
  } | null
}
async function call<T>(run: () => Promise<T>) {
  try {
    return { data: await run() }
  } catch (error) {
    const data = toApiError(error)
    return { error: { status: data.code, data } }
  }
}
const handovers = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getConsumptionHandovers: builder.query<SheetHandover[], void>({
      queryFn: () =>
        call(async () => (await api.get("/consumption-handovers")).data.data),
      providesTags: [{ type: "Design", id: "handovers" }],
    }),
    getSharedYarnInventory: builder.query<SheetHandover[], void>({
      queryFn: () =>
        call(
          async () =>
            (
              await api.get("/consumption-handovers", {
                params: { shared_inventory: 1 },
              })
            ).data.data
        ),
      providesTags: [{ type: "Design", id: "handovers" }],
    }),
    sendConsumptionToYarn: builder.mutation<
      SheetHandover,
      { id: number; po_number: string }
    >({
      queryFn: ({ id, po_number }) =>
        call(
          async () =>
            (
              await api.post(`/design-requests/${id}/send-to-yarn`, {
                po_number,
              })
            ).data.data
        ),
      invalidatesTags: ["Design", "Notifications"],
    }),
    updateConsumptionHandover: builder.mutation<
      SheetHandover,
      {
        id: number
        action: "receive" | "qc" | "share" | "inventory"
        body?: unknown
      }
    >({
      queryFn: ({ id, action, body }) =>
        call(
          async () =>
            (
              await api.request({
                method: action === "inventory" ? "put" : "post",
                url: `/consumption-handovers/${id}/${action}`,
                data: body ?? {},
              })
            ).data.data
        ),
      invalidatesTags: [{ type: "Design", id: "handovers" }, "Notifications"],
    }),
  }),
})
export const {
  useGetConsumptionHandoversQuery,
  useGetSharedYarnInventoryQuery,
  useSendConsumptionToYarnMutation,
  useUpdateConsumptionHandoverMutation,
} = handovers
