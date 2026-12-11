/* eslint-disable react-refresh/only-export-components */
import { Check, CircleDashed, FileBarChart, Plus, RotateCcw, Undo2, X } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import {
  day,
  errorText,
  pcs,
  today,
  useRecordFlowEntryMutation,
  useSetFlowSetupMutation,
  useUndoFlowSetupMutation,
  type Figures,
  type SectionCode,
  type StepDef,
} from "./flow-api"

/**
 * The flowchart's legend, as the wall chart draws it:
 * navy planning / admin, light blue distribution (receiving and hand-over),
 * white production activity, purple QC / inspection, green accepted, orange
 * repair, red rejected / hold, grey reports, teal packing and shipment.
 */
export const legend = {
  planning: "border-[#1d3557] bg-[#1d3557] text-white dark:border-[#3a5a85] dark:bg-[#24426b]",
  distribution: "border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-400/40 dark:bg-sky-400/10 dark:text-sky-50",
  activity: "border-border bg-card text-foreground",
  qc: "border-violet-700 bg-violet-600 text-white dark:border-violet-400/60 dark:bg-violet-500/70",
  accepted: "border-emerald-700 bg-emerald-600 text-white dark:border-emerald-400/50 dark:bg-emerald-500/60",
  repair: "border-orange-600 bg-orange-500 text-white dark:border-orange-400/60 dark:bg-orange-500/70",
  rejected: "border-rose-700 bg-rose-600 text-white dark:border-rose-400/60 dark:bg-rose-500/70",
  report: "border-zinc-300 bg-zinc-100 text-zinc-800 dark:border-zinc-500/50 dark:bg-zinc-400/10 dark:text-zinc-100",
  packing: "border-teal-800 bg-teal-700 text-white dark:border-teal-400/50 dark:bg-teal-500/60",
  terminal: "border-slate-900 bg-slate-900 text-white dark:border-slate-300 dark:bg-slate-200 dark:text-slate-900",
} as const

const GREEN_BOXES = new Set(["plan.yarn_store", "plan.acc_store", "plan.pp_meeting", "ship.release", "pqc.accepted"])

/** The colour the wall chart gives a box. */
export function toneOf(step: StepDef, section: SectionCode): string {
  if (GREEN_BOXES.has(step.code)) return legend.accepted
  switch (step.kind) {
    case "external":
    case "setup":
      return step.code === "knit.yarn_operators" || step.code === "plan.yarn_issue" || step.code === "plan.yarn_inhouse" || step.code === "plan.acc_inhouse"
        ? legend.distribution
        : step.code === "plan.yarn_qc" || step.code === "plan.acc_qc"
          ? legend.qc
          : legend.planning
    case "receive":
    case "handover":
      return legend.distribution
    case "check":
    case "route":
      return legend.qc
    case "report":
      return legend.report
    case "gate":
    case "end":
      return legend.terminal
    case "op":
      if (step.accept) return legend.distribution
      if (step.inspect) return legend.qc
      if (section === "finishing" || section === "shipment") return legend.packing
      if (step.code === "plan.size_set") return legend.activity
      return legend.activity
  }
}

// ------------------------------------------------------------------ the dialog

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cn("w-full rounded-2xl border border-border bg-background shadow-xl", wide ? "max-w-2xl" : "max-w-md")}>
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="text-base font-semibold leading-snug">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-muted" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  )
}

export const field =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
export const label = "mb-1 block text-xs font-medium text-muted-foreground"

export type Target = { poId: number; poNumber: string; step: StepDef; figures: Figures }

