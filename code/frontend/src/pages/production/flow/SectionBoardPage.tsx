import { ClipboardPen, ExternalLink } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { SECTIONS, day, errorText, pcs, useGetFlowBoardQuery, type Board, type SectionCode } from "./flow-api"
import { HowItWorks, Progress, SectionStats, Stat, WorkForm } from "./flow-work"
import { OrderFinder } from "./ProductionFlowPage"

type BoardOrder = Board["orders"][number]

/**
 * One section's work: every order that has pieces here, what is waiting, and
 * one button to enter the day's numbers.
 */
export function SectionBoardPage({ section }: { section: SectionCode }) {
  const board = useGetFlowBoardQuery(section)
  const { canWrite } = useAuth()
  const writable = canWrite("production")
  const [show, setShow] = useState<"active" | "all">("active")
  const [openId, setOpenId] = useState<number | null>(null)
  const meta = SECTIONS.find((s) => s.code === section)!
  const index = SECTIONS.findIndex((s) => s.code === section)
  const before = index > 0 ? SECTIONS[index - 1] : null
  const after = index < SECTIONS.length - 1 ? SECTIONS[index + 1] : null

  const orders = board.data?.orders ?? []
  const active = orders.filter((o) => o.active)
  const shown = show === "active" ? active : orders
  const open = openId ? orders.find((o) => o.po_id === openId) : undefined

  const total = orders.reduce(
    (acc, o) => ({
      waiting: acc.waiting + Math.max(o.summary.waiting ?? 0, 0),
      wip: acc.wip + o.summary.wip,
      repair: acc.repair + o.summary.in_repair,
      rejected: acc.rejected + o.summary.rejected,
      out: acc.out + o.summary.output,
    }),
    { waiting: 0, wip: 0, repair: 0, rejected: 0, out: 0 }
  )

  return (
    <div className="space-y-6">
      <PageHeader title={meta.short} actions={<OrderFinder />} />

      <nav className="-mt-2 flex flex-wrap gap-1.5 text-xs" aria-label="Sections">
        {SECTIONS.map((s) => (
          <Link key={s.code} to={s.route} className={cn("rounded-full border px-3 py-1.5 whitespace-nowrap", s.code === section ? "border-foreground bg-foreground font-semibold text-background" : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground")}>
            {s.short}
          </Link>
        ))}
      </nav>

      {section === "planning" ? (
        <HowItWorks
          id="planning"
          title="How planning works"
          points={[
            <>Find the order with the search box and press <b>Enter work</b>. Tick <b>Production Planning Preparation</b> to bring it into production.</>,
            <>Make the size set, then record its check. Pieces that need repair come back to the same check.</>,
            <>When the size set is OK, tick <b>PP Meeting</b>. Only then can knitting start bulk.</>,
          ]}
        />
      ) : (
        <HowItWorks
          id="section"
          title={`How to enter ${meta.short} work`}
          points={[
            <>Find your order below. <b>Waiting for you</b> is what {before && before.code !== "planning" ? <b>{before.short}</b> : "the section before"} has sent and you have not received yet.</>,
            <>Press <b>Enter work</b> and type today&rsquo;s numbers in each box. A box cannot take more than the box above it let through.</>,
            <>At a check, OK pieces go forward, repair pieces come back to the same check, and rejects stop there.{after ? <> What you send on goes to <b>{after.short}</b>.</> : null}</>,
          ]}
        />
      )}

      {section !== "planning" ? (
        <div className="flex flex-wrap gap-2">
          {section === "knitting" ? null : <Stat value={total.waiting} text="Waiting to be received" tone={total.waiting > 0 ? "blue" : "neutral"} />}
          <Stat value={total.wip} text="In work here" tone={total.wip > 0 ? "amber" : "neutral"} />
          <Stat value={total.repair} text="In repair" tone={total.repair > 0 ? "orange" : "neutral"} />
          <Stat value={total.rejected} text="Rejected" tone={total.rejected > 0 ? "red" : "neutral"} />
          <Stat value={total.out} text={section === "shipment" ? "Shipped" : "Sent on"} tone={total.out > 0 ? "green" : "neutral"} />
        </div>
      ) : null}

      <div role="tablist" className="flex w-fit gap-1 rounded-full bg-muted p-1 text-sm">
        {(
          [
            ["active", "Has work now", active.length],
            ["all", "All orders", orders.length],
          ] as const
        ).map(([key, text, count]) => (
          <button key={key} type="button" role="tab" aria-selected={show === key} onClick={() => setShow(key)} className={cn("rounded-full px-4 py-1.5", show === key ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {text}
            <span className="ml-1.5 tabular-nums opacity-70">{count}</span>
          </button>
        ))}
      </div>

      {board.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : board.error ? (
        <p className="text-sm text-destructive">{errorText(board.error, "This page could not be loaded.")}</p>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          <p className="font-medium text-foreground">{section === "knitting" ? "No order has bulk approval yet." : section === "planning" ? "No order is in planning yet." : "Nothing has reached this section yet."}</p>
          <p className="mt-1">
            {section === "knitting"
              ? "An order comes here once its PP meeting is marked done in Planning & Size Set."
              : section === "planning"
                ? "Find an order with the search box at the top to start."
                : `Pieces come here when ${before?.short ?? "the section before"} sends them on.`}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {shown.map((o) => (
            <OrderCard key={o.po_id} order={o} section={section} writable={writable} onEnter={() => setOpenId(o.po_id)} />
          ))}
        </ul>
      )}

      {open && board.data ? (
        <WorkForm
          order={open}
          section={section}
          bulkApproved={open.bulk_approved}
          steps={board.data.section.steps.map((s) => ({ ...s, figures: open.steps[s.code] }))}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </div>
  )
}

function OrderCard({ order: o, section, writable, onEnter }: { order: BoardOrder; section: SectionCode; writable: boolean; onEnter: () => void }) {
  const pendingSetups = Object.values(o.steps).filter((f) => f.on && f.kind === "setup" && !f.setup).length

  return (
    <li className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <div className="w-full shrink-0 lg:w-72">
          <Link to={`/production/flow/order/${o.po_id}`} className="inline-flex items-center gap-1.5 text-base font-semibold hover:underline">
            {o.po_number} <ExternalLink className="size-3.5 text-muted-foreground" />
          </Link>
          <p className="truncate text-sm text-muted-foreground">{[o.buyer, o.style, o.gauge].filter(Boolean).join(" · ")}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            Order {pcs(o.order_qty)} pcs{o.delivery_date ? ` · delivery ${day(o.delivery_date)}` : ""}
          </p>
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          {section === "planning" ? (
            <PlanningState order={o} />
          ) : (
            <>
              <SectionStats code={section} summary={o.summary} orderQty={o.order_qty} />
              <div className="max-w-md">
                <p className="mb-1 text-xs text-muted-foreground tabular-nums">
                  {pcs(o.summary.output)} of {pcs(o.order_qty)} {section === "shipment" ? "shipped" : "finished here"}
                </p>
                <Progress done={o.summary.output} of={o.order_qty} />
              </div>
            </>
          )}
          {pendingSetups > 0 && section !== "planning" ? (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
              {pendingSetups} {pendingSetups === 1 ? "step needs" : "steps need"} a tick before pieces can be entered — open Enter work.
            </p>
          ) : null}
        </div>

        {writable ? (
          <Button size="lg" onClick={onEnter} className="shrink-0">
            <ClipboardPen /> Enter work
          </Button>
        ) : null}
      </div>
    </li>
  )
}

function PlanningState({ order: o }: { order: BoardOrder }) {
  const s = o.steps
  const items: [string, boolean][] = [
    ["Planning prepared", !!s["plan.prep"]?.setup],
    ["Size set made", (s["plan.size_set"]?.done ?? 0) > 0],
    ["Size set OK", (s["plan.size_set_qc"]?.pass ?? 0) > 0],
    ["PP meeting — bulk approved", o.bulk_approved],
  ]
  return (
    <ol className="flex flex-wrap gap-2">
      {items.map(([text, done], i) => (
        <li key={text} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium", done ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-100" : "bg-muted text-muted-foreground")}>
          <span className={cn("flex size-4 items-center justify-center rounded-full text-[10px]", done ? "bg-emerald-600 text-white" : "border border-muted-foreground/40")}>{done ? "✓" : i + 1}</span>
          {text}
        </li>
      ))}
    </ol>
  )
}
