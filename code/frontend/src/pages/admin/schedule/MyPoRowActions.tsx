import { CheckCircle2, Eye, Globe2, MousePointerClick, Pencil, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"

import { DepartmentUpdateButton } from "@/components/shared/department-progress"
import { SendToMenu } from "@/components/shared/send-to"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import { useGetPurchaseOrderByIdQuery } from "@/services/linkin-api"

/**
 * The PO list's row buttons, on the spreadsheet.
 *
 * Whichever order the cursor is on, these act on it: View, Send to, Edit,
 * Update, Structure, Delete — and Approve Sheet when Design has sent one. The
 * pages they open open in a tab of their own, so the sheet and anything typed
 * on it stay where they are.
 *
 * Delete is the sheet's own: the row is marked deleted here, and the GM is
 * asked to take it off the master schedule when it is sent, as deleting the
 * row by hand does.
 */
export function MyPoRowActions({
  poId,
  style,
  onDelete,
}: {
  poId: number | null
  style: string | null
  onDelete: (poId: number) => Promise<void>
}) {
  const { user } = useAuth()
  const { data: order, isFetching } = useGetPurchaseOrderByIdQuery(String(poId ?? ""), { skip: poId === null })
  const [asking, setAsking] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const blocks = useMemo(() => {
    const writable = user?.writable ?? []
    return (["design", "yarn", "store"] as const).filter((block) => writable.includes("schedule") || writable.includes(block))
  }, [user?.writable])

  const button = "h-7 gap-1.5 rounded-md px-2.5 text-xs"

  if (poId === null) {
    return (
      <div className="flex min-h-9 shrink-0 items-center gap-2 border-b border-border bg-indigo-50/60 px-3 text-xs text-indigo-900 dark:bg-indigo-400/5 dark:text-indigo-100">
        <MousePointerClick className="size-3.5" />
        Click any cell of an order to use the PO list's buttons on it — View, Send to, Edit, Update, Structure, Delete.
      </div>
    )
  }

  const current = order && Number(order.id) === poId ? order : undefined
  const approvable = current?.status === "Design Completed" && current?.consumptionSheet?.status === "Submitted"

  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-indigo-50/60 px-3 py-1 text-xs dark:bg-indigo-400/5">
      <span className="mr-1 max-w-[22rem] truncate font-semibold text-indigo-900 dark:text-indigo-100" title={style ?? undefined}>
        {style ?? current?.styleNo ?? `Order ${poId}`}
      </span>
      {current?.status ? (
        <span className="mr-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200 dark:bg-transparent dark:text-indigo-200 dark:ring-indigo-400/30">
          {current.status}
        </span>
      ) : isFetching ? (
        <span className="mr-1 text-muted-foreground">…</span>
      ) : null}

      {approvable ? (
        <Button asChild size="sm" className={cn(button, "bg-emerald-600 text-white hover:bg-emerald-700")}>
          <Link to="/merchandise/consumption" target="_blank" rel="noreferrer" title="Design has sent the consumption sheet. Approve it and the order goes to Yarn.">
            <CheckCircle2 className="size-3.5" />
            Approve Sheet
          </Link>
        </Button>
      ) : null}

      <Button asChild variant="outline" size="sm" className={cn(button, "border-indigo-200 font-semibold text-indigo-700 dark:border-indigo-400/30 dark:text-indigo-200")}>
        <Link to={`/merchandise/orders/${poId}`} target="_blank" rel="noreferrer" title="See the whole order">
          <Eye className="size-3.5" />
          View
        </Link>
      </Button>

      {current ? <SendToMenu poId={poId} poNumber={current.poNumber} status={current.status} className={button} /> : null}

      <Button asChild variant="outline" size="sm" className={button}>
        <Link to={`/merchandise/orders/${poId}/edit`} target="_blank" rel="noreferrer" title="Edit the order">
          <Pencil className="size-3.5" />
          Edit
        </Link>
      </Button>

      {current ? <DepartmentUpdateButton order={current} blocks={blocks} className={button} /> : null}

      <Button asChild variant="outline" size="sm" className={button}>
        <Link to={`/merchandise/orders/${poId}/structure`} target="_blank" rel="noreferrer" title="Countries, parties and the buyer's own numbers">
          <Globe2 className="size-3.5" />
          Structure
        </Link>
      </Button>

      {asking ? (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-50 px-2 py-0.5 text-rose-900 ring-1 ring-rose-200 dark:bg-rose-400/10 dark:text-rose-100 dark:ring-rose-400/30">
          Delete this row? The GM is asked to take it off when you send it.
          <Button
            size="sm"
            className="h-6 rounded px-2 text-xs"
            variant="destructive"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true)
              try {
                await onDelete(poId)
              } finally {
                setDeleting(false)
                setAsking(false)
              }
            }}
          >
            {deleting ? "Deleting…" : "Yes, delete"}
          </Button>
          <Button size="sm" variant="outline" className="h-6 rounded px-2 text-xs" onClick={() => setAsking(false)}>
            Back
          </Button>
        </span>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(button, "text-destructive hover:text-destructive")}
          onClick={() => setAsking(true)}
          title="Delete the row; the GM is asked to take it off the master schedule when you send it"
        >
          <Trash2 className="size-3.5" />
          Delete
        </Button>
      )}
    </div>
  )
}
