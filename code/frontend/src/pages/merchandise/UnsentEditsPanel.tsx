import { ChevronDown, FileSpreadsheet, Send } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"
import { sendPending } from "@/lib/send-pending"
import { cn } from "@/lib/utils"
import { useSendMyPendingEditsMutation, type MyPendingEdits } from "@/services/linkin-api"

/**
 * Edits typed on My PO and not sent, shown on the PO list.
 *
 * The sheet's "Send selected to master schedule", from the list: each order
 * with edits waiting, what would change, ticked to send. Sending asks the GM or
 * the administrator to approve them, exactly as sending from the sheet does;
 * nothing reaches the master schedule until they do.
 */
export function UnsentEditsPanel({ pending }: { pending: MyPendingEdits | undefined }) {
  const orders = pending?.orders ?? []
  const [open, setOpen] = useState(false)
  const [ticked, setTicked] = useState<Set<number> | null>(null)
  const [send, sending] = useSendMyPendingEditsMutation()

  if (orders.length === 0) return null

  // Everything ticked until somebody unticks something.
  const chosen = ticked ?? new Set(orders.map((order) => order.po_id))
  const edits = orders.reduce((sum, order) => sum + order.cells.length + (order.remove ? 1 : 0), 0)

  const go = async (poIds: number[]) => {
    const result = await sendPending(send, poIds)
    if (result) setTicked(null)
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-amber-300 bg-amber-50/70 shadow-sm dark:border-amber-400/30 dark:bg-amber-400/5">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="grid size-8 place-items-center rounded-lg bg-amber-500 text-white">
          <FileSpreadsheet className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
            {edits} edit{edits === 1 ? "" : "s"} on {orders.length} order{orders.length === 1 ? "" : "s"} not sent to the master schedule
          </p>
          <p className="text-xs text-amber-900/80 dark:text-amber-100/70">
            Typed on <Link to="/merchandise/my-po" className="font-semibold underline">My PO</Link>. Send them here and the GM or the
            administrator is asked to approve them.
            {pending?.new_rows ? ` ${pending.new_rows} new row(s) on My PO are sent from there.` : ""}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide" : "See what"}
          <ChevronDown className={cn("size-3.5 transition", open && "rotate-180")} />
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-8 rounded-lg bg-amber-600 text-white hover:bg-amber-700"
          disabled={sending.isLoading || chosen.size === 0}
          onClick={() => void go([...chosen])}
        >
          <Send className="size-3.5" />
          {sending.isLoading ? "Sending…" : `Send ${chosen.size === orders.length ? "all" : `${chosen.size} selected`} to master schedule`}
        </Button>
      </div>

      {open ? (
        <ul className="max-h-80 divide-y divide-amber-200 overflow-y-auto border-t border-amber-200 bg-background/70 dark:divide-amber-400/20 dark:border-amber-400/20">
          {orders.map((order) => {
            const on = chosen.has(order.po_id)
            return (
              <li key={order.po_id} className="flex items-start gap-3 px-4 py-2 text-xs">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-amber-600"
                  checked={on}
                  aria-label={`Send ${order.style_no}`}
                  onChange={(event) => {
                    const next = new Set(chosen)
                    if (event.target.checked) next.add(order.po_id)
                    else next.delete(order.po_id)
                    setTicked(next)
                  }}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {order.style_no}
                    <span className="ml-1.5 font-normal text-muted-foreground">{order.po_number !== order.style_no ? order.po_number : ""}</span>
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {order.remove ? (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 font-semibold text-rose-800 dark:bg-rose-400/15 dark:text-rose-200">
                        Take off the schedule
                      </span>
                    ) : null}
                    {order.cells.map((cell) => (
                      <span key={cell.column} className="rounded-full bg-muted px-2 py-0.5">
                        <b>{cell.head}</b>: <span className="text-muted-foreground line-through">{cell.was ?? "(blank)"}</span> → {cell.now ?? "(blank)"}
                      </span>
                    ))}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
