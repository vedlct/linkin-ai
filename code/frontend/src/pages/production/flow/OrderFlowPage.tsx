import { ArrowDown, ArrowLeft, Check, ChevronDown, CircleDashed, ClipboardPen, Lock, RotateCcw, Trash2 } from "lucide-react"
import { Fragment, useState, type ReactNode } from "react"
import { Link, useParams } from "react-router"
import { toast } from "sonner"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import {
  day,
  errorText,
  pcs,
  stageText,
  useDeleteFlowEntryMutation,
  useGetOrderFlowQuery,
  useUpdateFlowRouteMutation,
  type OrderFlow,
  type RouteFlags,
  type SectionCode,
  type SectionSummary,
} from "./flow-api"
import { FlowBox, Legend, useFlowDialogs } from "./flow-bits"
import { HowItWorks, Progress, SectionStats, WorkForm, helpFor, type WorkStep } from "./flow-work"

type FlowSection = OrderFlow["sections"][number]

/**
 * One order: where its pieces are, section by section, and what each
 * section has done — with the full wall chart one click away.
 */
export function OrderFlowPage() {
  const { poId } = useParams()
  const id = Number(poId)
  const flow = useGetOrderFlowQuery(id, { skip: !id })
  const { canWrite } = useAuth()
  const writable = canWrite("production")
  const { onOpen, dialogs } = useFlowDialogs()
  const [picked, setPicked] = useState<SectionCode | null>(null)
  const [entering, setEntering] = useState<SectionCode | null>(null)
  const [chart, setChart] = useState(false)

  if (flow.isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading the order…</p>
  if (!flow.data) return <p className="p-6 text-sm text-destructive">{errorText(flow.error, "This order could not be opened.")}</p>

  const data = flow.data
  const { order, sections } = data
  const bulkApproved = !!sections.find((s) => s.code === "planning")?.steps.find((s) => s.code === "plan.pp_meeting")?.figures.setup
  const summaries = Object.fromEntries(sections.map((s) => [s.code, s.summary])) as Record<SectionCode, SectionSummary>
  const stage = stageText({ order_qty: order.order_qty, bulk_approved: bulkApproved, sections: summaries })
  const shipped = summaries.shipment?.output ?? 0

  // Open on the section with work in it, else planning before approval, else knitting.
  const busy = [...sections].reverse().find((s) => s.code !== "planning" && s.summary.on && (s.summary.wip > 0 || (s.summary.waiting ?? 0) > 0))
  const current = picked ?? busy?.code ?? (bulkApproved ? "knitting" : "planning")
  const section = sections.find((s) => s.code === current)!
  const enteringSection = entering ? sections.find((s) => s.code === entering) : undefined

  return (
    <div className="space-y-6">
      <Link to="/production/flow" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> All orders
      </Link>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <PageHeader title={order.po_number} />
          <p className="mt-1 text-sm text-muted-foreground">
            {[order.buyer, order.style, order.style_name, order.gauge].filter(Boolean).join(" · ")} · <b className="text-foreground tabular-nums">{pcs(order.order_qty)} pcs</b>
            {order.delivery_date ? <> · delivery <b className="text-foreground">{day(order.delivery_date)}</b></> : null}
          </p>
        </div>
        <div className="w-full max-w-xs rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
          <p className="text-xs text-muted-foreground">Now</p>
          <p className="text-sm font-semibold">{stage.text}</p>
          <p className="mt-2 text-xs text-muted-foreground tabular-nums">
            Shipped {pcs(shipped)} of {pcs(order.order_qty)}
          </p>
          <Progress done={shipped} of={order.order_qty} />
        </div>
      </div>

      <HowItWorks
        id="order"
        title="How to read this order"
        points={[
          <>The cards show every section from planning to shipment, in order. The big number is what that section has <b>finished</b>.</>,
          <>Click a card to see that section&rsquo;s steps — what was done, what is waiting, what is in repair or rejected.</>,
          <>Press <b>Enter work</b> to type that section&rsquo;s numbers for a day.</>,
        ]}
      />

      <section>
        <h2 className="mb-2 text-sm font-semibold">Where the pieces are</h2>
        <div className="overflow-x-auto pb-2">
          <div className="flex gap-2">
            {sections.map((s) => (
              <SectionCard key={s.code} section={s} orderQty={order.order_qty} bulkApproved={bulkApproved} active={s.code === current} onClick={() => setPicked(s.code)} />
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="space-y-3">
            <div>
              <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Phase {section.phase}</p>
              <h2 className="text-xl font-semibold">{section.name}</h2>
            </div>
            {section.summary.on && section.code !== "planning" ? <SectionStats code={section.code} summary={section.summary} orderQty={order.order_qty} /> : null}
          </div>
          {writable && section.summary.on ? (
            <Button size="lg" onClick={() => setEntering(section.code)}>
              <ClipboardPen /> Enter work
            </Button>
          ) : null}
        </div>
        {!section.summary.on ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">
            This order does not go through {section.short.toLowerCase()}. If the style needs it, turn it on under <b>Extra steps for this style</b> below.
          </p>
        ) : (
          <StepList section={section} bulkApproved={bulkApproved} />
        )}
      </section>

      <RouteCard flow={data} writable={writable} />

      <section className="rounded-2xl border border-border bg-card shadow-sm">
        <button type="button" onClick={() => setChart((c) => !c)} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left">
          <span>
            <span className="block text-sm font-semibold">Full flowchart</span>
            <span className="block text-xs text-muted-foreground">Every box of the wall chart (IE-PF-SWT-001) for this order, phase by phase.</span>
          </span>
          <ChevronDown className={cn("size-5 text-muted-foreground transition-transform", chart && "rotate-180")} />
        </button>
        {chart ? (
          <div className="space-y-4 border-t border-border p-4">
            <div className="overflow-x-auto rounded-xl border border-border">
              <div className="flex min-w-max">
                {sections.map((s) => (
                  <section key={s.code} className={cn("w-64 shrink-0 border-r border-border last:border-r-0", !s.summary.on && "opacity-55")}>
                    <header className="border-b border-border bg-muted/60 px-3 py-2.5">
                      <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">Phase {s.phase}</p>
                      <h3 className="text-sm font-semibold leading-tight">{s.name}</h3>
                    </header>
                    <div className="p-3">
                      {!s.summary.on ? (
                        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">Not on this order&rsquo;s route.</p>
                      ) : (
                        <Lane flow={data} sectionIndex={sections.indexOf(s)} writable={writable} onOpen={onOpen} />
                      )}
                    </div>
                  </section>
                ))}
              </div>
            </div>
            <Legend />
          </div>
        ) : null}
      </section>

      <Entries flow={data} writable={writable} />

      {enteringSection ? (
        <WorkForm order={order} section={enteringSection.code} bulkApproved={bulkApproved} steps={enteringSection.steps as WorkStep[]} onClose={() => setEntering(null)} />
      ) : null}
      {dialogs}
    </div>
  )
}

function SectionCard({ section: s, orderQty, bulkApproved, active, onClick }: { section: FlowSection; orderQty: number; bulkApproved: boolean; active: boolean; onClick: () => void }) {
  const sum = s.summary
  const planning = s.code === "planning"
  const state = !sum.on ? "off" : planning ? (bulkApproved ? "done" : "work") : orderQty > 0 && sum.output >= orderQty ? "done" : sum.started > 0 || (sum.waiting ?? 0) > 0 ? "work" : "none"
  const stateText = { off: "Not needed", done: "Finished", work: planning ? "Waiting PP approval" : "Going on", none: "Not started" }[state]
  const stateTone = {
    off: "text-muted-foreground",
    done: "text-emerald-700 dark:text-emerald-300",
    work: planning ? "text-amber-700 dark:text-amber-300" : "text-sky-700 dark:text-sky-300",
    none: "text-muted-foreground",
  }[state]

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex min-w-[8.5rem] flex-1 flex-col justify-start rounded-xl border bg-card px-3 py-3 text-left shadow-sm transition-colors",
        active ? "border-foreground ring-2 ring-foreground/15" : "border-border hover:border-foreground/40",
        state === "off" && "border-dashed bg-transparent shadow-none"
      )}
    >
      <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">Phase {s.phase}</p>
      <p className="truncate text-sm font-semibold" title={s.short}>
        {s.short}
      </p>
      {planning ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-medium">{bulkApproved ? <Check className="size-4 text-emerald-600" /> : <Lock className="size-4 text-amber-600" />}{bulkApproved ? "Bulk approved" : "Before PP"}</p>
      ) : sum.on ? (
        <>
          <p className="mt-1 text-2xl font-semibold leading-tight tabular-nums">{pcs(sum.output)}</p>
          <p className="text-xs text-muted-foreground">{s.code === "shipment" ? "shipped" : "finished"}</p>
          <Progress done={sum.output} of={orderQty} className="mt-1.5" />
          <div className="mt-1 space-y-0.5 text-[11px] tabular-nums">
            {(sum.waiting ?? 0) > 0 ? <p className="text-sky-700 dark:text-sky-300">{pcs(sum.waiting)} waiting</p> : null}
            {sum.wip > 0 ? <p className="text-amber-700 dark:text-amber-300">{pcs(sum.wip)} in work</p> : null}
            {sum.rejected > 0 ? <p className="text-rose-700 dark:text-rose-300">{pcs(sum.rejected)} rejected</p> : null}
          </div>
        </>
      ) : null}
      <p className={cn("mt-2 text-xs font-medium", stateTone)}>{stateText}</p>
    </button>
  )
}

