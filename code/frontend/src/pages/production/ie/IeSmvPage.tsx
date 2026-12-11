import { Check, Search } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { errorText } from "../flow/flow-api"
import { field } from "../flow/flow-bits"
import { gg, useGetIeSetupQuery, useGetSmvQuery, useSaveSmvMutation, type Floor, type SmvRow } from "./ie-api"

/**
 * Costing (sample) SMV against the SMV the floor actually knits at, per
 * order: the deviation, the improvement and the minutes saved over the
 * order's quantity. The running orders are listed; any other is found by
 * its number.
 */

export function IeSmvPage() {
  const [query, setQuery] = useState("")
  const [search, setSearch] = useState("")
  const list = useGetSmvQuery(search)
  const setup = useGetIeSetupQuery()
  const floors = useMemo(() => setup.data?.floors.filter((f) => f.is_active) ?? [], [setup.data])

  return (
    <div className="space-y-5">
      <PageHeader title="Style SMV" />
      <div className="flex flex-wrap items-center gap-3">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            setSearch(query.trim())
          }}
        >
          <input className={cn(field, "w-64")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an order by PO number" aria-label="PO number" />
          <Button type="submit" variant="outline">
            <Search /> Find
          </Button>
          {search ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setQuery("")
                setSearch("")
              }}
            >
              Running orders
            </Button>
          ) : null}
        </form>
        <p className="text-xs text-muted-foreground">
          {search ? `Orders matching "${search}".` : "The orders in production in the last two months, and any that already have an SMV."} The month's sheet is in{" "}
          <Link to="/production/ie" className="underline">
            IE Reports
          </Link>
          .
        </p>
      </div>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.error || !list.data ? (
        <p className="text-sm text-destructive">{errorText(list.error, "The orders could not be read.")}</p>
      ) : (
        <SmvTable key={`${search}:${list.fulfilledTimeStamp}`} rows={list.data} floors={floors} />
      )}
    </div>
  )
}

type Draft = { floor_id: string; mc_brand: string; sample_smv: string; production_smv: string; remarks: string }

const toDraft = (r: SmvRow): Draft => ({
  floor_id: r.floor_id ? String(r.floor_id) : "",
  mc_brand: r.mc_brand ?? "",
  sample_smv: r.sample_smv === null ? "" : String(r.sample_smv),
  production_smv: r.production_smv === null ? "" : String(r.production_smv),
  remarks: r.remarks ?? "",
})

function SmvTable({ rows, floors }: { rows: SmvRow[]; floors: Floor[] }) {
  const { canWrite } = useAuth()
  const writable = canWrite("production")
  const [save, saving] = useSaveSmvMutation()
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() => Object.fromEntries(rows.map((r) => [r.po_id, toDraft(r)])))
  const changed = rows.filter((r) => JSON.stringify(toDraft(r)) !== JSON.stringify(drafts[r.po_id]))
  const upd = (poId: number, k: keyof Draft, v: string) => setDrafts((all) => ({ ...all, [poId]: { ...all[poId], [k]: v } }))

  const submit = async () => {
    try {
      await save(
        changed.map((r) => {
          const d = drafts[r.po_id]
          return {
            po_id: r.po_id,
            floor_id: d.floor_id ? Number(d.floor_id) : null,
            mc_brand: d.mc_brand.trim() || null,
            sample_smv: d.sample_smv === "" ? null : Number(d.sample_smv),
            production_smv: d.production_smv === "" ? null : Number(d.production_smv),
            remarks: d.remarks.trim() || null,
          }
        }),
      ).unwrap()
      toast.success(`${changed.length} order${changed.length === 1 ? "" : "s"} saved.`)
    } catch (error) {
      toast.error(errorText(error, "The SMVs could not be saved."))
    }
  }

  if (!rows.length) return <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">No order found.</p>

  const box = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-70"
  const th = "px-2 py-2 text-left text-xs font-medium text-muted-foreground"
  const smv = (v: string) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1")

  return (
    <div className="space-y-3 pb-20">
      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[1200px] text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className={th}>Buyer</th>
              <th className={th}>Style / PO</th>
              <th className={cn(th, "text-right")}>Qty</th>
              <th className={th}>GG</th>
              <th className={cn(th, "w-32")}>Floor</th>
              <th className={cn(th, "w-28")}>M/C brand</th>
              <th className={cn(th, "w-24 text-right")}>Sample SMV</th>
              <th className={cn(th, "w-24 text-right")}>Prod. SMV</th>
              <th className={cn(th, "text-right")}>Deviation</th>
              <th className={cn(th, "text-right")}>Improve %</th>
              <th className={cn(th, "text-right")}>Save times</th>
              <th className={cn(th, "w-64")}>Remarks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const d = drafts[r.po_id]
              const has = d.sample_smv !== "" && d.production_smv !== ""
              const dev = has ? Number(d.sample_smv) - Number(d.production_smv) : null
              return (
                <tr key={r.po_id} className="border-t border-border">
                  <td className="px-2 py-1">{r.buyer ?? "—"}</td>
                  <td className="px-2 py-1">
                    <div className="font-medium">{r.style ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">{r.po_number}</div>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.order_qty.toLocaleString()}</td>
                  <td className="px-2 py-1">{gg(r.gauge) || "—"}</td>
                  <td className="px-2 py-1">
                    <select className={box} value={d.floor_id} disabled={!writable} onChange={(e) => upd(r.po_id, "floor_id", e.target.value)} aria-label="Floor">
                      <option value="">—</option>
                      {floors.map((f) => (
                        <option key={f.floor_id} value={f.floor_id}>
                          {f.floor_name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} value={d.mc_brand} maxLength={40} placeholder="FENGFAN" disabled={!writable} onChange={(e) => upd(r.po_id, "mc_brand", e.target.value)} aria-label="Machine brand" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={cn(box, "text-right")} inputMode="decimal" value={d.sample_smv} disabled={!writable} onChange={(e) => upd(r.po_id, "sample_smv", smv(e.target.value))} aria-label="Sample SMV" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={cn(box, "text-right")} inputMode="decimal" value={d.production_smv} disabled={!writable} onChange={(e) => upd(r.po_id, "production_smv", smv(e.target.value))} aria-label="Production SMV" />
                  </td>
                  <td className={cn("px-2 py-1 text-right font-medium tabular-nums", dev !== null && dev > 0 && "text-emerald-600", dev !== null && dev < 0 && "text-rose-600")}>
                    {dev === null ? "—" : dev === 0 ? "NIL" : `${Math.abs(Math.round(dev * 100) / 100)} ${dev > 0 ? "▲" : "▼"}`}
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{has && Number(d.sample_smv) ? `${Math.round((1 - Number(d.production_smv) / Number(d.sample_smv)) * 100)}%` : "—"}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{dev === null ? "—" : `${Math.round(dev * r.order_qty).toLocaleString()} min`}</td>
                  <td className="px-2 py-1">
                    <input className={box} value={d.remarks} maxLength={255} disabled={!writable} onChange={(e) => upd(r.po_id, "remarks", e.target.value)} aria-label="Remarks" />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Deviation = sample SMV − production SMV (▲ the floor knits faster than costed). Save times = deviation × quantity.</p>
      {writable ? (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card/95 px-4 py-2 shadow-lg backdrop-blur">
            <span className="text-sm text-muted-foreground">{changed.length ? `${changed.length} changed` : "No change"}</span>
            <Button onClick={submit} disabled={!changed.length || saving.isLoading}>
              <Check /> Save
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
