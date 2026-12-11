import { ChevronDown, Send } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { departmentOf, DEPARTMENTS, type Department } from "@/lib/departments"
import { cn } from "@/lib/utils"
import { useSendOrderToMutation } from "@/services/linkin-api"
import type { ApiError } from "@/lib/api"

/**
 * Sending an order to a department.
 *
 * Every department is offered at once, wherever the order is: the merchandiser
 * puts it where the work is, and no button waits on another. The server keeps
 * the move in the order's history and tells the department.
 */

type ChoicesProps = {
  poId: number
  poNumber: string
  status: string | undefined
  /** Laid out in a row (the order page) or a column of two (the list's menu). */
  layout?: "row" | "menu"
  onDone?: () => void
}

/** The departments as buttons; pressing one asks once, then sends. */
export function SendToChoices({ poId, poNumber, status, layout = "row", onDone }: ChoicesProps) {
  const [sendOrderTo, { isLoading }] = useSendOrderToMutation()
  const [asking, setAsking] = useState<Department | null>(null)
  const current = departmentOf(status)

  const send = async (department: Department) => {
    const result = await sendOrderTo({ poId, toStatus: department.code })

    if ("error" in result) {
      const message = (result.error as { data?: ApiError } | undefined)?.data?.message
      toast.error(message ?? `PO ${poNumber} could not be sent to ${department.label}.`)
      return
    }

    toast.success(`PO ${poNumber} sent to ${department.label}.`)
    setAsking(null)
    onDone?.()
  }

  if (asking) {
    const Icon = asking.icon

    return (
      <div className="space-y-3">
        <p className="flex items-center gap-2 text-sm">
          <Icon className="size-4" aria-hidden />
          <span>
            Send <span className="font-semibold">PO {poNumber}</span> to{" "}
            <span className="font-semibold">{asking.label}</span>?
          </span>
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" className="rounded-lg" disabled={isLoading} onClick={() => send(asking)}>
            <Send className="size-3.5" />
            {isLoading ? "Sending…" : "Yes, send"}
          </Button>
          <Button type="button" size="sm" variant="outline" className="rounded-lg" onClick={() => setAsking(null)}>
            Back
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className={cn(layout === "menu" ? "grid grid-cols-2 gap-1.5" : "flex flex-wrap gap-2")}>
      {DEPARTMENTS.map((department) => {
        const Icon = department.icon
        const isHere = current?.code === department.code

        return (
          <button
            key={department.code}
            type="button"
            disabled={isHere}
            onClick={() => setAsking(department)}
            title={isHere ? `The order is with ${department.label} now` : `Send to ${department.label}`}
            className={cn(
              "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              isHere ? cn("cursor-default border-transparent", department.here) : department.tone
            )}
          >
            <Icon className="size-3.5" aria-hidden />
            {isHere ? `${department.label} · now` : department.label}
          </button>
        )
      })}
    </div>
  )
}

/** The list's button: "Send to", opening the departments beside it. */
export function SendToMenu({
  poId,
  poNumber,
  status,
  className,
}: {
  poId: number
  poNumber: string
  status: string | undefined
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)

  // Drawn on the page, beside the button, so the table's scrolling never clips it.
  useLayoutEffect(() => {
    if (!open || !anchor.current) return
    const box = anchor.current.getBoundingClientRect()
    const width = 288
    const left = Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8))
    const below = box.bottom + 6
    const top = below + 260 > window.innerHeight ? Math.max(8, box.top - 266) : below
    setPlace({ top, left })
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") setOpen(false)
        return
      }
      const target = event.target as Node
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) setOpen(false)
    }
    const away = () => setOpen(false)
    document.addEventListener("mousedown", close)
    document.addEventListener("keydown", close)
    window.addEventListener("scroll", away, true)
    window.addEventListener("resize", away)
    return () => {
      document.removeEventListener("mousedown", close)
      document.removeEventListener("keydown", close)
      window.removeEventListener("scroll", away, true)
      window.removeEventListener("resize", away)
    }
  }, [open])

  return (
    <>
      <Button
        ref={anchor}
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-400/30 dark:bg-indigo-400/10 dark:text-indigo-200",
          className
        )}
        onClick={() => setOpen((value) => !value)}
      >
        <Send className="size-3.5" />
        Send to
        <ChevronDown className="ml-auto size-3.5" />
      </Button>
      {open && place
        ? createPortal(
            <div
              ref={panel}
              role="dialog"
              aria-label={`Send PO ${poNumber} to a department`}
              style={{ top: place.top, left: place.left, width: 288 }}
              className="fixed z-[95] rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-xl"
            >
              <p className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Send PO {poNumber} to
              </p>
              <SendToChoices poId={poId} poNumber={poNumber} status={status} layout="menu" onDone={() => setOpen(false)} />
            </div>,
            document.body
          )
        : null}
    </>
  )
}
