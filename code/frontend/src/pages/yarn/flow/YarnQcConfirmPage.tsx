import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { QcHistory } from "./QcHistory"
import { Segmented, YarnWork } from "./yarn-bits"
import { card, chip, day, errorText, kg, num, qcTone, stageTone, td, th, useConfirmYarnMutation, useGetYarnDeliveriesQuery, type Delivery } from "./yarn-flow-api"

/**
 * Stage 8: the controller reviews QC's result, confirms the final accepted
 * qty and updates the merchandiser with the qty and the QC status. Only a
 * confirmed result is inventory. A re-inspection comes back here as a new
 * revision; until it is confirmed the inventory keeps the earlier one.
 */

type Tab = "confirm" | "qc" | "done"

export function YarnQcConfirmPage() {
  const { user } = useAuth()
  const canWrite = user?.role === "super_admin" || Boolean(user?.writable?.includes("yarn"))
  const deliveries = useGetYarnDeliveriesQuery({ door: "yarn" })
  const [confirm, confirming] = useConfirmYarnMutation()
  const [params, setParams] = useSearchParams()

  const all = deliveries.data ?? []
  const toConfirm = all.filter((d) => d.stage === "To confirm")
  const withQc = all.filter((d) => d.stage === "Waiting for QC")
  const done = all.filter((d) => d.stage === "Confirmed")
  const tab = (params.get("tab") as Tab | null) ?? "confirm"
  const shown = tab === "confirm" ? toConfirm : tab === "qc" ? withQc : done

  const go = async (d: Delivery) => {
    const result = await confirm(d.id)
    if ("error" in result) return toast.error(errorText(result.error, "Not confirmed."))
    toast.success(`${d.ref} confirmed. The merchandiser has the final qty and QC status; the inventory is updated.`)
  }

  return (
    <div className="space-y-5">
      <PageHeader title="QC Confirmation" />
      <YarnWork />
      <Segmented
        value={tab}
        onChange={(key) => setParams(key === "confirm" ? {} : { tab: key }, { replace: true })}
        options={[
          { key: "confirm", label: "To confirm", count: toConfirm.length },
          { key: "qc", label: "With QC", count: withQc.length },
          { key: "done", label: "Confirmed", count: done.length },
        ]}
      />

      {shown.length === 0 ? (
        <EmptyState
          title={deliveries.isLoading ? "Loading…" : tab === "confirm" ? "No QC report waiting" : tab === "qc" ? "Nothing is with QC" : "Nothing confirmed yet"}
          description={tab === "confirm" ? "A QC report appears here when QC saves it." : ""}
        />
      ) : (
        shown.map((d) => {
          const latest = d.qc[d.qc.length - 1]
          const before = d.confirmed && latest && d.confirmed.rev !== latest.rev ? d.confirmed : null
          const accepted = latest ? Object.values(latest.rows).reduce((t, r) => t + r.accepted, 0) : 0
          return (
            <section key={d.id} className={cn(card, "overflow-hidden")}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/50 px-4 py-2.5 text-sm">
                <span className="font-semibold">{d.ref}</span>
                <span className="text-muted-foreground">{[day(d.date), d.supplier, d.challan ? `Challan ${d.challan}` : null].filter(Boolean).join(" · ")}</span>
                {latest ? <span className={cn(chip, qcTone[latest.status])}>{latest.status}{d.qc.length > 1 ? ` · rev ${latest.rev}` : ""}</span> : null}
                <span className="text-xs text-muted-foreground">{[latest?.remarks, latest?.inspected_by ? `by ${latest.inspected_by}` : null, latest ? day(latest.date) : null].filter(Boolean).join(" · ")}</span>
                <span className="ml-auto">
                  {tab === "confirm" && canWrite ? (
                    <Button type="button" size="sm" disabled={confirming.isLoading} onClick={() => void go(d)}>
                      Confirm final accepted qty · {kg(accepted)} KG
                    </Button>
                  ) : (
                    <span className={cn(chip, stageTone[d.stage])}>{d.stage}</span>
                  )}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-sm">
                  <thead className="border-b border-border">
                    <tr>
                      {["PI · PO", "Style · Colour", "Composition", "Merchandiser"].map((h) => <th key={h} className={th}>{h}</th>)}
                      {["Received", "Inspected", "Accepted", "Rejected"].map((h) => <th key={h} className={cn(th, "text-right")}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {d.rows.map((r) => {
                      const q = latest?.rows[r.id]
                      const was = before?.rows[r.id]
                      return (
                        <tr key={r.id} className="border-b border-border/60 last:border-0">
                          <td className={cn(td, "whitespace-nowrap")}>{r.pi_no} · {r.po_no}</td>
                          <td className={td}>{[r.style, r.colour].filter(Boolean).join(" · ")}</td>
                          <td className={td}>{r.composition}</td>
                          <td className={td}>{r.merchandiser ?? "—"}</td>
                          <td className={num}>{kg(r.received)}</td>
                          <td className={num}>{q ? kg(q.inspected) : "—"}</td>
                          <td className={cn(num, "font-semibold")}>
                            {q ? kg(q.accepted) : "—"}
                            {was && was.accepted !== q?.accepted ? <span className="block text-[11px] font-normal text-muted-foreground">was {kg(was.accepted)}</span> : null}
                          </td>
                          <td className={num}>{q ? kg(q.rejected) : "—"}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {d.qc.length ? <QcHistory delivery={d} /> : null}
            </section>
          )
        })
      )}
      <p className="text-xs text-muted-foreground">If a result looks wrong, ask QC to re-inspect: it comes back here as a new revision, and the earlier ones stay in the history.</p>
    </div>
  )
}
