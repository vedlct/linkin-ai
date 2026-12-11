import { Search } from "lucide-react"
import { useState } from "react"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { QcHistory } from "./QcHistory"
import { Segmented } from "./yarn-bits"
import {
  QC_STATUSES,
  card,
  cellField,
  chip,
  day,
  errorText,
  field,
  kg,
  label,
  num,
  qcTone,
  stageTone,
  td,
  th,
  today,
  useGetYarnDeliveriesQuery,
  useReportQcMutation,
  type Delivery,
  type QcStatus,
} from "./yarn-flow-api"

/**
 * Stage 7, QC's part. The controller notifies QC right after receipt; QC
 * inspects the delivery and records inspected, accepted and rejected qty, the
 * QC status, remarks and date. The result goes to the controller to confirm.
 * A re-inspection adds a revision — the earlier ones stay.
 */

type Figures = { inspected: string; accepted: string; rejected: string }
type Draft = { rows: Record<number, Figures>; status: QcStatus | ""; remarks: string; date: string }

export function QualityYarnQcPage() {
  const { user } = useAuth()
  const canWrite = user?.role === "super_admin" || Boolean(user?.writable?.includes("quality"))
  const deliveries = useGetYarnDeliveriesQuery({ door: "quality" })
  const [report, saving] = useReportQcMutation()
  const [params, setParams] = useSearchParams()
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [search, setSearch] = useState("")
  const tab = params.get("tab") === "done" ? "done" : "todo"

  const all = deliveries.data ?? []
  const todo = all.filter((d) => d.stage === "Waiting for QC")
  const done = all.filter((d) => d.qc.length > 0)
  const needle = search.trim().toLowerCase()
  const shown = (tab === "todo" ? todo : done).filter(
    (d) => !needle || [d.ref, d.supplier, d.challan ?? "", ...d.rows.map((r) => `${r.pi_no} ${r.po_no} ${r.style} ${r.colour} ${r.lot ?? ""}`)].some((v) => v.toLowerCase().includes(needle))
  )

  const blank = (d: Delivery): Draft => ({
    rows: Object.fromEntries(d.rows.map((r) => [r.id, { inspected: String(r.received), accepted: "", rejected: "" }])),
    status: "",
    remarks: "",
    date: today(),
  })
  const draftOf = (d: Delivery) => drafts[d.id] ?? blank(d)
  const setRow = (d: Delivery, rowId: number, patch: Partial<Figures>) =>
    setDrafts((all) => {
      const draft = all[d.id] ?? blank(d)
      const next = { ...draft.rows[rowId], ...patch }
      // Typing one of accepted / rejected fills the other from the inspected qty.
      if ("accepted" in patch && patch.accepted !== "" && Number(next.inspected) >= Number(patch.accepted)) next.rejected = String(+(Number(next.inspected) - Number(patch.accepted)).toFixed(3))
      if ("rejected" in patch && patch.rejected !== "" && Number(next.inspected) >= Number(patch.rejected)) next.accepted = String(+(Number(next.inspected) - Number(patch.rejected)).toFixed(3))
      return { ...all, [d.id]: { ...draft, rows: { ...draft.rows, [rowId]: next } } }
    })
  const setHead = (d: Delivery, patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [d.id]: { ...(all[d.id] ?? blank(d)), ...patch } }))
  const drop = (id: number) =>
    setDrafts((all) => {
      const next = { ...all }
      delete next[id]
      return next
    })

  const save = async (d: Delivery) => {
    const draft = draftOf(d)
    const rows = []
    for (const r of d.rows) {
      const f = draft.rows[r.id]
      const inspected = Number(f.inspected)
      const accepted = f.accepted.trim() === "" ? NaN : Number(f.accepted)
      const rejected = Number(f.rejected || 0)
      if (!(inspected >= 0) || inspected > r.received + 0.0005) return toast.error(`${r.po_no} · ${r.colour}: inspected must be between 0 and ${kg(r.received)} KG received.`)
      if (Number.isNaN(accepted) || accepted < 0 || rejected < 0 || accepted + rejected > inspected + 0.0005) return toast.error(`${r.po_no} · ${r.colour}: give accepted and rejected; together not more than inspected.`)
      rows.push({ row_id: r.id, inspected, accepted, rejected })
    }
    if (!draft.status) return toast.error("Choose the QC status.")
    const result = await report({ id: d.id, body: { qc_date: draft.date, qc_status: draft.status, ...(draft.remarks.trim() ? { remarks: draft.remarks.trim() } : {}), rows } })
    if ("error" in result) return toast.error(errorText(result.error, "The QC report was not saved."))
    toast.success(`${d.ref}: QC report sent to the yarn controller (rev ${result.data.rev}).`)
    drop(d.id)
  }

  const reinspect = (d: Delivery) => {
    const latest = d.qc[d.qc.length - 1]
    setDrafts((all) => ({
      ...all,
      [d.id]: {
        rows: Object.fromEntries(d.rows.map((r) => [r.id, { inspected: String(latest?.rows[r.id]?.inspected ?? r.received), accepted: String(latest?.rows[r.id]?.accepted ?? ""), rejected: String(latest?.rows[r.id]?.rejected ?? "") }])),
        status: latest?.status ?? "",
        remarks: "",
        date: today(),
      },
    }))
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Yarn QC" />
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <Segmented
          value={tab}
          onChange={(key) => setParams(key === "done" ? { tab: "done" } : {}, { replace: true })}
          options={[
            { key: "todo", label: "To inspect", count: todo.length },
            { key: "done", label: "Inspected", count: done.length },
          ]}
        />
        <label className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Delivery Ref, PI, PO, style, colour, lot" className={cn(field, "pl-9")} />
        </label>
      </div>

      {shown.length === 0 ? (
        <EmptyState
          title={deliveries.isLoading ? "Loading…" : tab === "todo" ? "Nothing to inspect" : "Nothing inspected yet"}
          description={tab === "todo" ? "A delivery appears here when the yarn controller receives it." : "QC reports appear here once saved."}
        />
      ) : (
        shown.map((d) => {
          const latest = d.qc[d.qc.length - 1]
          const editing = canWrite && (d.stage === "Waiting for QC" || Boolean(drafts[d.id]))
          const draft = draftOf(d)
          return (
            <section key={d.id} className={cn(card, "overflow-hidden")}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/50 px-4 py-2.5 text-sm">
                <span className="font-semibold">{d.ref}</span>
                <span className="text-muted-foreground">{[day(d.date), d.supplier, d.challan ? `Challan ${d.challan}` : null].filter(Boolean).join(" · ")}</span>
                <span className={cn(chip, stageTone[d.stage], "ml-auto")}>{d.stage}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-sm">
                  <thead className="border-b border-border">
                    <tr>
                      {["PI · PO", "Style · Colour", "Composition", "Lot"].map((h) => <th key={h} className={th}>{h}</th>)}
                      {["Received", "Inspected", "Accepted", "Rejected"].map((h) => <th key={h} className={cn(th, "text-right")}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {d.rows.map((r) => {
                      const f = draft.rows[r.id]
                      const shownQc = latest?.rows[r.id]
                      return (
                        <tr key={r.id} className="border-b border-border/60 last:border-0">
                          <td className={cn(td, "whitespace-nowrap")}>{r.pi_no} · {r.po_no}</td>
                          <td className={td}>{[r.style, r.colour].filter(Boolean).join(" · ")}</td>
                          <td className={td}>{r.composition}</td>
                          <td className={cn(td, "whitespace-nowrap")}>{r.lot ?? ""}</td>
                          <td className={num}>{kg(r.received)}</td>
                          {editing && f ? (
                            <>
                              <td className={cn(td, "w-28")}><input aria-label={`${d.ref} ${r.colour} inspected`} inputMode="decimal" className={cn(cellField, "text-right tabular-nums")} value={f.inspected} onChange={(e) => setRow(d, r.id, { inspected: e.target.value })} /></td>
                              <td className={cn(td, "w-28")}><input aria-label={`${d.ref} ${r.colour} accepted`} inputMode="decimal" className={cn(cellField, "text-right tabular-nums")} value={f.accepted} onChange={(e) => setRow(d, r.id, { accepted: e.target.value })} /></td>
                              <td className={cn(td, "w-28")}><input aria-label={`${d.ref} ${r.colour} rejected`} inputMode="decimal" className={cn(cellField, "text-right tabular-nums")} value={f.rejected} onChange={(e) => setRow(d, r.id, { rejected: e.target.value })} /></td>
                            </>
                          ) : (
                            <>
                              <td className={num}>{shownQc ? kg(shownQc.inspected) : "—"}</td>
                              <td className={num}>{shownQc ? kg(shownQc.accepted) : "—"}</td>
                              <td className={num}>{shownQc ? kg(shownQc.rejected) : "—"}</td>
                            </>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {editing ? (
                <div className="grid gap-3 border-t border-border p-4 sm:grid-cols-2 lg:grid-cols-[12rem_1fr_10rem_auto] lg:items-end">
                  <div>
                    <label className={label} htmlFor={`qc-status-${d.id}`}>QC status</label>
                    <select id={`qc-status-${d.id}`} className={field} value={draft.status} onChange={(e) => setHead(d, { status: e.target.value as QcStatus })}>
                      <option value="">Choose…</option>
                      {QC_STATUSES.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={label} htmlFor={`qc-remarks-${d.id}`}>Remarks</label>
                    <input id={`qc-remarks-${d.id}`} className={field} value={draft.remarks} onChange={(e) => setHead(d, { remarks: e.target.value })} placeholder="Shade, count, strength…" />
                  </div>
                  <div>
                    <label className={label} htmlFor={`qc-date-${d.id}`}>QC date</label>
                    <input id={`qc-date-${d.id}`} type="date" className={field} value={draft.date} onChange={(e) => setHead(d, { date: e.target.value })} />
                  </div>
                  <div className="flex gap-1.5">
                    <Button type="button" disabled={saving.isLoading} onClick={() => void save(d)}>{d.qc.length ? "Save re-inspection" : "Save QC report"}</Button>
                    {d.qc.length ? <Button type="button" variant="ghost" onClick={() => drop(d.id)}>Cancel</Button> : null}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 text-sm">
                  {latest ? <span className={cn(chip, qcTone[latest.status])}>{latest.status}</span> : null}
                  <span className="text-muted-foreground">{[latest?.remarks, latest ? day(latest.date) : null, latest?.inspected_by].filter(Boolean).join(" · ")}</span>
                  {canWrite ? <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => reinspect(d)}>Re-inspect</Button> : null}
                </div>
              )}
              {d.qc.length ? <QcHistory delivery={d} /> : null}
            </section>
          )
        })
      )}
      <p className="text-xs text-muted-foreground">The received qty is never changed. Each QC report is a revision; only what the yarn controller confirms becomes inventory.</p>
    </div>
  )
}
