import { useState } from "react"
import { Check, Pencil, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import type { ScheduleChange } from "./schedule-api"
import { WAITING_CELL, WAITING_EDGE, WAITING_GONE, WAITING_ROW } from "./schedule-paint"

function when(at: string | null): string {
  if (!at) return ""

  return new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}

function shown(value: string | null): string {
  return value === null || value === "" ? "(blank)" : value
}

/** 2026-01 as the sheet's tab names it: JANUARY 2026. */
function monthName(month: string | null): string {
  if (!month) return "No month"

  return new Date(month + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }).toUpperCase()
}

type Decide = {
  onApprove: (change: ScheduleChange, corrected?: string) => Promise<void>
  onReject: (change: ScheduleChange) => Promise<void>
}

/**
 * One waiting change: what the sheet says, what was asked, who asked and when
 * — and, for the GM, approve, correct and approve, or turn down.
 */
function ChangeItem({
  change,
  editable,
  focused = false,
  onShow,
  onApprove,
  onReject,
}: {
  change: ScheduleChange
  editable: boolean
  focused?: boolean
  onShow?: (change: ScheduleChange) => void
} & Decide) {
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = (action: () => Promise<void>) => {
    setBusy(true)
    void action().finally(() => {
      setBusy(false)
      setEditing(null)
    })
  }

  const facts = (
    <>
      <div className="font-semibold tracking-wide">{change.head}</div>
      {change.kind === "new_row" ? (
        <div>A new order, put on the sheet</div>
      ) : change.kind === "remove_row" ? (
        <div>Asked to take this order off the master schedule</div>
      ) : (
        <div className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-0.5">
          <span className="text-muted-foreground">On the sheet</span>
          <span className="break-words line-through decoration-muted-foreground/70">{shown(change.current_value)}</span>
          <span className="text-muted-foreground">Asked for</span>
          <span className="break-words font-semibold">{shown(change.new_value)}</span>
        </div>
      )}
      <div className="text-muted-foreground">
        Asked by <span className="font-medium text-foreground">{change.requested_by ?? "somebody"}</span> ·{" "}
        {when(change.requested_at)}
      </div>
    </>
  )

  return (
    <div className={cn("space-y-1.5 px-3 py-2 text-xs", focused && "bg-[#F8CBAD]/30")}>
      {onShow ? (
        <button type="button" onClick={() => onShow(change)} className="block w-full space-y-1 text-left">
          {facts}
        </button>
      ) : (
        <div className="space-y-1">{facts}</div>
      )}

      {editable && editing !== null && (
        <form
          className="flex gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            run(() => onApprove(change, editing))
          }}
        >
          <input
            autoFocus
            value={editing}
            onChange={(event) => setEditing(event.target.value)}
            aria-label={`${change.head}, as it should go on the sheet`}
            className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 outline-none focus:border-ring"
          />
          <Button type="submit" size="sm" className="h-7" disabled={busy}>
            Approve
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </form>
      )}

      {editable && editing === null && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" className="h-7 gap-1" disabled={busy} onClick={() => run(() => onApprove(change))}>
            <Check className="size-3.5" />
            {change.kind === "new_row" ? "Keep on sheet" : change.kind === "remove_row" ? "Delete it" : "Approve"}
          </Button>
          {change.kind === "cell" && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1"
              disabled={busy}
              onClick={() => setEditing(change.new_value ?? "")}
            >
              <Pencil className="size-3.5" />
              Edit
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => run(() => onReject(change))}
          >
            <X className="size-3.5" />
            {change.kind === "new_row" ? "Take off sheet" : change.kind === "remove_row" ? "Keep it" : "Turn down"}
          </Button>
        </div>
      )}

      {!editable && <div className="text-muted-foreground italic">Waiting for the GM to approve.</div>}
    </div>
  )
}

/**
 * The key above the sheet, while anything is waiting: what the colours mean,
 * and which month sheets have something on them.
 */