/** A section's steps as a numbered list, with plain figures beside each. */
function StepList({ section, bulkApproved }: { section: FlowSection; bulkApproved: boolean }) {
  const steps = section.steps.filter((s) => s.figures.on && s.kind !== "report" && s.kind !== "route")
  return (
    <ol className="divide-y divide-border">
      {steps.map((step, i) => {
        const no = i + 1
        const { done, right } = describe(step, bulkApproved)
        return (
          <li key={step.code} className={cn("flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center", step.branch === "accessories" && "sm:pl-10")}>
            <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold", done ? "bg-emerald-600 text-white" : step.kind === "check" ? "bg-violet-100 text-violet-900 dark:bg-violet-400/20 dark:text-violet-100" : "bg-muted text-muted-foreground")}>
              {done ? <Check className="size-4" /> : step.kind === "check" ? <RotateCcw className="size-3.5" /> : step.kind === "setup" || step.kind === "external" ? <CircleDashed className="size-3.5" /> : no}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium leading-snug">
                {step.branch === "accessories" ? <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase">Accessories</span> : null}
                {step.label}
              </p>
              <p className="text-xs text-muted-foreground">{step.kind === "external" ? "Comes from another department — shown here to follow." : step.kind === "check" && step.decision ? step.decision : helpFor(step)}</p>
            </div>
            <div className="sm:max-w-[50%] sm:text-right">{right}</div>
          </li>
        )
      })}
    </ol>
  )
}

function describe(step: WorkStep, bulkApproved: boolean): { done: boolean; right: ReactNode } {
  const f = step.figures
  if (step.kind === "external") {
    return { done: step.external?.state === "done", right: <span className="text-sm text-muted-foreground">{step.external?.text ?? "—"}</span> }
  }
  if (step.kind === "setup") {
    return {
      done: !!f.setup,
      right: f.setup ? (
        <span className="text-sm">
          Done {day(f.setup.date)}
          {f.setup.by ? <span className="text-muted-foreground"> · {f.setup.by}</span> : null}
        </span>
      ) : (
        <span className="text-sm text-amber-700 dark:text-amber-300">Not done yet</span>
      ),
    }
  }
  if (step.kind === "gate") {
    return {
      done: bulkApproved,
      right: <span className={cn("text-sm font-medium", bulkApproved ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>{bulkApproved ? "Bulk approved" : "Locked until PP meeting"}</span>,
    }
  }
  if (step.kind === "check") {
    return {
      done: (f.pass ?? 0) > 0 && (f.queue ?? 0) === 0 && (f.in_repair ?? 0) === 0,
      right: (
        <span className="flex flex-wrap justify-end gap-1.5 text-xs tabular-nums">
          <Chip tone="green">OK {pcs(f.pass)}</Chip>
          {step.repair ? (
            <Chip tone="orange">
              Repair {pcs(f.repair)}
              {(f.in_repair ?? 0) > 0 ? ` (${pcs(f.in_repair)} still out)` : ""}
            </Chip>
          ) : null}
          {step.reject ? <Chip tone="red">Reject {pcs(f.reject)}</Chip> : null}
          {(f.queue ?? 0) > 0 ? <Chip tone="blue">{pcs(f.queue)} waiting check</Chip> : null}
        </span>
      ),
    }
  }
  return {
    done: (f.done ?? 0) > 0 && (f.waiting ?? 0) === 0,
    right: (
      <span className="flex flex-wrap justify-end gap-1.5 text-xs tabular-nums">
        <Chip tone="neutral">{pcs(f.done)} done</Chip>
        {(f.waiting ?? 0) > 0 ? <Chip tone="blue">{pcs(f.waiting)} waiting</Chip> : null}
      </span>
    ),
  }
}

const chipTone = {
  neutral: "bg-muted text-foreground",
  blue: "bg-sky-100 text-sky-900 dark:bg-sky-400/15 dark:text-sky-100",
  green: "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-100",
  orange: "bg-orange-100 text-orange-900 dark:bg-orange-400/15 dark:text-orange-100",
  red: "bg-rose-100 text-rose-900 dark:bg-rose-400/15 dark:text-rose-100",
} as const

function Chip({ tone, children }: { tone: keyof typeof chipTone; children: ReactNode }) {
  return <span className={cn("rounded-full px-2 py-0.5 font-medium whitespace-nowrap", chipTone[tone])}>{children}</span>
}

function Lane({ flow, sectionIndex, writable, onOpen }: { flow: OrderFlow; sectionIndex: number; writable: boolean; onOpen: ReturnType<typeof useFlowDialogs>["onOpen"] }) {
  const section = flow.sections[sectionIndex]
  const main = section.steps.filter((s) => s.branch !== "accessories")
  const side = section.steps.filter((s) => s.branch === "accessories")

  const box = (step: (typeof section.steps)[number]) => (
    <FlowBox
      step={step}
      figures={step.figures}
      section={section.code}
      poId={flow.order.po_id}
      poNumber={flow.order.po_number}
      canWrite={writable}
      external={step.external}
      onOpen={onOpen}
    />
  )

  return (
    <>
      {main.map((step, i) => (
        <Fragment key={step.code}>
          {i > 0 ? <Arrow /> : null}
          {box(step)}
          {/* The accessories line runs beside the yarn line on the chart. */}
          {step.code === "plan.yarn_store" && side.length ? (
            <div className="mt-3 space-y-0 rounded-xl border border-dashed border-border p-2">
              <p className="px-1 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">Accessories (in parallel)</p>
              {side.map((s, j) => (
                <Fragment key={s.code}>
                  {j > 0 ? <Arrow /> : null}
                  {box(s)}
                </Fragment>
              ))}
            </div>
          ) : null}
        </Fragment>
      ))}
    </>
  )
}

function Arrow() {
  return (
    <div className="flex justify-center py-0.5 text-muted-foreground/70" aria-hidden>
      <ArrowDown className="size-3.5" />
    </div>
  )
}

/** The style-dependent and "if applicable" boxes this order goes through. */
function RouteCard({ flow, writable }: { flow: OrderFlow; writable: boolean }) {
  const [update, updating] = useUpdateFlowRouteMutation()
  const flags = Object.keys(flow.route_flags) as (keyof RouteFlags)[]

  const toggle = async (flag: keyof RouteFlags) => {
    try {
      await update({ poId: flow.order.po_id, flags: { [flag]: !flow.route[flag] } }).unwrap()
    } catch (error) {
      toast.error(errorText(error, "The route could not be changed."))
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h2 className="text-sm font-semibold">Extra steps for this style</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">Some steps are only needed for some styles. Tick the ones this order needs, before the pieces reach them.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {flags.map((flag) => (
          <label key={flag} className={cn("flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm", flow.route[flag] ? "border-violet-400 bg-violet-50 dark:border-violet-400/50 dark:bg-violet-400/10" : "border-border", !writable && "cursor-default")}>
            <input type="checkbox" className="size-4 accent-violet-600" checked={flow.route[flag]} disabled={!writable || updating.isLoading} onChange={() => toggle(flag)} />
            {flow.route_flags[flag]}
          </label>
        ))}
      </div>
    </div>
  )
}

const outcomeText = { done: "Done", pass: "OK", repair: "Sent for repair", reject: "Rejected", repaired: "Back from repair" } as const
const outcomeTone = {
  done: "text-foreground",
  pass: "text-emerald-700 dark:text-emerald-300",
  repair: "text-orange-700 dark:text-orange-300",
  reject: "text-rose-700 dark:text-rose-300",
  repaired: "text-orange-700 dark:text-orange-300",
} as const

/** Everything recorded on the order, newest first, and the way to take a slip back. */
function Entries({ flow, writable }: { flow: OrderFlow; writable: boolean }) {
  const [remove] = useDeleteFlowEntryMutation()
  const [confirm, setConfirm] = useState<number | null>(null)
  const phase = Object.fromEntries(flow.sections.map((s) => [s.code, s.phase]))

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">History — everything entered on this order</h2>
        <p className="text-xs text-muted-foreground">Entered a wrong number? Remove it here and enter it again. If the next step has already used those pieces, remove that later entry first.</p>
      </div>
      {flow.entries.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">Nothing recorded on this order yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {["Date", "Shift", "Phase", "Step", "Result", "Pieces", "Remarks", "By", ""].map((h) => (
                  <th key={h} className={cn("px-3 py-2 text-left text-xs font-semibold whitespace-nowrap text-muted-foreground", h === "Pieces" && "text-right")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {flow.entries.map((e) => (
                <tr key={e.id} className="border-t border-border">
                  <td className="px-3 py-2 whitespace-nowrap">{day(e.date)}</td>
                  <td className="px-3 py-2">{e.shift}</td>
                  <td className="px-3 py-2 tabular-nums">{phase[e.section]}</td>
                  <td className="px-3 py-2">{e.step_label}</td>
                  <td className={cn("px-3 py-2 whitespace-nowrap", outcomeTone[e.outcome])}>{outcomeText[e.outcome]}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{pcs(e.qty)}</td>
                  <td className="px-3 py-2 text-muted-foreground">{e.remarks || "—"}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{e.recorded_by || "—"}</td>
                  <td className="px-3 py-2 text-right">
                    {writable ? (
                      confirm === e.id ? (
                        <span className="flex items-center justify-end gap-2 whitespace-nowrap">
                          <button
                            type="button"
                            className="text-xs font-semibold text-destructive"
                            onClick={async () => {
                              try {
                                await remove(e.id).unwrap()
                                toast.success("Entry removed.")
                              } catch (error) {
                                toast.error(errorText(error, "That entry could not be removed."))
                              }
                              setConfirm(null)
                            }}
                          >
                            Remove
                          </button>
                          <button type="button" className="text-xs text-muted-foreground" onClick={() => setConfirm(null)}>
                            Keep
                          </button>
                        </span>
                      ) : (
                        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive" aria-label="Remove entry" onClick={() => setConfirm(e.id)}>
                          <Trash2 className="size-4" />
                        </button>
                      )
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
