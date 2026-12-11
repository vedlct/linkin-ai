/* eslint-disable react-refresh/only-export-components */
import { AlertTriangle, Check, CheckCircle2, CircleDashed, Lock, RotateCcw, Undo2, X } from "lucide-react"
import { useState, type ReactNode } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import {
  day,
  errorText,
  pcs,
  sectionMeta,
  today,
  useRecordFlowDayMutation,
  useSetFlowSetupMutation,
  useUndoFlowSetupMutation,
  type DayLine,
  type Figures,
  type OrderMeta,
  type SectionCode,
  type SectionSummary,
  type StepDef,
} from "./flow-api"
import { Modal, field, label } from "./flow-bits"

/**
 * The floor's screens, said plainly.
 *
 * A section person thinks in "what came to me, what I made, what passed, what
 * I sent on". The chart's words stay as each line's title so the wall chart
 * and the screen still match; the line under it says what to type.
 */

export type WorkStep = StepDef & { figures: Figures; external?: { state: "done" | "pending"; text: string } | null }

/** What to type at a line, in a person's words. */
export function helpFor(step: StepDef): string {
  switch (step.kind) {
    case "receive":
      return "Pieces you received from the section before."
    case "handover":
      return "Pieces you sent on to the next section."
    case "end":
      return "Pieces loaded and dispatched."
    case "check":
      return "Check the pieces. OK ones go forward, repair ones come back here, rejects leave the line."
    case "setup":
      return "Done once for the order. Tick it when it is done."
    case "op":
      if (step.accept) return "Good pieces counted after the check."
      if (step.inspect) return "Pieces checked at this step."
      return "Pieces finished at this work today."
    default:
      return ""
  }
}

const isQty = (k: StepDef["kind"]) => k === "receive" || k === "op" || k === "handover" || k === "end"

const n = (v: string | undefined) => (!v || v.trim() === "" ? 0 : Math.max(0, Math.floor(Number(v)) || 0))
const digits = (v: string) => v.replace(/[^\d]/g, "")

// ------------------------------------------------------------------ the numbers

type Tone = "neutral" | "blue" | "amber" | "orange" | "red" | "green"

const toneClass: Record<Tone, string> = {
  neutral: "bg-muted text-foreground",
  blue: "bg-sky-100 text-sky-900 dark:bg-sky-400/15 dark:text-sky-100",
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-100",
  orange: "bg-orange-100 text-orange-900 dark:bg-orange-400/15 dark:text-orange-100",
  red: "bg-rose-100 text-rose-900 dark:bg-rose-400/15 dark:text-rose-100",
  green: "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-100",
}

/** One labelled figure — big number, plain word under it. */
export function Stat({ value, text, tone = "neutral", hint }: { value: number | null | undefined; text: string; tone?: Tone; hint?: string }) {
  return (
    <div className={cn("min-w-24 rounded-xl px-3 py-2", toneClass[tone])} title={hint}>
      <div className="text-lg font-semibold leading-tight tabular-nums">{pcs(value ?? 0)}</div>
      <div className="text-xs leading-tight opacity-80">{text}</div>
    </div>
  )
}

/** A section's figures for one order, only the ones that mean something now. */
export function SectionStats({ code, summary, orderQty }: { code: SectionCode; summary: SectionSummary; orderQty: number }) {
  const prev = code === "knitting" ? "" : "from the section before"
  return (
    <div className="flex flex-wrap gap-2">
      {code === "knitting" ? (
        <Stat value={Math.max(orderQty - summary.started, 0)} text="Left to knit" tone="blue" hint="Order quantity minus pieces already started." />
      ) : (
        <Stat value={Math.max(summary.waiting ?? 0, 0)} text="Waiting for you" tone={(summary.waiting ?? 0) > 0 ? "blue" : "neutral"} hint={`Pieces sent ${prev} that you have not received yet.`} />
      )}
      <Stat value={summary.wip} text="In work" tone={summary.wip > 0 ? "amber" : "neutral"} hint="Received here but not finished or sent on yet." />
      {summary.in_repair > 0 ? <Stat value={summary.in_repair} text="In repair" tone="orange" hint="Failed the check, being repaired, will be checked again." /> : null}
      {summary.rejected > 0 ? <Stat value={summary.rejected} text="Rejected" tone="red" hint="Not repairable. These never go forward." /> : null}
      <Stat value={summary.output} text={code === "shipment" ? "Shipped" : "Sent on"} tone={summary.output > 0 ? "green" : "neutral"} hint="Pieces this section has finished and let through." />
    </div>
  )
}

