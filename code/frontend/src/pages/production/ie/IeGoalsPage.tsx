import { Check, ChevronLeft, ChevronRight, Download, Plus, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { errorText } from "../flow/flow-api"
import { label } from "../flow/flow-bits"
import { MONTHS, useGetGoalsQuery, useSaveGoalMutation, type Goal, type Goals, type GoalSection, type GoalStep } from "./ie-api"
import { goalSheet, monthlyEfficiency, weakestMonths } from "./ie-sheets"
import { exportBook, SheetView } from "./sheet-kit"

/**
 * The IE goal sheet (BWSL/QMS(GOAL)/03/002) for a year: the goal %, each
 * month's efficiency, the root causes of the weak months and the steps with
 * who is responsible and who follows up. Knitting (jacquard) months come from
 * the daily entries; linking and finishing months are typed here.
 */

const SECTIONS: { key: GoalSection; label: string }[] = [
  { key: "jacquard", label: "Jacquard (knitting)" },
  { key: "linking", label: "Linking" },
  { key: "finishing", label: "Finishing" },
]

export function IeGoalsPage() {
  const [year, setYear] = useState(new Date().getFullYear())
  const [section, setSection] = useState<GoalSection>("jacquard")
  const [floorId, setFloorId] = useState<number | null | undefined>(undefined)
  const data = useGetGoalsQuery(year)
  const floors = useMemo(() => data.data?.floors.filter((f) => f.is_active) ?? [], [data.data])
  // Knitting goals are per floor; the default is the first floor.
  const shownFloor = floorId === undefined ? (section === "jacquard" ? (floors[0]?.floor_id ?? null) : null) : floorId

  return (
    <div className="space-y-5">
      <PageHeader title="IE Efficiency Goals" />
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <span className={label}>Year</span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Year before" onClick={() => setYear(year - 1)}>
              <ChevronLeft />
            </Button>
            <span className="w-16 text-center font-semibold tabular-nums">{year}</span>
            <Button variant="outline" size="icon" aria-label="Year after" onClick={() => setYear(year + 1)}>
              <ChevronRight />
            </Button>
          </div>
        </div>
        <div>
          <span className={label}>Section</span>
          <div className="flex gap-1">
            {SECTIONS.map((s) => (
              <Button key={s.key} variant={section === s.key ? "default" : "outline"} onClick={() => setSection(s.key)}>
                {s.label}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <span className={label}>Floor</span>
          <div className="flex gap-1">
            {floors.map((f) => (
              <Button key={f.floor_id} variant={shownFloor === f.floor_id ? "default" : "outline"} onClick={() => setFloorId(f.floor_id)}>
                {f.floor_name}
              </Button>
            ))}
            <Button variant={shownFloor === null ? "default" : "outline"} onClick={() => setFloorId(null)}>
              All floors
            </Button>
          </div>
        </div>
      </div>
      {data.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.error || !data.data ? (
        <p className="text-sm text-destructive">{errorText(data.error, "The goals could not be read.")}</p>
      ) : (
        <GoalForm key={`${year}:${section}:${shownFloor}:${data.fulfilledTimeStamp}`} data={data.data} section={section} floorId={shownFloor} />
      )}
    </div>
  )
}

function GoalForm({ data, section, floorId }: { data: Goals; section: GoalSection; floorId: number | null }) {
  const { canWrite } = useAuth()
  const writable = canWrite("production")
  const [save, saving] = useSaveGoalMutation()
  const saved = data.goals.find((g) => g.section === section && g.floor_id === floorId)
  const floor = data.floors.find((f) => f.floor_id === floorId) ?? null
  const computed = useMemo(() => monthlyEfficiency(undefined, section, floorId, data.efficiency), [section, floorId, data.efficiency])

  const [goalPct, setGoalPct] = useState(saved?.goal_pct === null || saved?.goal_pct === undefined ? "" : String(saved.goal_pct))
  const [monthly, setMonthly] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(saved?.monthly ?? {}).map(([k, v]) => [k, String(v)])))
  const [causes, setCauses] = useState<Record<string, string>>(() => ({ ...(saved?.causes ?? {}) }))
  const [steps, setSteps] = useState<GoalStep[]>(() => (saved?.steps?.length ? saved.steps.map((s) => ({ step: s.step, responsible: s.responsible ?? "", follow_up: s.follow_up ?? "" })) : []))

  const draft: Goal = {
    section,
    floor_id: floorId,
    goal_pct: goalPct === "" ? null : Number(goalPct),
    monthly: Object.fromEntries(Object.entries(monthly).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)])),
    causes: Object.fromEntries(Object.entries(causes).filter(([, v]) => v.trim() !== "")),
    steps: steps.filter((s) => s.step.trim() !== ""),
  }
  const values = monthlyEfficiency(draft, section, floorId, data.efficiency)
  const weak = new Set(weakestMonths(values, draft.goal_pct).map((x) => x.month))
  const sheet = goalSheet({ company: data.company, year: data.year, section, floor, goal: draft, efficiency: data.efficiency, name: `${floor?.floor_name ?? "All floors"} ${section} goal` })

  const submit = async () => {
    try {
      await save({ ...draft, year: data.year }).unwrap()
      toast.success("Goal saved.")
    } catch (error) {
      toast.error(errorText(error, "The goal could not be saved."))
    }
  }

  const box = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-70"
  const th = "px-2 py-2 text-left text-xs font-medium text-muted-foreground"
  const pctBox = (v: string) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1")

  return (
    <div className="space-y-5 pb-20">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-xl border border-border bg-card shadow-sm">
          <header className="flex flex-wrap items-end gap-4 border-b border-border px-4 py-3">
            <div className="w-36">
              <label className={label} htmlFor="goal-pct">
                Goal efficiency %
              </label>
              <input id="goal-pct" className={box} inputMode="decimal" value={goalPct} placeholder="90" disabled={!writable} onChange={(e) => setGoalPct(pctBox(e.target.value))} />
            </div>
            <p className="pb-1 text-xs text-muted-foreground">
              {section === "jacquard"
                ? "Each month's efficiency comes from the knitting days (earned ÷ available minutes). Type a figure only to put in a month from before the system."
                : "Type each month's efficiency %."}{" "}
              The three weakest months below the goal are highlighted — give each its root cause.
            </p>
          </header>
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className={cn(th, "w-28")}>Month</th>
                {section === "jacquard" ? <th className={cn(th, "w-24 text-right")}>From floor</th> : null}
                <th className={cn(th, "w-28")}>{section === "jacquard" ? "Typed %" : "Efficiency %"}</th>
                <th className={th}>Root cause</th>
              </tr>
            </thead>
            <tbody>
              {MONTHS.map((mn, i) => {
                const k = String(i + 1)
                return (
                  <tr key={mn} className={cn("border-t border-border", weak.has(i + 1) && "bg-amber-50 dark:bg-amber-400/10")}>
                    <td className="px-2 py-1 font-medium">{mn}</td>
                    {section === "jacquard" ? <td className="px-2 py-1 text-right tabular-nums text-muted-foreground">{computed[i] === null ? "—" : `${(computed[i]! * 100).toFixed(2)}%`}</td> : null}
                    <td className="px-2 py-1">
                      <input className={cn(box, "text-right")} inputMode="decimal" value={monthly[k] ?? ""} disabled={!writable} onChange={(e) => setMonthly((m) => ({ ...m, [k]: pctBox(e.target.value) }))} aria-label={`${mn} efficiency %`} />
                    </td>
                    <td className="px-2 py-1">
                      <input className={box} value={causes[k] ?? ""} maxLength={255} disabled={!writable} placeholder={weak.has(i + 1) ? "Why was it low?" : ""} onChange={(e) => setCauses((c) => ({ ...c, [k]: e.target.value }))} aria-label={`${mn} root cause`} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>

        <section className="rounded-xl border border-border bg-card shadow-sm">
          <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <h2 className="font-semibold">Steps to achieve the goal</h2>
              <p className="text-xs text-muted-foreground">Who is responsible, and who follows up.</p>
            </div>
            {writable ? (
              <Button variant="outline" size="sm" onClick={() => setSteps((all) => [...all, { step: "", responsible: "", follow_up: "" }])}>
                <Plus /> Step
              </Button>
            ) : null}
          </header>
          <div className="space-y-2 p-4">
            {steps.length === 0 ? <p className="text-sm text-muted-foreground">No step yet — e.g. "Reducing Alter, Idle & Servicing Machine", Production PM, A.GM (Jacquard).</p> : null}
            {steps.map((s, i) => {
              const upd = (k: keyof GoalStep, v: string) => setSteps((all) => all.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
              return (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_9rem_9rem_2.5rem] gap-2">
                  <input className={box} value={s.step} maxLength={255} placeholder="Step" disabled={!writable} onChange={(e) => upd("step", e.target.value)} aria-label="Step" />
                  <input className={box} value={s.responsible ?? ""} maxLength={60} placeholder="Responsible" disabled={!writable} onChange={(e) => upd("responsible", e.target.value)} aria-label="Responsible" />
                  <input className={box} value={s.follow_up ?? ""} maxLength={60} placeholder="Follow-up" disabled={!writable} onChange={(e) => upd("follow_up", e.target.value)} aria-label="Follow-up person" />
                  {writable ? (
                    <Button variant="ghost" size="icon" aria-label="Remove step" onClick={() => setSteps((all) => all.filter((_, j) => j !== i))}>
                      <Trash2 />
                    </Button>
                  ) : null}
                </div>
              )
            })}
          </div>
        </section>
      </div>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">The goal sheet</h2>
          <Button variant="outline" size="sm" onClick={() => void exportBook(`IE Goal ${section} ${floor?.floor_name ?? "All floors"} ${data.year}`, [sheet])}>
            <Download /> Export to Excel
          </Button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border bg-white p-4 shadow-sm">
          <SheetView sheet={sheet} scale={0.7} />
        </div>
      </section>

      {writable ? (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <div className="rounded-xl border border-border bg-card/95 px-4 py-2 shadow-lg backdrop-blur">
            <Button onClick={submit} disabled={saving.isLoading}>
              <Check /> {saving.isLoading ? "Saving…" : "Save goal"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