export function ApprovalsLegend({
  changes,
  onShow,
}: {
  changes: ScheduleChange[]
  onShow: (change: ScheduleChange) => void
}) {
  const months = new Map<string, ScheduleChange[]>()
  for (const change of changes) {
    const key = change.month ?? ""
    months.set(key, [...(months.get(key) ?? []), change])
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-[#C65911]/30 bg-[#FCE4D6]/60 px-3 py-1.5 text-xs text-[#843C0C] dark:bg-[#F8CBAD]/10 dark:text-[#F8CBAD]">
      <span className="flex items-center gap-1.5">
        <span
          className="inline-block h-3.5 w-6 rounded-[2px] border-2"
          style={{ background: WAITING_CELL, borderColor: WAITING_EDGE }}
        />
        <span>
          <b>Change waiting for approval</b> — the cell reads <i>on the sheet → asked for</i>. Point at it to see who asked.
        </span>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-3.5 w-6 rounded-[2px] border border-[#C65911]/40" style={{ background: WAITING_ROW }} />
        <span>
          <b>New order</b> waiting (SL reads NEW)
        </span>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-3.5 w-6 rounded-[2px] border border-[#C00000]/40" style={{ background: WAITING_GONE }} />
        <span>
          <b>Order to delete</b> waiting (struck through, SL reads DELETE?)
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">On:</span>
        {[...months.entries()].map(([month, list]) => (
          <button
            key={month}
            type="button"
            onClick={() => onShow(list[0])}
            className="rounded-full border border-[#C65911]/40 bg-background/70 px-2 py-0.5 font-medium hover:bg-background"
          >
            {monthName(month || null)} · {list.length}
          </button>
        ))}
      </span>
    </div>
  )
}

/**
 * What a waiting cell says when the pointer is on it — the note Excel shows
 * on a tracked change — with the GM's decision right there.
 */
export function ChangeHoverCard({
  changes,
  x,
  y,
  editable,
  onEnter,
  onLeave,
  ...decide
}: {
  changes: ScheduleChange[]
  x: number
  y: number
  editable: boolean
  onEnter: () => void
  onLeave: () => void
} & Decide) {
  const width = 320
  const left = Math.min(x + 14, window.innerWidth - width - 12)
  const top = Math.min(y + 14, window.innerHeight - 260)

  return (
    <div
      role="dialog"
      aria-label="Change waiting for approval"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className="fixed z-[900] overflow-hidden rounded-md border-2 bg-background shadow-xl"
      style={{ left, top, width, borderColor: WAITING_EDGE }}
    >
      <div className="px-3 py-1.5 text-xs font-semibold text-white" style={{ background: WAITING_EDGE }}>
        Waiting for GM approval
        <span className="font-normal opacity-90"> · {changes[0].style_no ?? changes[0].po_number}</span>
      </div>
      <div className="divide-y divide-border">
        {changes.map((change) => (
          <ChangeItem key={change.request_id} change={change} editable={editable} {...decide} />
        ))}
      </div>
    </div>
  )
}

/**
 * The list beside the sheet: everything waiting, by order, each opening its
 * cell on the sheet.
 */
export function ApprovalsPanel({
  changes,
  editable,
  focused,
  onShow,
  onClose,
  ...decide
}: {
  changes: ScheduleChange[]
  editable: boolean
  focused: number | null
  onShow: (change: ScheduleChange) => void
  onClose: () => void
} & Decide) {
  // One heading per order, in the order the changes were asked for.
  const orders = new Map<number, ScheduleChange[]>()
  for (const change of changes) orders.set(change.po_id, [...(orders.get(change.po_id) ?? []), change])

  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[24rem] max-w-full flex-col border-l border-border bg-background shadow-xl">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <h2 className="text-sm font-semibold">Waiting for approval</h2>
        <span className="rounded-full bg-[#F8CBAD] px-2 text-xs font-medium tabular-nums text-[#843C0C]">
          {changes.length}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted"
        >
          <X className="size-4" />
        </button>
      </header>

      <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
        {editable
          ? "Changes made on the order form. Nothing here is on the orders yet — approve to put it on the sheet."
          : "Changes made on the order form, waiting for the GM. The sheet keeps what is approved."}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {changes.length === 0 && (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">Nothing is waiting.</p>
        )}

        {[...orders.values()].map((group) => {
          const first = group[0]

          return (
            <section key={first.po_id} className="border-b border-border">
              <button
                type="button"
                onClick={() => onShow(first)}
                className="w-full bg-muted/40 px-3 py-1.5 text-left text-xs hover:bg-muted"
              >
                <span className="font-semibold">{first.style_no ?? first.po_number}</span>
                <span className="text-muted-foreground"> · {monthName(first.month)}</span>
              </button>

              <div className="divide-y divide-border/60">
                {group.map((change) => (
                  <ChangeItem
                    key={change.request_id}
                    change={change}
                    editable={editable}
                    focused={focused === change.request_id}
                    onShow={onShow}
                    {...decide}
                  />
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </aside>
  )
}