/** Pieces let through against the order quantity. */
export function Progress({ done, of, className }: { done: number; of: number; className?: string }) {
  const pct = of > 0 ? Math.min(100, Math.round((done / of) * 100)) : 0
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full", pct >= 100 ? "bg-emerald-500" : "bg-sky-500")} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-10 text-right text-xs font-medium tabular-nums text-muted-foreground">{pct}%</span>
    </div>
  )
}

// ------------------------------------------------------------------ the form

type Values = Record<string, { qty?: string; pass?: string; repair?: string; reject?: string; repaired?: string }>

type Row =
  | { step: WorkStep; kind: "setup" }
  | { step: WorkStep; kind: "gate" }
  | { step: WorkStep; kind: "check"; no: number; available: number | null; over: boolean; overRepair: boolean; blocked: string | null }
  | { step: WorkStep; kind: "qty"; no: number; available: number | null; over: boolean; blocked: string | null }

/** Walk the lines in order, carrying what each is about to let through. */
function planRows(shown: WorkStep[], values: Values, locked: boolean): Row[] {
  const rows: Row[] = []
  let carry = 0
  let blockedBy: string | null = locked ? "bulk approval" : null
  let no = 0
  for (const step of shown) {
    const f = step.figures
    const v = values[step.code] ?? {}
    if (step.kind === "setup") {
      if (!f.setup && !blockedBy) blockedBy = step.label
      rows.push({ step, kind: "setup" })
      continue
    }
    if (step.kind === "gate") {
      rows.push({ step, kind: "gate" })
      continue
    }
    no += 1
    if (step.kind === "check") {
      const available = f.queue === null || f.queue === undefined ? null : f.queue + carry + n(v.repaired)
      const over = available !== null && n(v.pass) + n(v.repair) + n(v.reject) > available
      rows.push({ step, kind: "check", no, available, over, overRepair: n(v.repaired) > (f.in_repair ?? 0), blocked: blockedBy })
      carry = n(v.pass)
      continue
    }
    const available = f.waiting === null || f.waiting === undefined ? null : f.waiting + carry
    rows.push({ step, kind: "qty", no, available, over: available !== null && n(v.qty) > available, blocked: blockedBy })
    carry = n(v.qty)
  }
  return rows
}

function linesOf(rows: Row[], values: Values): DayLine[] {
  const lines: DayLine[] = []
  for (const r of rows) {
    const v = values[r.step.code] ?? {}
    if (r.kind === "qty" && n(v.qty) > 0) lines.push({ step: r.step.code, qty: n(v.qty) })
    if (r.kind === "check" && n(v.pass) + n(v.repair) + n(v.reject) + n(v.repaired) > 0) {
      lines.push({ step: r.step.code, pass: n(v.pass), repair: n(v.repair), reject: n(v.reject), repaired: n(v.repaired) })
    }
  }
  return lines
}

/**
 * A day's work for one order in one section — one form, one Save.
 *
 * Every line shows how many pieces it can take, worked out live from what is
 * waiting plus what the line above it is about to send down, so the person
 * sees the limit before the server has to refuse it.
 */
