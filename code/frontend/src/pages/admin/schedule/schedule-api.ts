import type { IWorkbookData } from "@univerjs/presets"

import { api } from "@/lib/api"

import type { HighlightKey, ScheduleColumn, ScheduleRow, SyncState } from "./schedule-fields"

/** What is kept on the server: the workbook, and what its tied rows last agreed with their orders. */
export type ScheduleDocument = {
  snapshot: IWorkbookData
  sync: SyncState
}

export type MonthRows = {
  key: string
  label: string
  rows: ScheduleRow[]
}

export type LoadedSchedule = {
  version: number
  document: ScheduleDocument | null
  months: MonthRows[]
  columns: ScheduleColumn[]
  key: HighlightKey[]
}

export type RowResult =
  | { po_id: number; row: ScheduleRow; error?: undefined }
  | { po_id: number; row?: undefined; error: { code: string; message: string; fields?: string[] } }

/** A year of sheets takes a moment to come down and longer to go up. */
const WORKBOOK_TIMEOUT = 120000

export async function loadSchedule(rowsOnly = false): Promise<LoadedSchedule> {
  const response = await api.get("/master-schedule/workbook", {
    params: rowsOnly ? { rows_only: 1 } : undefined,
    timeout: WORKBOOK_TIMEOUT,
  })

  return response.data.data as LoadedSchedule
}

/**
 * Save the workbook, packed.
 *
 * The document is megabytes as text and a tenth of that gzipped, and it is
 * saved every time somebody pauses — so it goes up packed, and the server
 * keeps the bytes as they arrive.
 */
export async function saveSchedule(document: ScheduleDocument, startedFrom: number): Promise<number> {
  const text = JSON.stringify(document)
  const packed = await new Response(
    new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))
  ).arrayBuffer()

  const response = await api.put("/master-schedule/workbook", packed, {
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Workbook-Version": String(startedFrom),
    },
    timeout: WORKBOOK_TIMEOUT,
  })

  return response.data.data.version as number
}

export async function patchRows(
  rows: { po_id: number; changes: Record<string, unknown> }[]
): Promise<RowResult[]> {
  const response = await api.patch("/master-schedule/rows", { rows }, { timeout: WORKBOOK_TIMEOUT })

  return response.data.data.results as RowResult[]
}

export async function insertRow(month: string, position: number): Promise<ScheduleRow> {
  const response = await api.post(`/master-schedule/month/${month}/rows`, { position })

  return response.data.data.row as ScheduleRow
}

/** Paint a row: management and merchandising, who read the sheet without keeping it. */
export async function colourRow(poId: number, change: { schedule_highlight?: string | null; schedule_awareness?: boolean }): Promise<void> {
  await api.patch(`/master-schedule/rows/${poId}/colour`, change)
}

export async function deleteRow(poId: number): Promise<void> {
  await api.delete(`/master-schedule/rows/${poId}`)
}

export async function reorderMonth(month: string, poIds: number[]): Promise<void> {
  await api.put(`/master-schedule/month/${month}/order`, { po_ids: poIds })
}

/**
 * A change somebody made on the order form, waiting for the GM before it goes
 * on the sheet: one cell of an order, or a whole order new to the sheet.
 */
export type ScheduleChange = {
  request_id: number
  po_id: number
  kind: "cell" | "new_row" | "remove_row"
  /** The sheet column, as the schedule names it; null for a new order. */
  column: string | null
  /** The column as the sheet heads it. */
  head: string
  /** What the sheet said when the change was asked for. */
  old_value: string | null
  /** What the sheet will say once it is approved. */
  new_value: string | null
  /** What the sheet says now. */
  current_value: string | null
  requested_by: string | null
  requested_at: string | null
  month: string | null
  po_number: string | null
  style_no: string | null
}

export async function loadChanges(): Promise<ScheduleChange[]> {
  const response = await api.get("/master-schedule/changes")

  return response.data.data.changes as ScheduleChange[]
}

/** Approve a waiting change: as it was asked, or with what the GM corrected it to. */
export async function approveChange(id: number, corrected?: string): Promise<void> {
  await api.post(
    `/master-schedule/changes/${id}/approve`,
    corrected === undefined ? {} : { edited: true, value: corrected }
  )
}

export async function rejectChange(id: number): Promise<void> {
  await api.post(`/master-schedule/changes/${id}/reject`)
}