/** Pieces at a box: a count at a work box, the three branches at a decision. */
export function RecordDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const { step, figures } = target
  const isCheck = step.kind === "check"
  const [record, recording] = useRecordFlowEntryMutation()
  const [date, setDate] = useState(today())
  const [shift, setShift] = useState("General")
  const [remarks, setRemarks] = useState("")
  const [qty, setQty] = useState(figures.waiting && figures.waiting > 0 ? String(figures.waiting) : "")
  const [pass, setPass] = useState(figures.queue && figures.queue > 0 ? String(figures.queue) : "")
  const [repair, setRepair] = useState("")
  const [reject, setReject] = useState("")
  const [repaired, setRepaired] = useState("")

  const n = (v: string) => (v.trim() === "" ? 0 : Math.max(0, Math.floor(Number(v)) || 0))
  const queue = figures.queue ?? null
  const available = isCheck ? (queue === null ? null : queue + n(repaired)) : (figures.waiting ?? null)
  const taking = isCheck ? n(pass) + n(repair) + n(reject) : n(qty)
  const over = available !== null && taking > available
  const overRepair = n(repaired) > (figures.in_repair ?? 0)

  const save = async () => {
    try {
      await record({
        poId: target.poId,
        step: step.code,
        date,
        shift,
        remarks: remarks.trim() || undefined,
        ...(isCheck ? { pass: n(pass), repair: n(repair), reject: n(reject), repaired: n(repaired) } : { qty: n(qty) }),
      }).unwrap()
      toast.success(`${step.label}: recorded for ${target.poNumber}.`)
      onClose()
    } catch (error) {
      toast.error(errorText(error, "That could not be recorded."))
    }
  }

  return (
    <Modal title={step.label} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {target.poNumber}
          {available !== null ? (
            <>
              {" · "}
              <span className="font-semibold text-foreground tabular-nums">{pcs(isCheck ? queue : available)}</span> {isCheck ? "waiting for inspection" : "waiting at this box"}
            </>
          ) : null}
          {isCheck && (figures.in_repair ?? 0) > 0 ? (
            <>
              {" · "}
              <span className="font-semibold text-foreground tabular-nums">{pcs(figures.in_repair)}</span> out for repair
            </>
          ) : null}
        </p>

        {isCheck ? (
          <div className="space-y-3">
            <p className="text-sm font-medium">{step.decision}</p>
            {step.repair && (figures.in_repair ?? 0) > 0 ? (
              <NumberRow tone={legend.repair} title="Back from repair" hint="Re-inspected now, with the counts below" value={repaired} onChange={setRepaired} invalid={overRepair} />
            ) : null}
            <NumberRow tone={legend.accepted} title="YES — accepted" hint="Moves on to the next box" value={pass} onChange={setPass} invalid={over} />
            {step.repair ? <NumberRow tone={legend.repair} title={`NO — ${step.repair}`} hint="Comes back to this inspection" value={repair} onChange={setRepair} invalid={over} /> : null}
            {step.reject ? <NumberRow tone={legend.rejected} title={step.reject} hint="Leaves the flow — never goes to the next section" value={reject} onChange={setReject} invalid={over} /> : null}
          </div>
        ) : (
          <div>
            <label className={label} htmlFor="flow-qty">
              Pieces
            </label>
            <input id="flow-qty" inputMode="numeric" className={cn(field, over && "border-destructive")} value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, ""))} autoFocus />
            {step.note ? <p className="mt-1 text-xs text-muted-foreground">{step.note}</p> : null}
          </div>
        )}

        {over ? <p className="text-sm text-destructive">Only {pcs(available)} pieces can be taken here — a box cannot take more than the box before it let through.</p> : null}
        {overRepair ? <p className="text-sm text-destructive">Only {pcs(figures.in_repair)} pieces are out for repair.</p> : null}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="flow-date">
              Date
            </label>
            <input id="flow-date" type="date" max={today()} className={field} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={label} htmlFor="flow-shift">
              Shift
            </label>
            <select id="flow-shift" className={field} value={shift} onChange={(e) => setShift(e.target.value)}>
              <option value="General">General</option>
              <option value="A">Shift A</option>
              <option value="B">Shift B</option>
            </select>
          </div>
        </div>
        <div>
          <label className={label} htmlFor="flow-remarks">
            Remarks
          </label>
          <input id="flow-remarks" className={field} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={recording.isLoading || taking + n(repaired) === 0 || over || overRepair}>
            Record
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function NumberRow({ tone, title, hint, value, onChange, invalid }: { tone: string; title: string; hint: string; value: string; onChange: (v: string) => void; invalid?: boolean }) {
  return (
    <label className="flex items-center gap-3">
      <span className={cn("w-1.5 self-stretch rounded-full border", tone)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <input inputMode="numeric" className={cn(field, "w-28 text-right tabular-nums", invalid && "border-destructive")} value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))} placeholder="0" />
    </label>
  )
}

