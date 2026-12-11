import { PackageCheck } from "lucide-react"
import { Fragment, useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { YarnWork } from "./yarn-bits"
import {
  card,
  cellField,
  chip,
  day,
  errorText,
  field,
  kg,
  label,
  num,
  stageTone,
  td,
  th,
  today,
  useGetYarnDeliveriesQuery,
  useGetYarnLinesQuery,
  useGetYarnNextRefQuery,
  useGetYarnPisQuery,
  useReceiveYarnMutation,
  type PiLine,
} from "./yarn-flow-api"

/**
 * Stage 6: the vendor delivers to the factory. The controller receives the
 * lot, creates the Delivery Ref, identifies it against PO, style, colour,
 * composition, vendor and PI, verifies the qty and creates the allocation
 * rows — one delivery may carry several POs, styles and PIs (rules B and C),
 * and a PI may come in several deliveries (rule A). Saving informs the
 * merchandiser and notifies QC.
 */

type Entry = { qty: string; lot: string }

export function YarnReceiveDeliveryPage() {
  const { user } = useAuth()
  const canWrite = user?.role === "super_admin" || Boolean(user?.writable?.includes("yarn"))
  const [params] = useSearchParams()
  const lines = useGetYarnLinesQuery({ door: "yarn" })
  const deliveries = useGetYarnDeliveriesQuery({ door: "yarn" })
  const pis = useGetYarnPisQuery({ door: "yarn" })
  const nextRef = useGetYarnNextRefQuery()
  const [receive, saving] = useReceiveYarnMutation()

  const [head, setHead] = useState({ receive_date: today(), supplier: params.get("supplier") ?? "", challan_no: "", remarks: "" })
  const [entries, setEntries] = useState<Record<number, Entry>>({})

  const all = useMemo(() => lines.data ?? [], [lines.data])
  const suppliers = useMemo(() => [...new Set(all.filter((l) => l.recorded && l.outstanding > 0).map((l) => l.supplier))].sort(), [all])
  const unrecorded = (pis.data ?? []).filter((p) => p.state === "Handed over" && p.supplier.toLowerCase() === head.supplier.toLowerCase()).length

  const offered = all.filter((l) => l.recorded && l.outstanding > 0 && l.supplier.toLowerCase() === head.supplier.trim().toLowerCase())
  const byPi = useMemo(() => {
    const map = new Map<string, PiLine[]>()
    for (const l of offered) map.set(l.pi_no, [...(map.get(l.pi_no) ?? []), l])
    return [...map.entries()]
  }, [offered])

  const filled = offered.filter((l) => Number(entries[l.id]?.qty) > 0)
  const total = filled.reduce((t, l) => t + Number(entries[l.id].qty), 0)
  const setEntry = (id: number, patch: Partial<Entry>) => setEntries((all) => ({ ...all, [id]: { ...(all[id] ?? { qty: "", lot: "" }), ...patch } }))

  const save = async (overOk = false) => {
    if (!head.supplier.trim()) return toast.error("Choose the vendor.")
    if (!filled.length) return toast.error("Type the received qty against at least one PI line.")
    const over = filled.filter((l) => Number(entries[l.id].qty) > l.outstanding)
    if (over.length && !overOk) {
      return toast.warning(`${over.length === 1 ? "A line gets" : `${over.length} lines get`} more than the PI's outstanding qty.`, {
        description: "Verify against the challan. Save anyway if it is right.",
        action: { label: "Save anyway", onClick: () => void save(true) },
        duration: 10000,
      })
    }
    const result = await receive({
      receive_date: head.receive_date,
      supplier: head.supplier.trim(),
      ...(head.challan_no.trim() ? { challan_no: head.challan_no.trim() } : {}),
      ...(head.remarks.trim() ? { remarks: head.remarks.trim() } : {}),
      rows: filled.map((l) => ({ line_id: l.id, qty: Number(entries[l.id].qty), ...(entries[l.id].lot.trim() ? { lot_no: entries[l.id].lot.trim() } : {}) })),
    })
    if ("error" in result) return toast.error(errorText(result.error, "The delivery was not saved."))
    toast.success(`${result.data.ref} saved — ${filled.length} allocation row${filled.length === 1 ? "" : "s"}. The merchandiser is informed and QC is notified.`)
    setEntries({})
    setHead((h) => ({ ...h, challan_no: "", remarks: "" }))
  }

  const recent = (deliveries.data ?? []).slice(0, 30)

  return (
    <div className="space-y-5">
      <PageHeader title="Receive Yarn" />
      <YarnWork />

      {canWrite ? (
        <section className={cn(card, "divide-y divide-border")}>
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className={label} htmlFor="rv-supplier">Vendor</label>
              <select id="rv-supplier" className={field} value={head.supplier} onChange={(e) => { setHead({ ...head, supplier: e.target.value }); setEntries({}) }}>
                <option value="">Choose the vendor…</option>
                {[...new Set([...suppliers, ...(head.supplier && !suppliers.includes(head.supplier) ? [head.supplier] : [])])].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="rv-date">Receive date</label>
              <input id="rv-date" type="date" className={field} value={head.receive_date} onChange={(e) => setHead({ ...head, receive_date: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="rv-challan">Challan No</label>
              <input id="rv-challan" className={field} value={head.challan_no} onChange={(e) => setHead({ ...head, challan_no: e.target.value })} />
            </div>
            <div>
              <span className={label}>Delivery Ref</span>
              <span className="flex h-10 items-center gap-2">
                <span className="rounded-lg bg-muted px-2.5 py-1.5 text-sm font-semibold tabular-nums">{nextRef.data?.ref ?? "…"}</span>
                <span className="text-xs text-muted-foreground">given on save</span>
              </span>
            </div>
          </div>

          <div className="p-4">
            {!head.supplier ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Choose the vendor to see their recorded PIs.</p>
            ) : byPi.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Nothing is outstanding on this vendor's recorded PIs.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full min-w-[980px] text-sm">
                  <thead className="border-b border-border">
                    <tr>
                      {["PO", "Style", "Composition", "Colour"].map((h) => <th key={h} className={th}>{h}</th>)}
                      <th className={cn(th, "text-right")}>PI Qty</th>
                      <th className={cn(th, "text-right")}>Outstanding</th>
                      <th className={cn(th, "text-right")}>Received (KG)</th>
                      <th className={th}>Lot No</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byPi.map(([piNo, group]) => (
                      <Fragment key={piNo}>
                        <tr className="bg-muted/60">
                          <td colSpan={8} className="px-3 py-1.5 text-xs font-semibold">PI {piNo}<span className="ml-2 font-normal text-muted-foreground">{group[0].merchandiser}</span></td>
                        </tr>
                        {group.map((l) => {
                          const e = entries[l.id] ?? { qty: "", lot: "" }
                          return (
                            <tr key={l.id} className={cn("border-b border-border/60", Number(e.qty) > 0 && "bg-sky-50/60 dark:bg-sky-400/5")}>
                              <td className={cn(td, "whitespace-nowrap")}>{l.po_no}</td>
                              <td className={td}>{l.style}</td>
                              <td className={td}>{l.composition}</td>
                              <td className={td}>{l.colour || "—"}</td>
                              <td className={num}>{kg(l.pi_qty)}</td>
                              <td className={num}>{kg(l.outstanding)}</td>
                              <td className={cn(td, "w-36")}>
                                <input
                                  aria-label={`${piNo} ${l.po_no} ${l.colour} received`}
                                  inputMode="decimal"
                                  className={cn(cellField, "text-right tabular-nums", Number(e.qty) > l.outstanding && "border-amber-500")}
                                  value={e.qty}
                                  onChange={(ev) => setEntry(l.id, { qty: ev.target.value })}
                                />
                              </td>
                              <td className={cn(td, "w-36")}>
                                <input aria-label={`${piNo} ${l.po_no} ${l.colour} lot`} className={cellField} value={e.lot} onChange={(ev) => setEntry(l.id, { lot: ev.target.value })} />
                              </td>
                            </tr>
                          )
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {unrecorded > 0 ? (
              <p className="mt-2 text-xs text-violet-700 dark:text-violet-300">
                {unrecorded} PI{unrecorded === 1 ? "" : "s"} from this vendor {unrecorded === 1 ? "is" : "are"} handed over but not recorded yet — <Link className="underline" to="/yarn/pis?tab=new">record {unrecorded === 1 ? "it" : "them"}</Link> first.
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <input aria-label="Remarks" className={cn(field, "sm:max-w-md")} value={head.remarks} onChange={(e) => setHead({ ...head, remarks: e.target.value })} placeholder="Remarks (optional)" />
            <div className="flex items-center gap-4">
              {filled.length ? (
                <span className="text-sm text-muted-foreground tabular-nums">
                  {filled.length} row{filled.length === 1 ? "" : "s"} · <b className="text-foreground">{kg(total)}</b> KG
                </span>
              ) : null}
              <Button type="button" disabled={saving.isLoading} onClick={() => void save()}>
                <PackageCheck className="size-4" />
                {saving.isLoading ? "Saving…" : "Save and notify QC"}
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Recent deliveries</h2>
        {recent.length === 0 ? (
          <EmptyState title={deliveries.isLoading ? "Loading…" : "Nothing received yet"} description="A delivery appears here once it is saved." />
        ) : (
          <div className={cn(card, "overflow-x-auto")}>
            <table className="w-full min-w-[980px] text-sm">
              <thead className="border-b border-border">
                <tr>
                  {["Delivery Ref", "Vendor · Challan", "PI · PO", "Style · Colour", "Lot"].map((h) => <th key={h} className={th}>{h}</th>)}
                  <th className={cn(th, "text-right")}>Received</th>
                  <th className={cn(th, "text-right")}>Accepted</th>
                  <th className={th}>Stage</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((d) =>
                  d.rows.map((r, i) => (
                    <tr key={r.id} className={cn("border-border/60", i === d.rows.length - 1 ? "border-b border-border" : "")}>
                      {i === 0 ? (
                        <>
                          <td className={cn(td, "align-top")} rowSpan={d.rows.length}>
                            <span className="font-semibold whitespace-nowrap">{d.ref}</span>
                            <span className="block text-xs whitespace-nowrap text-muted-foreground">{day(d.date)}</span>
                          </td>
                          <td className={cn(td, "align-top")} rowSpan={d.rows.length}>
                            {d.supplier}
                            {d.challan ? <span className="block text-xs text-muted-foreground">Challan {d.challan}</span> : null}
                          </td>
                        </>
                      ) : null}
                      <td className={cn(td, "whitespace-nowrap")}>{r.pi_no} · {r.po_no}</td>
                      <td className={td}>{[r.style, r.colour].filter(Boolean).join(" · ")}</td>
                      <td className={cn(td, "whitespace-nowrap")}>{r.lot ?? ""}</td>
                      <td className={num}>{kg(r.received)}</td>
                      <td className={num}>{d.confirmed?.rows[r.id] ? kg(d.confirmed.rows[r.id].accepted) : "—"}</td>
                      {i === 0 ? (
                        <td className={cn(td, "align-top")} rowSpan={d.rows.length}><span className={cn(chip, stageTone[d.stage])}>{d.stage}</span></td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
