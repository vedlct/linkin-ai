import { ChevronRight, Search } from "lucide-react"
import { useState } from "react"
import { Link, useNavigate } from "react-router"

import { PageHeader } from "@/components/shared/page-header"
import { cn } from "@/lib/utils"

import { SECTIONS, day, pcs, stageText, useGetFlowOverviewQuery, useSearchFlowOrdersQuery, type Overview, type SectionCode } from "./flow-api"
import { field } from "./flow-bits"
import { HowItWorks } from "./flow-work"

const LINE = SECTIONS.filter((s) => s.code !== "planning")

/**
 * Every order on the floor — where its pieces are, in one line per order.
 */
export function ProductionFlowPage() {
  const overview = useGetFlowOverviewQuery()
  const orders = overview.data?.orders ?? []
  const [filter, setFilter] = useState("")

  const totals = Object.fromEntries(
    SECTIONS.map((s) => [
      s.code,
      orders.reduce(
        (acc, o) => {
          const sum = o.sections[s.code]
          return { wip: acc.wip + (sum?.wip ?? 0), waiting: acc.waiting + Math.max(sum?.waiting ?? 0, 0) }
        },
        { wip: 0, waiting: 0 }
      ),
    ])
  ) as Record<SectionCode, { wip: number; waiting: number }>

  const q = filter.trim().toLowerCase()
  const shown = q ? orders.filter((o) => [o.po_number, o.buyer, o.style].some((x) => x?.toLowerCase().includes(q))) : orders

  return (
    <div className="space-y-6">
      <PageHeader title="Production Flow" actions={<OrderFinder />} />

      <HowItWorks
        id="overview"
        title="How this page works"
        points={[
          <>Each line below is one order. The bar shows how many pieces each section has <b>finished</b> out of the order quantity.</>,
          <>Each section enters its own numbers from <b>Enter Work</b> in the menu: pick your section, then press <b>Enter work</b> next to the order.</>,
          <>Click an order to see where its pieces are right now, what is in repair and what was rejected.</>,
        ]}
      />

      <section>
        <h2 className="mb-2 text-sm font-semibold">Pieces in each section right now</h2>
        <div className="overflow-x-auto pb-1">
          <div className="flex min-w-max items-stretch gap-1">
            {LINE.map((s, i) => (
              <div key={s.code} className="flex items-stretch gap-1">
                {i > 0 ? <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground/50" aria-hidden /> : null}
                <Link to={s.route} className="block h-full min-h-24 w-32 rounded-xl border border-border bg-card px-3 py-2.5 shadow-sm transition-colors hover:border-foreground/30 hover:bg-muted">
                  <p className="truncate text-sm font-semibold" title={s.short}>
                    {s.short}
                  </p>
                  <p className="mt-1 text-2xl font-semibold leading-none tabular-nums">{pcs(totals[s.code].wip)}</p>
                  <p className="text-xs text-muted-foreground">in work</p>
                  {totals[s.code].waiting > 0 ? <p className="mt-1 text-xs font-medium text-sky-700 tabular-nums dark:text-sky-300">+{pcs(totals[s.code].waiting)} waiting</p> : null}
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Orders in production</h2>
            <p className="text-xs text-muted-foreground">The number under each section = pieces it has finished. The coloured part fills up as the section gets closer to the order quantity — grey not started, blue going on, green all done.</p>
          </div>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input className={cn(field, "h-9 pl-9")} placeholder="Filter by PO, buyer, style" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter orders" />
          </div>
        </div>

        {overview.isLoading ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">Loading…</p>
        ) : orders.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-muted-foreground">
            <p className="font-medium text-foreground">No order is in production yet.</p>
            <p className="mt-1">Open an order with the search box at the top, then mark &ldquo;Production Planning Preparation&rdquo; done to start.</p>
          </div>
        ) : shown.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">No order matches &ldquo;{filter}&rdquo;.</p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((o) => (
              <OrderLine key={o.po_id} order={o} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

const stageTone = {
  wait: "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-100",
  work: "bg-sky-100 text-sky-900 dark:bg-sky-400/15 dark:text-sky-100",
  idle: "bg-muted text-muted-foreground",
  done: "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-100",
} as const

function OrderLine({ order: o }: { order: Overview["orders"][number] }) {
  const stage = stageText(o)
  const shipped = o.sections.shipment?.output ?? 0

  return (
    <li>
      <Link to={`/production/flow/order/${o.po_id}`} className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-muted/40 lg:flex-row lg:items-center">
        <div className="w-full shrink-0 lg:w-64">
          <p className="font-semibold whitespace-nowrap">{o.po_number}</p>
          <p className="truncate text-sm text-muted-foreground">{[o.buyer, o.style, o.gauge].filter(Boolean).join(" · ")}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {pcs(o.order_qty)} pcs{o.delivery_date ? ` · delivery ${day(o.delivery_date)}` : ""}
          </p>
          <span className={cn("mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", stageTone[stage.tone])}>{stage.text}</span>
        </div>

        <div className="min-w-0 flex-1 overflow-x-auto">
          <div className="flex min-w-max gap-1">
            {LINE.map((s) => {
              const sum = o.sections[s.code]
              if (!sum?.on) {
                return (
                  <div key={s.code} className="w-[4.6rem]" title={`${s.short}: not needed for this order`}>
                    <p className="truncate text-[11px] text-muted-foreground">{s.tiny}</p>
                    <div className="mt-0.5 flex h-8 items-center justify-center rounded-md border border-dashed border-border text-[11px] text-muted-foreground">not needed</div>
                    <p className="h-4" />
                  </div>
                )
              }
              const pct = o.order_qty > 0 ? Math.min(100, (sum.output / o.order_qty) * 100) : 0
              const state = sum.output >= o.order_qty && o.order_qty > 0 ? "done" : sum.started > 0 || (sum.waiting ?? 0) > 0 ? "work" : "none"
              return (
                <div key={s.code} className="w-[4.6rem]" title={`${s.short}: ${pcs(sum.output)} finished, ${pcs(sum.wip)} in work${sum.rejected ? `, ${pcs(sum.rejected)} rejected` : ""}`}>
                  <p className="truncate text-[11px] text-muted-foreground">{s.tiny}</p>
                  <div className={cn("relative mt-0.5 h-8 overflow-hidden rounded-md", state === "done" ? "bg-emerald-500/15" : state === "work" ? "bg-sky-500/10" : "bg-muted/70")}>
                    <div className={cn("absolute inset-y-0 left-0", state === "done" ? "bg-emerald-500/40" : "bg-sky-500/30")} style={{ width: `${pct}%` }} />
                    <span className={cn("relative flex h-full items-center justify-center text-xs font-semibold tabular-nums", state === "none" && "font-normal text-muted-foreground")}>{pcs(sum.output)}</span>
                  </div>
                  <p className="h-4 truncate text-[11px] tabular-nums">
                    {sum.wip > 0 ? <span className="text-amber-700 dark:text-amber-300">{pcs(sum.wip)} in work</span> : null}
                  </p>
                </div>
              )
            })}
          </div>
        </div>

        <div className="hidden w-28 shrink-0 text-right lg:block">
          <p className="text-xs text-muted-foreground">Shipped</p>
          <p className="text-lg font-semibold tabular-nums">
            {o.order_qty > 0 ? Math.min(100, Math.round((shipped / o.order_qty) * 100)) : 0}%
          </p>
        </div>
        <ChevronRight className="hidden size-5 shrink-0 text-muted-foreground lg:block" aria-hidden />
      </Link>
    </li>
  )
}

/** Find an order by number and open it. */
export function OrderFinder() {
  const [text, setText] = useState("")
  const navigate = useNavigate()
  const q = text.trim()
  const found = useSearchFlowOrdersQuery(q, { skip: q.length < 2 })

  return (
    <div className="relative w-72">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input className={cn(field, "pl-9")} placeholder="Find any order by PO number" value={text} onChange={(e) => setText(e.target.value)} aria-label="Find an order by PO number" />
      {q.length >= 2 && found.data ? (
        <div className="absolute right-0 z-30 mt-1 max-h-80 w-full overflow-y-auto rounded-xl border border-border bg-popover shadow-lg">
          {found.data.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-muted-foreground">No order matches.</p>
          ) : (
            found.data.map((o) => (
              <button key={o.po_id} type="button" onClick={() => navigate(`/production/flow/order/${o.po_id}`)} className="block w-full px-3 py-2 text-left text-sm hover:bg-muted">
                <span className="font-medium">{o.po_number}</span>
                <span className={cn("ml-2 text-xs", o.in_flow ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>{o.in_flow ? "in production" : "not started"}</span>
                <span className="block truncate text-xs text-muted-foreground">{[o.buyer, o.style, o.order_qty ? `${pcs(o.order_qty)} pcs` : null].filter(Boolean).join(" · ")}</span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}
