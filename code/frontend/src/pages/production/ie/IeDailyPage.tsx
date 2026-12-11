import { Check, ChevronLeft, ChevronRight, Plus, Trash2, Users } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { errorText, today } from "../flow/flow-api"
import { field, label } from "../flow/flow-bits"
import {
  byGauge,
  gg,
  MACHINE_FIELDS,
  MACHINE_LABELS,
  num,
  pct,
  ratio,
  useGetIeDayQuery,
  useGetIeSetupQuery,
  useSaveIeDayMutation,
  type Floor,
  type FloorDay,
  type MachineField,
  type Shift,
} from "./ie-api"

/**
 * One knitting floor's day, as the IE executive collects it: each block's
 * target, achieve, available and earned minutes for shift A and B, how the
 * machines stood, the idle machines by gauge, and what each inspector checked.
 * Every IE report is added up from these days.
 */

function shiftDay(date: string, by: number) {
  const d = new Date(`${date}T00:00:00`)
  d.setDate(d.getDate() + by)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export function IeDailyPage() {
  const [date, setDate] = useState(today())
  const setup = useGetIeSetupQuery()
  const floors = useMemo(() => setup.data?.floors.filter((f) => f.is_active) ?? [], [setup.data])
  const [picked, setPicked] = useState<number | null>(null)
  const floorId = picked ?? floors[0]?.floor_id ?? null
  const floor = floors.find((f) => f.floor_id === floorId) ?? null
  const day = useGetIeDayQuery({ date, floorId: floorId ?? 0 }, { skip: !floorId })

  return (
    <div className="space-y-5">
      <PageHeader title="IE Daily Entry (Knitting)" />

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className={label} htmlFor="ie-date">
            Date
          </label>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Day before" onClick={() => setDate(shiftDay(date, -1))}>
              <ChevronLeft />
            </Button>
            <input id="ie-date" type="date" max={today()} className={cn(field, "w-44")} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            <Button variant="outline" size="icon" aria-label="Day after" disabled={date >= today()} onClick={() => setDate(shiftDay(date, 1))}>
              <ChevronRight />
            </Button>
          </div>
        </div>
        {floors.length > 0 ? (
          <div>
            <span className={label}>Floor</span>
            <div className="flex gap-1">
              {floors.map((f) => (
                <Button key={f.floor_id} variant={f.floor_id === floorId ? "default" : "outline"} onClick={() => setPicked(f.floor_id)}>
                  {f.floor_name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        <p className="max-w-xl pb-1 text-xs text-muted-foreground">
          Fill in the floor's day and Save. The month's sheets in{" "}
          <Link to="/production/ie" className="underline">
            IE Reports
          </Link>{" "}
          add these up — nothing is typed twice.
        </p>
      </div>

      {setup.isLoading || day.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !floors.length ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-sm">
          No knitting floor is set up yet.{" "}
          <Link to="/production/ie/setup" className="font-medium underline">
            Add the floors and their blocks
          </Link>{" "}
          first.
        </div>
      ) : day.error ? (
        <p className="text-sm text-destructive">{errorText(day.error, "The day could not be read.")}</p>
      ) : day.data && floor ? (
        <DayForm key={`${date}:${floorId}:${day.fulfilledTimeStamp}`} day={day.data} floor={floor} />
      ) : null}
    </div>
  )
}

type Line = { supervisor: string; target: string; achieve: string; avl_min: string; earn_min: string }
type Insp = { auditor_no: string; auditor_name: string; target: string; achieve: string }

const s = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : String(v))
const n = (v: string) => num(v) ?? 0
const digits = (v: string) => v.replace(/[^\d]/g, "")
const decimal = (v: string) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1")

function DayForm({ day, floor }: { day: FloorDay; floor: Floor }) {
  const { canWrite } = useAuth()
  const writable = canWrite("production")
  const [save, saving] = useSaveIeDayMutation()

  const [lines, setLines] = useState<Record<string, Line>>(() => {
    const out: Record<string, Line> = {}
    for (const b of day.blocks) {
      for (const sh of ["A", "B"] as Shift[]) {
        const x = b.shifts[sh]
        out[`${b.block_id}:${sh}`] = { supervisor: s(x.supervisor), target: s(x.target), achieve: s(x.achieve), avl_min: s(x.avl_min), earn_min: s(x.earn_min) }
      }
    }
    return out
  })
  const gauges = useMemo(() => {
    const set = new Set(day.blocks.map((b) => gg(b.gauge)))
    for (const k of Object.keys(day.machines?.idle_by_gauge ?? {})) set.add(gg(k))
    return [...set].sort(byGauge)
  }, [day])
  const [machines, setMachines] = useState<Record<MachineField, string>>(() => Object.fromEntries(MACHINE_FIELDS.map((f) => [f, s(day.machines?.[f])])) as Record<MachineField, string>)
  const [idle, setIdle] = useState<Record<string, string>>(() => Object.fromEntries(gauges.map((g) => [g, s(Object.entries(day.machines?.idle_by_gauge ?? {}).find(([k]) => gg(k) === g)?.[1])])))
  const [insp, setInsp] = useState<Insp[]>(() => day.inspection.map((i) => ({ auditor_no: i.auditor_no, auditor_name: i.auditor_name, target: s(i.target), achieve: s(i.achieve) })))

  const setLine = (key: string, k: keyof Line, v: string) => setLines((all) => ({ ...all, [key]: { ...all[key], [k]: v } }))

  const shiftTotal = (sh?: Shift) => {
    const rows = Object.entries(lines).filter(([k]) => !sh || k.endsWith(`:${sh}`)).map(([, v]) => v)
    return { t: rows.reduce((t, r) => t + n(r.target), 0), a: rows.reduce((t, r) => t + n(r.achieve), 0), avl: rows.reduce((t, r) => t + n(r.avl_min), 0), earn: rows.reduce((t, r) => t + n(r.earn_min), 0) }
  }
  const mcTotal = MACHINE_FIELDS.reduce((t, f) => t + n(machines[f]), 0)
  const idleTotal = gauges.reduce((t, g) => t + n(idle[g] ?? ""), 0)
  const npt = idleTotal * 23 * 60

  const submit = async () => {
    const seen = new Set<string>()
    for (const i of insp) {
      const no = i.auditor_no.trim()
      if (!no || !i.auditor_name.trim()) return void toast.error("Every inspector needs a name and an ID no.")
      if (seen.has(no)) return void toast.error(`ID no. ${no} is entered twice.`)
      seen.add(no)
    }
    try {
      await save({
        date: day.date,
        floor_id: floor.floor_id,
        blocks: Object.entries(lines).map(([k, v]) => {
          const [blockId, shift] = k.split(":")
          return { block_id: Number(blockId), shift: shift as Shift, supervisor: v.supervisor.trim() || null, target: num(v.target), achieve: num(v.achieve), avl_min: num(v.avl_min), earn_min: num(v.earn_min) }
        }),
        machines: { ...Object.fromEntries(MACHINE_FIELDS.map((f) => [f, num(machines[f])])), idle_by_gauge: Object.fromEntries(gauges.filter((g) => n(idle[g] ?? "") > 0).map((g) => [g, n(idle[g])])) },
        inspection: insp.map((i) => ({ auditor_no: i.auditor_no.trim(), auditor_name: i.auditor_name.trim(), target: num(i.target), achieve: num(i.achieve) })),
      }).unwrap()
      toast.success(`${floor.floor_name}'s day is saved.`)
    } catch (error) {
      toast.error(errorText(error, "The day could not be saved."))
    }
  }

  const box = "h-9 w-full rounded-md border border-input bg-background px-2 text-right text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-70"
  const th = "px-2 py-2 text-left text-xs font-medium text-muted-foreground"

  return (
    <div className="space-y-5 pb-20">
      {/* ---- Blocks */}
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <header className="border-b border-border px-4 py-3">
          <h2 className="font-semibold">1 · Block production</h2>
          <p className="text-xs text-muted-foreground">
            For each block and shift: the target, the pieces made, the minutes available (machines × minutes worked) and the minutes earned (pieces × SMV). Achieve % and efficiency work themselves out.
          </p>
        </header>
        {day.blocks.length === 0 ? (
          <p className="p-4 text-sm">
            This floor has no blocks yet.{" "}
            <Link to="/production/ie/setup" className="underline">
              Add them
            </Link>
            .
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className={th}>Block</th>
                  <th className={th}>Shift</th>
                  <th className={cn(th, "w-40")}>Supervisor</th>
                  <th className={cn(th, "w-28 text-right")}>Target</th>
                  <th className={cn(th, "w-28 text-right")}>Achieve</th>
                  <th className={cn(th, "w-20 text-right")}>Achieve %</th>
                  <th className={cn(th, "w-28 text-right")}>Avl. Mnt</th>
                  <th className={cn(th, "w-28 text-right")}>Earn Mnt.</th>
                  <th className={cn(th, "w-20 text-right")}>Efficiency</th>
                </tr>
              </thead>
              <tbody>
                {day.blocks.map((b) =>
                  (["A", "B"] as Shift[]).map((sh) => {
                    const key = `${b.block_id}:${sh}`
                    const v = lines[key]
                    return (
                      <tr key={key} className={cn("border-t border-border", sh === "A" && "border-t-2")}>
                        {sh === "A" ? (
                          <td rowSpan={2} className="px-2 py-1 align-middle font-medium">
                            {b.block_name}
                            <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">{gg(b.gauge)}</span>
                          </td>
                        ) : null}
                        <td className="px-2 py-1 text-muted-foreground">{sh}</td>
                        <td className="px-2 py-1">
                          <input className={cn(box, "text-left")} value={v.supervisor} disabled={!writable} maxLength={60} onChange={(e) => setLine(key, "supervisor", e.target.value)} aria-label={`${b.block_name} shift ${sh} supervisor`} />
                        </td>
                        <td className="px-2 py-1">
                          <input className={box} inputMode="decimal" value={v.target} disabled={!writable} onChange={(e) => setLine(key, "target", decimal(e.target.value))} aria-label={`${b.block_name} shift ${sh} target`} />
                        </td>
                        <td className="px-2 py-1">
                          <input className={box} inputMode="numeric" value={v.achieve} disabled={!writable} onChange={(e) => setLine(key, "achieve", digits(e.target.value))} aria-label={`${b.block_name} shift ${sh} achieve`} />
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums text-muted-foreground">{v.target || v.achieve ? pct(ratio(n(v.achieve), n(v.target))) : "—"}</td>
                        <td className="px-2 py-1">
                          <input className={box} inputMode="numeric" value={v.avl_min} disabled={!writable} onChange={(e) => setLine(key, "avl_min", digits(e.target.value))} aria-label={`${b.block_name} shift ${sh} available minutes`} />
                        </td>
                        <td className="px-2 py-1">
                          <input className={box} inputMode="numeric" value={v.earn_min} disabled={!writable} onChange={(e) => setLine(key, "earn_min", digits(e.target.value))} aria-label={`${b.block_name} shift ${sh} earned minutes`} />
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums text-muted-foreground">{v.avl_min || v.earn_min ? pct(ratio(n(v.earn_min), n(v.avl_min))) : "—"}</td>
                      </tr>
                    )
                  }),
                )}
              </tbody>
              <tfoot className="border-t-2 border-border bg-muted/40 font-medium">
                {([["Shift A", "A"], ["Shift B", "B"], ["Floor total", undefined]] as const).map(([name, sh]) => {
                  const t = shiftTotal(sh)
                  return (
                    <tr key={name}>
                      <td colSpan={3} className="px-2 py-1.5">
                        {name}
                      </td>
                      <td className="px-2 text-right tabular-nums">{Math.round(t.t).toLocaleString()}</td>
                      <td className="px-2 text-right tabular-nums">{t.a.toLocaleString()}</td>
                      <td className="px-2 text-right tabular-nums">{pct(ratio(t.a, t.t))}</td>
                      <td className="px-2 text-right tabular-nums">{t.avl.toLocaleString()}</td>
                      <td className="px-2 text-right tabular-nums">{t.earn.toLocaleString()}</td>
                      <td className="px-2 text-right tabular-nums">{pct(ratio(t.earn, t.avl))}</td>
                    </tr>
                  )
                })}
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* ---- Machines */}
      <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <h2 className="font-semibold">2 · Machine status</h2>
        <p className="mb-3 text-xs text-muted-foreground">How many machines did what today. The total should be every machine on the floor.</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 lg:grid-cols-10">
          {MACHINE_FIELDS.map((f) => (
            <div key={f}>
              <label className={label} htmlFor={`mc-${f}`}>
                {MACHINE_LABELS[f]}
              </label>
              <input id={`mc-${f}`} className={box} inputMode="numeric" value={machines[f]} disabled={!writable} onChange={(e) => setMachines((m) => ({ ...m, [f]: digits(e.target.value) }))} />
            </div>
          ))}
        </div>
        <p className="mt-3 text-sm">
          Total <b className="tabular-nums">{mcTotal}</b> machines · Body <b className="tabular-nums">{pct(ratio(n(machines.body), mcTotal))}</b> · Unutilized (OFF){" "}
          <b className="tabular-nums">{pct(ratio(n(machines.off_mc), mcTotal))}</b>
        </p>
      </section>

      {/* ---- Idle */}
      <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <h2 className="font-semibold">3 · Idle machines by gauge</h2>
        <p className="mb-3 text-xs text-muted-foreground">Machines that stood idle today for no work or a technical problem.</p>
        <div className="flex flex-wrap items-end gap-3">
          {gauges.map((g) => (
            <div key={g} className="w-24">
              <label className={label} htmlFor={`idle-${g}`}>
                {g}
              </label>
              <input id={`idle-${g}`} className={box} inputMode="numeric" value={idle[g] ?? ""} disabled={!writable} onChange={(e) => setIdle((m) => ({ ...m, [g]: digits(e.target.value) }))} />
            </div>
          ))}
          <p className="pb-2 text-sm">
            {idleTotal} idle · NPT <b className="tabular-nums">{npt.toLocaleString()}</b> min
            {floor.avg_smv ? (
              <>
                {" "}
                · lost about <b className="tabular-nums">{Math.round(npt / floor.avg_smv).toLocaleString()}</b> pcs (at {floor.avg_smv} SMV)
              </>
            ) : (
              <span className="text-muted-foreground"> · set the floor's average SMV in Setup to see the pieces lost</span>
            )}
          </p>
        </div>
      </section>

      {/* ---- Inspection */}
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h2 className="font-semibold">4 · Inspection</h2>
            <p className="text-xs text-muted-foreground">Each inspector's target and the pieces checked.</p>
          </div>
          {writable ? (
            <div className="flex gap-2">
              {insp.length === 0 && day.last_inspectors.length > 0 ? (
                <Button variant="outline" size="sm" onClick={() => setInsp(day.last_inspectors.map((i) => ({ ...i, target: "", achieve: "" })))}>
                  <Users /> Last day's {day.last_inspectors.length} inspectors
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={() => setInsp((all) => [...all, { auditor_no: "", auditor_name: "", target: "", achieve: "" }])}>
                <Plus /> Inspector
              </Button>
            </div>
          ) : null}
        </header>
        {insp.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No inspector entered for this day.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className={th}>Name</th>
                  <th className={cn(th, "w-32")}>ID no.</th>
                  <th className={cn(th, "w-28 text-right")}>Target</th>
                  <th className={cn(th, "w-28 text-right")}>Achieve</th>
                  <th className={cn(th, "w-24 text-right")}>Difference</th>
                  <th className={cn(th, "w-24 text-right")}>Efficiency</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {insp.map((i, idx) => {
                  const upd = (k: keyof Insp, v: string) => setInsp((all) => all.map((x, j) => (j === idx ? { ...x, [k]: v } : x)))
                  return (
                    <tr key={idx} className="border-t border-border">
                      <td className="px-2 py-1">
                        <input className={cn(box, "text-left")} value={i.auditor_name} disabled={!writable} maxLength={60} onChange={(e) => upd("auditor_name", e.target.value)} aria-label="Inspector name" />
                      </td>
                      <td className="px-2 py-1">
                        <input className={cn(box, "text-left")} value={i.auditor_no} disabled={!writable} maxLength={20} onChange={(e) => upd("auditor_no", e.target.value)} aria-label="Inspector ID no." />
                      </td>
                      <td className="px-2 py-1">
                        <input className={box} inputMode="numeric" value={i.target} disabled={!writable} onChange={(e) => upd("target", digits(e.target.value))} aria-label="Inspection target" />
                      </td>
                      <td className="px-2 py-1">
                        <input className={box} inputMode="numeric" value={i.achieve} disabled={!writable} onChange={(e) => upd("achieve", digits(e.target.value))} aria-label="Inspected pieces" />
                      </td>
                      <td className="px-2 text-right tabular-nums text-muted-foreground">{n(i.achieve) - n(i.target)}</td>
                      <td className="px-2 text-right tabular-nums text-muted-foreground">{pct(ratio(n(i.achieve), n(i.target)))}</td>
                      <td className="px-1">
                        {writable ? (
                          <Button variant="ghost" size="icon" aria-label="Remove inspector" onClick={() => setInsp((all) => all.filter((_, j) => j !== idx))}>
                            <Trash2 />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {writable ? (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card/95 px-4 py-2 shadow-lg backdrop-blur">
            <span className="text-sm text-muted-foreground">
              {floor.floor_name} · {day.date}
            </span>
            <Button onClick={submit} disabled={saving.isLoading}>
              <Check /> {saving.isLoading ? "Saving…" : "Save the day"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