export function WorkForm({
  order,
  section,
  steps,
  bulkApproved,
  onClose,
}: {
  order: OrderMeta
  section: SectionCode
  steps: WorkStep[]
  bulkApproved: boolean
  onClose: () => void
}) {
  const meta = sectionMeta(section)
  const [save, saving] = useRecordFlowDayMutation()
  const [setSetup, settingSetup] = useSetFlowSetupMutation()
  const [undoSetup] = useUndoFlowSetupMutation()
  const [date, setDate] = useState(today())
  const [shift, setShift] = useState("General")
  const [remarks, setRemarks] = useState("")
  const [values, setValues] = useState<Values>({})
  const [problem, setProblem] = useState<string | null>(null)

  const set = (code: string, key: keyof Values[string], v: string) => setValues((all) => ({ ...all, [code]: { ...all[code], [key]: digits(v) } }))

  const locked = section === "knitting" && !bulkApproved
  const shown = steps.filter((s) => s.figures.on && (isQty(s.kind) || s.kind === "check" || s.kind === "setup" || s.kind === "gate"))

  const rows = planRows(shown, values, locked)
  const lines = linesOf(rows, values)
  const wrong = rows.some((r) => (r.kind === "qty" || r.kind === "check") && (r.over || (r.kind === "check" && r.overRepair)))

  const submit = async () => {
    setProblem(null)
    try {
      await save({ poId: order.po_id, date, shift, remarks: remarks.trim() || undefined, lines }).unwrap()
      toast.success(`Saved — ${meta.short}, ${order.po_number}.`)
      onClose()
    } catch (error) {
      setProblem(errorText(error, "That could not be saved."))
    }
  }

  const tick = async (step: StepDef) => {
    try {
      await setSetup({ poId: order.po_id, step: step.code, date }).unwrap()
      toast.success(`${step.label} — marked done.`)
    } catch (error) {
      toast.error(errorText(error, "That could not be marked done."))
    }
  }
  const untick = async (step: StepDef) => {
    try {
      await undoSetup({ poId: order.po_id, step: step.code }).unwrap()
    } catch (error) {
      toast.error(errorText(error, "That could not be undone."))
    }
  }

  return (
    <Modal title={`Enter work · ${meta.short}`} onClose={onClose} wide>
      <div className="space-y-5">
        <div className="rounded-xl bg-muted/60 px-4 py-3">
          <p className="text-base font-semibold">{order.po_number}</p>
          <p className="text-sm text-muted-foreground">{[order.buyer, order.style, order.gauge, `Order ${pcs(order.order_qty)} pcs`].filter(Boolean).join(" · ")}</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="work-date">
              Date of the work
            </label>
            <input id="work-date" type="date" max={today()} className={field} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={label} htmlFor="work-shift">
              Shift
            </label>
            <select id="work-shift" className={field} value={shift} onChange={(e) => setShift(e.target.value)}>
              <option value="General">General</option>
              <option value="A">Shift A</option>
              <option value="B">Shift B</option>
            </select>
          </div>
        </div>

        {locked ? (
          <Notice tone="amber" icon={<Lock className="size-4" />}>
            Bulk knitting is locked for this order. The size set must pass and the <b>PP meeting</b> must give bulk approval first — that is done in <b>01 · Planning &amp; Size Set</b>.
          </Notice>
        ) : null}

        <p className="text-sm text-muted-foreground">
          Type only what happened on this date. Leave a box empty if nothing happened there. Each box shows the most it can take.
        </p>

        <ol className="space-y-3">
          {rows.map((r) => {
            const step = r.step
            const f = step.figures
            const v = values[step.code] ?? {}

            if (r.kind === "setup") {
              const done = f.setup
              return (
                <li key={step.code} className={cn("flex items-center gap-3 rounded-xl border px-4 py-3", done ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-400/20 dark:bg-emerald-400/5" : "border-amber-300 bg-amber-50/70 dark:border-amber-400/30 dark:bg-amber-400/5")}>
                  {done ? <CheckCircle2 className="size-5 shrink-0 text-emerald-600" /> : <CircleDashed className="size-5 shrink-0 text-amber-600" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium leading-snug">{step.label}</p>
                    <p className="text-xs text-muted-foreground">{done ? `Done ${day(done.date)}${done.by ? ` by ${done.by}` : ""}` : "Not done yet — the boxes below wait for this."}</p>
                  </div>
                  {done ? (
                    <button type="button" onClick={() => untick(step)} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                      <Undo2 className="size-3.5" /> Undo
                    </button>
                  ) : (
                    <Button size="sm" onClick={() => tick(step)} disabled={settingSetup.isLoading || locked}>
                      <Check /> Mark done
                    </Button>
                  )}
                </li>
              )
            }

            if (r.kind === "gate") {
              return (
                <li key={step.code} className={cn("flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium", bulkApproved ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground")}>
                  {bulkApproved ? <CheckCircle2 className="size-5" /> : <Lock className="size-5" />}
                  {bulkApproved ? "Bulk approved — knitting can start." : "Bulk knitting starts after the PP meeting is marked done."}
                </li>
              )
            }

            const blockedText = locked ? "Locked until bulk approval." : r.blocked ? `First tick “${r.blocked}” above.` : null

            if (r.kind === "check") {
              return (
                <li key={step.code} className="rounded-xl border border-violet-200 bg-violet-50/50 px-4 py-3 dark:border-violet-400/25 dark:bg-violet-400/5">
                  <LineHead no={r.no} title={step.label} help={step.decision ? `${step.decision} ${helpFor(step)}` : helpFor(step)} right={blockedText ? null : <Avail value={r.available} />} />
                  {blockedText ? (
                    <p className="mt-2 text-sm text-muted-foreground">{blockedText}</p>
                  ) : (
                    <>
                      <div className={cn("mt-3 grid gap-3", step.reject ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                        <NumberBox tone="green" title="OK — goes forward" value={v.pass} onChange={(x) => set(step.code, "pass", x)} invalid={r.over} onAll={r.available ? () => set(step.code, "pass", String(Math.max(r.available! - n(v.repair) - n(v.reject), 0))) : undefined} />
                        {step.repair ? <NumberBox tone="orange" title="Needs repair" sub={step.repair} value={v.repair} onChange={(x) => set(step.code, "repair", x)} invalid={r.over} /> : null}
                        {step.reject ? <NumberBox tone="red" title="Reject" sub={step.reject} value={v.reject} onChange={(x) => set(step.code, "reject", x)} invalid={r.over} /> : null}
                      </div>
                      {step.repair && (f.in_repair ?? 0) > 0 ? (
                        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-orange-100/70 px-3 py-2 text-sm dark:bg-orange-400/10">
                          <RotateCcw className="size-4 text-orange-700 dark:text-orange-300" />
                          <span className="flex-1">
                            <b className="tabular-nums">{pcs(f.in_repair)}</b> pieces are out for repair. How many came back today to be checked again?
                          </span>
                          <input inputMode="numeric" aria-label="Came back from repair" className={cn(field, "h-9 w-24 text-right tabular-nums", r.overRepair && "border-destructive")} placeholder="0" value={v.repaired ?? ""} onChange={(e) => set(step.code, "repaired", e.target.value)} />
                        </div>
                      ) : null}
                      {r.over ? <p className="mt-2 text-sm text-destructive">OK + repair + reject cannot be more than {pcs(r.available)} — that is all that is waiting for this check.</p> : null}
                      {r.overRepair ? <p className="mt-2 text-sm text-destructive">Only {pcs(f.in_repair)} pieces are out for repair.</p> : null}
                    </>
                  )}
                </li>
              )
            }

            return (
              <li key={step.code} className="rounded-xl border border-border bg-card px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <LineHead no={r.no} title={step.label} help={step.note ? `${helpFor(step)} ${step.note}` : helpFor(step)} />
                  </div>
                  {blockedText ? (
                    <p className="text-sm text-muted-foreground">{blockedText}</p>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Avail value={r.available} />
                      <input
                        inputMode="numeric"
                        aria-label={step.label}
                        className={cn(field, "h-11 w-28 text-right text-base font-semibold tabular-nums", r.over && "border-destructive ring-2 ring-destructive/20")}
                        placeholder="0"
                        value={v.qty ?? ""}
                        onChange={(e) => set(step.code, "qty", e.target.value)}
                        disabled={r.available === 0}
                      />
                      {r.available ? (
                        <button type="button" onClick={() => set(step.code, "qty", String(r.available))} className="rounded-md border border-border px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                          All
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
                {r.over ? <p className="mt-2 text-sm text-destructive">Only {pcs(r.available)} pieces can come here — the box above has not let more through.</p> : null}
              </li>
            )
          })}
        </ol>

        <div>
          <label className={label} htmlFor="work-remarks">
            Remarks (optional)
          </label>
          <input id="work-remarks" className={field} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. machine 12 stopped 2 hours" />
        </div>

        {problem ? (
          <Notice tone="red" icon={<AlertTriangle className="size-4" />}>
            {problem}
          </Notice>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="text-sm text-muted-foreground">{lines.length === 0 ? "Nothing typed yet." : `${lines.length} ${lines.length === 1 ? "box" : "boxes"} will be saved for ${day(date)}.`}</p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={saving.isLoading || lines.length === 0 || wrong || locked}>
              <Check /> Save
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function LineHead({ no, title, help, right }: { no: number; title: string; help: string; right?: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background tabular-nums">{no}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug">{title}</p>
        {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
      </div>
      {right}
    </div>
  )
}

function Avail({ value }: { value: number | null }) {
  if (value === null) return <span className="text-xs text-muted-foreground">No limit</span>
  return (
    <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap tabular-nums", value > 0 ? "bg-sky-100 text-sky-900 dark:bg-sky-400/15 dark:text-sky-100" : "bg-muted text-muted-foreground")}>
      {value > 0 ? `Up to ${pcs(value)}` : "Nothing waiting"}
    </span>
  )
}

const numberTone = {
  green: "border-emerald-300 bg-emerald-50 dark:border-emerald-400/30 dark:bg-emerald-400/5",
  orange: "border-orange-300 bg-orange-50 dark:border-orange-400/30 dark:bg-orange-400/5",
  red: "border-rose-300 bg-rose-50 dark:border-rose-400/30 dark:bg-rose-400/5",
} as const

function NumberBox({ tone, title, sub, value, onChange, invalid, onAll }: { tone: keyof typeof numberTone; title: string; sub?: string; value?: string; onChange: (v: string) => void; invalid?: boolean; onAll?: () => void }) {
  return (
    <label className={cn("block rounded-lg border p-2.5", numberTone[tone])}>
      <span className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{title}</span>
        {onAll ? (
          <button type="button" onClick={(e) => (e.preventDefault(), onAll())} className="rounded px-1.5 text-xs text-muted-foreground hover:bg-background hover:text-foreground">
            Rest
          </button>
        ) : null}
      </span>
      {sub ? <span className="block truncate text-xs text-muted-foreground" title={sub}>{sub}</span> : null}
      <input inputMode="numeric" className={cn(field, "mt-2 h-10 text-right text-base font-semibold tabular-nums", invalid && "border-destructive")} placeholder="0" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

export function Notice({ tone, icon, children }: { tone: "amber" | "red" | "blue"; icon?: ReactNode; children: ReactNode }) {
  const cls = {
    amber: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-50",
    red: "border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-50",
    blue: "border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-50",
  }[tone]
  return (
    <div className={cn("flex gap-2.5 rounded-xl border px-4 py-3 text-sm", cls)}>
      {icon ? <span className="mt-0.5 shrink-0">{icon}</span> : null}
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** A short "how this works" card a person can put away once they know it. */
export function HowItWorks({ id, title, points }: { id: string; title: string; points: ReactNode[] }) {
  const key = `flow-help-${id}`
  const [hidden, setHidden] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(key) === "1")
  if (hidden) {
    return (
      <button type="button" onClick={() => (window.localStorage.removeItem(key), setHidden(false))} className="text-sm font-medium text-sky-700 hover:underline dark:text-sky-300">
        How does this page work?
      </button>
    )
  }
  return (
    <div className="relative rounded-2xl border border-sky-200 bg-sky-50/70 px-5 py-4 dark:border-sky-400/20 dark:bg-sky-400/5">
      <button type="button" onClick={() => (window.localStorage.setItem(key, "1"), setHidden(true))} className="absolute top-3 right-3 rounded-md p-1 text-muted-foreground hover:bg-background" aria-label="Hide help">
        <X className="size-4" />
      </button>
      <p className="text-sm font-semibold">{title}</p>
      <ol className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
        {points.map((p, i) => (
          <li key={i} className="flex gap-2.5">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sky-600 text-xs font-semibold text-white">{i + 1}</span>
            <span className="text-muted-foreground">{p}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
