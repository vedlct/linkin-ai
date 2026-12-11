import { ArrowDown, ArrowUp, Check, Plus, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { errorText } from "../flow/flow-api"
import { useGetIeSetupQuery, useSaveIeSetupMutation, type Setup } from "./ie-api"

/**
 * The knitting floors and their blocks, once: each floor's shift incharges and
 * the average SMV the idle sheet turns lost minutes into pieces with; each
 * block's gauge and its shift A and B supervisors. The daily entry lists
 * these blocks, and the reports group by them.
 */

export function IeSetupPage() {
  const setup = useGetIeSetupQuery()
  return (
    <div className="space-y-5">
      <PageHeader title="Knitting Floors & Blocks" />
      {setup.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : setup.error || !setup.data ? (
        <p className="text-sm text-destructive">{errorText(setup.error, "The setup could not be read.")}</p>
      ) : (
        <SetupForm key={setup.fulfilledTimeStamp} setup={setup.data} />
      )}
    </div>
  )
}

type FloorRow = { key: string; floor_id: number | null; floor_name: string; avg_smv: string; incharge_a: string; incharge_b: string }
type BlockRow = { key: string; block_id: number | null; floor: string; block_name: string; gauge: string; supervisor_a: string; supervisor_b: string }

let seq = 0
const newKey = () => `new-${++seq}`

function SetupForm({ setup }: { setup: Setup }) {
  const { canWrite } = useAuth()
  const writable = canWrite("production")
  const [save, saving] = useSaveIeSetupMutation()
  const [floors, setFloors] = useState<FloorRow[]>(() =>
    setup.floors
      .filter((f) => f.is_active)
      .map((f) => ({ key: `f${f.floor_id}`, floor_id: f.floor_id, floor_name: f.floor_name, avg_smv: f.avg_smv === null ? "" : String(f.avg_smv), incharge_a: f.incharge_a ?? "", incharge_b: f.incharge_b ?? "" })),
  )
  const [blocks, setBlocks] = useState<BlockRow[]>(() =>
    setup.blocks
      .filter((b) => b.is_active)
      .map((b) => ({ key: `b${b.block_id}`, block_id: b.block_id, floor: `f${b.floor_id}`, block_name: b.block_name, gauge: b.gauge, supervisor_a: b.supervisor_a ?? "", supervisor_b: b.supervisor_b ?? "" })),
  )

  const updFloor = (key: string, k: keyof FloorRow, v: string) => setFloors((all) => all.map((f) => (f.key === key ? { ...f, [k]: v } : f)))
  const updBlock = (key: string, k: keyof BlockRow, v: string) => setBlocks((all) => all.map((b) => (b.key === key ? { ...b, [k]: v } : b)))
  const move = (key: string, by: number) =>
    setBlocks((all) => {
      const i = all.findIndex((b) => b.key === key)
      const j = i + by
      if (j < 0 || j >= all.length) return all
      const next = [...all]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })

  const submit = async () => {
    if (floors.some((f) => !f.floor_name.trim())) return void toast.error("Every floor needs a name.")
    if (blocks.some((b) => !b.block_name.trim() || !b.gauge.trim())) return void toast.error("Every block needs a name and a gauge.")
    if (blocks.some((b) => !floors.some((f) => f.key === b.floor))) return void toast.error("Every block needs a floor.")
    try {
      await save({
        floors: floors.map((f) => ({
          floor_id: f.floor_id,
          key: f.key,
          floor_name: f.floor_name.trim(),
          avg_smv: f.avg_smv.trim() === "" ? null : Number(f.avg_smv),
          incharge_a: f.incharge_a.trim() || null,
          incharge_b: f.incharge_b.trim() || null,
        })),
        blocks: blocks.map((b) => {
          const floor = floors.find((f) => f.key === b.floor)!
          return {
            block_id: b.block_id,
            ...(floor.floor_id ? { floor_id: floor.floor_id } : { floor_key: floor.key }),
            block_name: b.block_name.trim(),
            gauge: b.gauge.trim(),
            supervisor_a: b.supervisor_a.trim() || null,
            supervisor_b: b.supervisor_b.trim() || null,
          }
        }),
      }).unwrap()
      toast.success("Floors and blocks saved.")
    } catch (error) {
      toast.error(errorText(error, "The setup could not be saved."))
    }
  }

  const box = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-70"
  const th = "px-2 py-2 text-left text-xs font-medium text-muted-foreground"

  return (
    <div className="space-y-5 pb-20">
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h2 className="font-semibold">Floors</h2>
            <p className="text-xs text-muted-foreground">Average SMV turns the idle sheet's lost minutes into lost pieces (the workbook uses 51 for the 4th floor and 44 for the 5th).</p>
          </div>
          {writable ? (
            <Button variant="outline" size="sm" onClick={() => setFloors((all) => [...all, { key: newKey(), floor_id: null, floor_name: "", avg_smv: "", incharge_a: "", incharge_b: "" }])}>
              <Plus /> Floor
            </Button>
          ) : null}
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className={th}>Floor name</th>
                <th className={cn(th, "w-32")}>Average SMV</th>
                <th className={th}>Shift A incharge</th>
                <th className={th}>Shift B incharge</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {floors.map((f) => (
                <tr key={f.key} className="border-t border-border">
                  <td className="px-2 py-1">
                    <input className={box} value={f.floor_name} maxLength={40} placeholder="4th Floor" disabled={!writable} onChange={(e) => updFloor(f.key, "floor_name", e.target.value)} aria-label="Floor name" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} inputMode="decimal" value={f.avg_smv} placeholder="51" disabled={!writable} onChange={(e) => updFloor(f.key, "avg_smv", e.target.value.replace(/[^\d.]/g, ""))} aria-label="Average SMV" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} value={f.incharge_a} maxLength={60} disabled={!writable} onChange={(e) => updFloor(f.key, "incharge_a", e.target.value)} aria-label="Shift A incharge" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} value={f.incharge_b} maxLength={60} disabled={!writable} onChange={(e) => updFloor(f.key, "incharge_b", e.target.value)} aria-label="Shift B incharge" />
                  </td>
                  <td className="px-1">
                    {writable ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Remove floor"
                        onClick={() => {
                          if (blocks.some((b) => b.floor === f.key)) return void toast.error("Move or remove this floor's blocks first.")
                          setFloors((all) => all.filter((x) => x.key !== f.key))
                        }}
                      >
                        <Trash2 />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {floors.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-4 text-sm text-muted-foreground">
                    No floor yet — add the knitting floors first, e.g. 4th Floor and 5th Floor.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card shadow-sm">
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h2 className="font-semibold">Blocks</h2>
            <p className="text-xs text-muted-foreground">In the order the sheets list them. The gauge most of a floor's blocks knit is totalled first; the rest after (e.g. "9GG, 3GG, 14GG").</p>
          </div>
          {writable ? (
            <Button
              variant="outline"
              size="sm"
              disabled={!floors.length}
              onClick={() => setBlocks((all) => [...all, { key: newKey(), block_id: null, floor: all.at(-1)?.floor ?? floors[0].key, block_name: "", gauge: all.at(-1)?.gauge ?? "7GG", supervisor_a: "", supervisor_b: "" }])}
            >
              <Plus /> Block
            </Button>
          ) : null}
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className={cn(th, "w-40")}>Floor</th>
                <th className={th}>Block</th>
                <th className={cn(th, "w-24")}>Gauge</th>
                <th className={th}>Shift A supervisor</th>
                <th className={th}>Shift B supervisor</th>
                <th className="w-28" />
              </tr>
            </thead>
            <tbody>
              {blocks.map((b, i) => (
                <tr key={b.key} className="border-t border-border">
                  <td className="px-2 py-1">
                    <select className={box} value={b.floor} disabled={!writable} onChange={(e) => updBlock(b.key, "floor", e.target.value)} aria-label="Floor">
                      {floors.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.floor_name || "(new floor)"}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} value={b.block_name} maxLength={40} placeholder="Block - B" disabled={!writable} onChange={(e) => updBlock(b.key, "block_name", e.target.value)} aria-label="Block name" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} value={b.gauge} maxLength={20} placeholder="7GG" disabled={!writable} onChange={(e) => updBlock(b.key, "gauge", e.target.value)} aria-label="Gauge" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} value={b.supervisor_a} maxLength={60} disabled={!writable} onChange={(e) => updBlock(b.key, "supervisor_a", e.target.value)} aria-label="Shift A supervisor" />
                  </td>
                  <td className="px-2 py-1">
                    <input className={box} value={b.supervisor_b} maxLength={60} disabled={!writable} onChange={(e) => updBlock(b.key, "supervisor_b", e.target.value)} aria-label="Shift B supervisor" />
                  </td>
                  <td className="px-1 whitespace-nowrap">
                    {writable ? (
                      <>
                        <Button variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => move(b.key, -1)}>
                          <ArrowUp />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label="Move down" disabled={i === blocks.length - 1} onClick={() => move(b.key, 1)}>
                          <ArrowDown />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label="Remove block" onClick={() => setBlocks((all) => all.filter((x) => x.key !== b.key))}>
                          <Trash2 />
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
              {blocks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-4 text-sm text-muted-foreground">
                    No block yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">A removed floor or block is switched off, not deleted — its days stay on the old months' reports.</p>
      </section>

      {writable ? (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <div className="rounded-xl border border-border bg-card/95 px-4 py-2 shadow-lg backdrop-blur">
            <Button onClick={submit} disabled={saving.isLoading}>
              <Check /> {saving.isLoading ? "Saving…" : "Save floors & blocks"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