/** A once-per-order box ticked off. */
export function SetupDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const [set, setting] = useSetFlowSetupMutation()
  const [date, setDate] = useState(today())
  const [note, setNote] = useState("")

  const save = async () => {
    try {
      await set({ poId: target.poId, step: target.step.code, date, note: note.trim() || undefined }).unwrap()
      toast.success(`${target.step.label}: done for ${target.poNumber}.`)
      onClose()
    } catch (error) {
      toast.error(errorText(error, "That could not be ticked off."))
    }
  }

  return (
    <Modal title={target.step.label} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{target.poNumber} · done once for the order</p>
        <div>
          <label className={label} htmlFor="setup-date">
            Done on
          </label>
          <input id="setup-date" type="date" max={today()} className={field} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className={label} htmlFor="setup-note">
            Note
          </label>
          <input id="setup-note" className={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder={target.step.code === "plan.pp_meeting" ? "Who attended, what was agreed" : "Optional"} />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={setting.isLoading}>
            <Check /> Mark done
          </Button>
        </div>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ one box

/**
 * A box of the chart with its figures and what can be done at it.
 */
export function FlowBox({
  step,
  figures,
  section,
  poId,
  poNumber,
  canWrite,
  external,
  onOpen,
  compact,
}: {
  step: StepDef
  figures: Figures
  section: SectionCode
  poId: number
  poNumber: string
  canWrite: boolean
  external?: { state: "done" | "pending"; text: string } | null
  onOpen: (target: Target, mode: "record" | "setup") => void
  compact?: boolean
}) {
  const [undo] = useUndoFlowSetupMutation()
  const tone = toneOf(step, section)
  const target = { poId, poNumber, step, figures }

  if (!figures.on) {
    return (
      <div className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
        <span className="line-through decoration-muted-foreground/50">{step.label}</span>
        <span className="ml-1">· not on this order&rsquo;s route</span>
      </div>
    )
  }

  if (step.kind === "gate" || step.kind === "end") {
    return (
      <div className={cn("rounded-full border px-4 py-2 text-center text-xs font-semibold", tone)}>
        {step.label}
        {step.kind === "end" ? (
          <div className="mt-0.5 flex items-center justify-center gap-2 font-normal">
            <span className="tabular-nums">{pcs(figures.done)} dispatched</span>
            {canWrite && (figures.waiting ?? 0) > 0 ? (
              <button type="button" onClick={() => onOpen(target, "record")} className="rounded-full bg-white/20 px-2 py-0.5 hover:bg-white/30">
                + Record
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  if (step.kind === "report") {
    return (
      <Link to="/production/daily-report" className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium hover:opacity-90", tone)}>
        <FileBarChart className="size-3.5" /> {step.label}
      </Link>
    )
  }

  if (step.kind === "route") {
    return (
      <div className={cn("rounded-lg border px-3 py-2 text-xs", tone)}>
        <div className="font-semibold">◆ {step.label}</div>
        <div className="mt-1">{figures.decision ? `YES → ${step.yes}` : `NO → ${step.no}`}</div>
      </div>
    )
  }

  if (step.kind === "external") {
    return (
      <div className={cn("rounded-lg border px-3 py-2 text-xs", tone)}>
        <div className="font-semibold leading-snug">{step.label}</div>
        {step.decision ? <div className="mt-0.5 opacity-80">◆ {step.decision}</div> : null}
        <div className="mt-1 flex items-center gap-1.5 opacity-90">
          {external?.state === "done" ? <Check className="size-3.5" /> : <CircleDashed className="size-3.5" />}
          <span>{external?.text ?? "—"}</span>
        </div>
      </div>
    )
  }

  if (step.kind === "setup") {
    const done = figures.setup
    return (
      <div className={cn("rounded-lg border px-3 py-2 text-xs", tone)}>
        <div className="font-semibold leading-snug">{step.label}</div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          {done ? (
            <span className="min-w-0" title={done.note ?? undefined}>
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Check className="size-3.5" /> Done {day(done.date)}
              </span>
              {done.by ? <span className="block truncate pl-5 opacity-75">{done.by}</span> : null}
            </span>
          ) : (
            <span className="flex items-center gap-1.5 opacity-80">
              <CircleDashed className="size-3.5" /> Not done
            </span>
          )}
          {canWrite ? (
            done ? (
              <button
                type="button"
                className="rounded p-0.5 opacity-70 hover:bg-white/20 hover:opacity-100"
                title="Untick"
                onClick={async () => {
                  try {
                    await undo({ poId, step: step.code }).unwrap()
                  } catch (error) {
                    toast.error(errorText(error, "That could not be unticked."))
                  }
                }}
              >
                <Undo2 className="size-3.5" />
              </button>
            ) : (
              <button type="button" onClick={() => onOpen(target, "setup")} className="rounded-md bg-white/20 px-2 py-0.5 font-medium hover:bg-white/30">
                Mark done
              </button>
            )
          ) : null}
        </div>
      </div>
    )
  }

  if (step.kind === "check") {
    const queue = figures.queue
    return (
      <div className="space-y-1">
        <div className={cn("rounded-lg border px-3 py-2 text-xs", tone)}>
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold leading-snug">{step.label}</div>
            {canWrite && ((queue ?? 1) > 0 || (figures.in_repair ?? 0) > 0) ? (
              <button type="button" onClick={() => onOpen(target, "record")} className="shrink-0 rounded-md bg-white/20 px-2 py-0.5 font-medium hover:bg-white/30">
                Inspect
              </button>
            ) : null}
          </div>
          <div className="mt-1 opacity-90">
            ◆ {step.decision}
            {queue !== null && queue !== undefined ? <span className="ml-1 tabular-nums">· {pcs(queue)} waiting</span> : null}
          </div>
        </div>
        <div className={cn("grid gap-1 text-[11px]", compact ? "grid-cols-1" : "grid-cols-1")}>
          <Branch tone={legend.accepted} label="YES" value={figures.pass} />
          {step.repair ? (
            <Branch tone={legend.repair} label={`NO: ${step.repair}`} value={figures.repair} extra={(figures.in_repair ?? 0) > 0 ? `${pcs(figures.in_repair)} out` : undefined} icon={<RotateCcw className="size-3" />} />
          ) : null}
          {step.reject ? <Branch tone={legend.rejected} label={step.reject} value={figures.reject} /> : null}
        </div>
      </div>
    )
  }

  // A work box.
  const waiting = figures.waiting
  return (
    <div className={cn("rounded-lg border px-3 py-2 text-xs", tone)}>
      <div className="flex items-start justify-between gap-2">
        <div className="font-semibold leading-snug">{step.label}</div>
        {canWrite && (waiting === null || waiting === undefined || waiting > 0) ? (
          <button
            type="button"
            onClick={() => onOpen(target, "record")}
            className={cn("shrink-0 rounded-md px-1.5 py-0.5 font-medium", tone === legend.activity ? "bg-muted hover:bg-muted/70" : "bg-black/10 hover:bg-black/20 dark:bg-white/15 dark:hover:bg-white/25")}
            aria-label={`Record ${step.label}`}
          >
            <Plus className="size-3.5" />
          </button>
        ) : null}
      </div>
      {step.note && !compact ? <div className="mt-0.5 opacity-75">{step.note}</div> : null}
      <div className="mt-1 flex flex-wrap gap-x-3 tabular-nums">
        <span>
          <span className="font-semibold">{pcs(figures.done)}</span> done
        </span>
        {waiting !== null && waiting !== undefined ? (
          <span className={cn(waiting > 0 ? "font-semibold" : "opacity-70")}>{pcs(waiting)} waiting</span>
        ) : null}
      </div>
    </div>
  )
}

function Branch({ tone, label, value, extra, icon }: { tone: string; label: string; value?: number; extra?: string; icon?: ReactNode }) {
  return (
    <div className={cn("flex items-center justify-between gap-2 rounded-md border px-2 py-1", tone)}>
      <span className="flex min-w-0 items-center gap-1 truncate" title={label}>
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 tabular-nums font-semibold">
        {pcs(value ?? 0)}
        {extra ? <span className="ml-1 font-normal opacity-85">({extra})</span> : null}
      </span>
    </div>
  )
}

/** The dialogs a board or the order page opens, in one place. */
export function useFlowDialogs() {
  const [open, setOpen] = useState<{ target: Target; mode: "record" | "setup" } | null>(null)

  const dialogs = open ? (
    open.mode === "record" ? (
      <RecordDialog key={open.target.step.code} target={open.target} onClose={() => setOpen(null)} />
    ) : (
      <SetupDialog key={open.target.step.code} target={open.target} onClose={() => setOpen(null)} />
    )
  ) : null

  return { onOpen: (target: Target, mode: "record" | "setup") => setOpen({ target, mode }), dialogs }
}

/** The chart's legend, under every flow screen. */
export function Legend() {
  const items: [string, string][] = [
    [legend.planning, "Planning / admin"],
    [legend.distribution, "Distribution (receive / hand over)"],
    [legend.activity, "Production activity"],
    [legend.qc, "QC / inspection"],
    [legend.accepted, "Accepted / PASS"],
    [legend.repair, "Repair / rework"],
    [legend.rejected, "Rejected / hold"],
    [legend.report, "Reports"],
    [legend.packing, "Packing / shipment"],
  ]
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
      {items.map(([tone, text]) => (
        <span key={text} className="flex items-center gap-1.5">
          <span className={cn("size-3 rounded-sm border", tone)} aria-hidden />
          {text}
        </span>
      ))}
      <span className="font-medium text-foreground">Rejected goods never move to the next section.</span>
    </div>
  )
}
