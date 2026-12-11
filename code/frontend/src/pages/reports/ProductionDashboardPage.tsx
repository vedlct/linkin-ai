import { useMemo, useState, type ReactNode } from "react"
import { AlertTriangle, CircleCheck, Clock, OctagonX, PlayCircle } from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { cn } from "@/lib/utils"
import { useGetProductionDashboardQuery, type ProductionDashboardData } from "@/services/linkin-api"

import {
  CapacityMeters,
  RankedBars,
  ShareMeter,
  StatusChip,
  TrendChart,
  ViewToggle,
  type MeterRow,
} from "./production-dashboard-charts"
import { compact, vizTokens } from "./production-dashboard-format"
import { dash, messageOf, monthLabel, pcs, pct, reportMoney, shortDate } from "./report-format"

/**
 * The GM's production dashboard.
 *
 * The client's own GM report settles what is on it and in what order: capacity
 * against booking by gauge group, the month's order pipeline, yarn that has not
 * arrived for inspections that are close, shipped value, the largest buyers, the
 * machines, and minutes by month and gauge. The screen itself is the
 * application's — its cards, its type, its dark mode — rather than a copy of the
 * printed sheet.
 *
 * Every figure is the server's (ProductionDashboard); this page decides only how
 * each one reads.
 */

const UNIT_NAMES: Record<string, string> = { BWSL: "Best Wool", SRB: "Surabari", DISL: "Dynamic" }

const shortMonth = (month: string) => new Date(`${month}-01`).toLocaleDateString("en-GB", { month: "short" })

export function ProductionDashboardPage() {
  const [month, setMonth] = useState<string | undefined>(undefined)
  const [bothCompanies, setBothCompanies] = useState(true)
  const dashboard = useGetProductionDashboardQuery({ month, bothCompanies })
  const data = dashboard.data ?? null

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="production-dashboard-month" className="sr-only">
        Month
      </label>
      <select
        id="production-dashboard-month"
        value={data?.month ?? month ?? ""}
        onChange={(event) => setMonth(event.target.value)}
        className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        disabled={!data}
      >
        {(data?.months.length ? data.months : data ? [data.month] : []).map((option) => (
          <option key={option} value={option}>
            {monthLabel(option)}
          </option>
        ))}
      </select>
      <div role="group" aria-label="Companies" className="inline-flex rounded-md border border-input p-0.5">
        {[
          { label: "BWSL + DISL", value: true },
          { label: "This company", value: false },
        ].map((option) => (
          <button
            key={option.label}
            type="button"
            aria-pressed={bothCompanies === option.value}
            onClick={() => setBothCompanies(option.value)}
            className={cn(
              "rounded px-3 py-1.5 text-sm transition-colors",
              bothCompanies === option.value
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )

  if (dashboard.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Production dashboard" />
        <LoadingState />
      </div>
    )
  }

  if (dashboard.error || !data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Production dashboard" actions={controls} />
        <EmptyState
          title="The dashboard could not be read"
          description={
            dashboard.error
              ? messageOf(dashboard.error, "The server did not answer.")
              : "Choose a company to act as, or show both companies."
          }
        />
      </div>
    )
  }

  return (
    <div className={cn("space-y-6", vizTokens)}>
      <PageHeader title="Production dashboard" actions={controls} />
      <SourceLine data={data} />

      {/* Held at reduced opacity while a new month loads, instead of a skeleton. */}
      <div className={cn("space-y-6 transition-opacity", dashboard.isFetching && "opacity-60")}>
        <div className="grid gap-6 xl:grid-cols-3">
          <CapacityPanel data={data} className="xl:col-span-2" />
          <PipelinePanel data={data} />
        </div>
        <div className="grid gap-6 xl:grid-cols-3">
          <ShippedPanel data={data} className="xl:col-span-2" />
          <YarnRiskPanel data={data} />
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <TopBuyersPanel data={data} />
          <FactoryShipmentsPanel data={data} />
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <BookingPromisePanel data={data} />
          <MachinesPanel data={data} />
        </div>
        <MinutesPanel data={data} />
      </div>
    </div>
  )
}

function SourceLine({ data }: { data: ProductionDashboardData }) {
  const source = data.last_import

  return (
    <p className="-mt-3 text-sm text-muted-foreground">
      {monthLabel(data.month)} · {data.scope === "both" ? "Best Wool and Dynamic together" : "This company only"}
      {source ? (
        <>
          {" · "}master schedule dated {shortDate(source.schedule_updated_at)}, imported{" "}
          {shortDate(source.imported_at)}
        </>
      ) : null}
    </p>
  )
}

function Panel({
  title,
  subtitle,
  action,
  children,
  className,
}: {
  title: string
  subtitle?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-border/70 bg-card p-5 shadow-sm", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** The same table shell everywhere on this screen. */
function DataTable({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">{head}</thead>
        <tbody className="tabular-nums">{children}</tbody>
      </table>
    </div>
  )
}

function groupName(data: ProductionDashboardData, code: string) {
  if (code === "ALL") return "All gauges"
  return data.groups.find((group) => group.group_code === code)?.group_name ?? code
}

// ------------------------------------------------------------ capacity vs booking

function CapacityPanel({ data, className }: { data: ProductionDashboardData; className?: string }) {
  const [table, setTable] = useState(false)
  const overall = data.capacity.find((row) => row.group_code === "ALL")

  const rows: MeterRow[] = data.capacity.map((row) => ({
    key: row.group_code,
    label: groupName(data, row.group_code),
    value: row.utilisation_pct,
    emphasis: row.group_code === "ALL",
    status:
      row.utilisation_pct === null ? (
        <span className="text-xs text-muted-foreground">No capacity</span>
      ) : row.free_minutes < 0 ? (
        <StatusChip tone="critical" icon={OctagonX}>
          Over by {compact(-row.free_minutes)} min
        </StatusChip>
      ) : row.utilisation_pct >= 90 ? (
        <StatusChip tone="warning" icon={AlertTriangle}>
          {compact(row.free_minutes)} min left
        </StatusChip>
      ) : (
        <span className="text-xs text-muted-foreground">{compact(row.free_minutes)} min free</span>
      ),
    detail: `${pcs(row.booked_minutes)} of ${pcs(row.capacity_minutes)} min booked · ${pcs(row.booked_qty)} pcs · ${pcs(row.machines)} production machines`,
  }))

  return (
    <Panel
      title="Capacity against booking"
      subtitle="Booked minutes (quantity × costing minutes, orders and pre-bookings) as a share of the month's machine minutes."
      action={<ViewToggle table={table} onChange={setTable} />}
      className={className}
    >
      {table ? (
        <DataTable
          head={
            <tr className="border-b border-border">
              <th className="py-2 pr-3 font-medium">Gauge group</th>
              <th className="py-2 pr-3 text-right font-medium">Machines</th>
              <th className="py-2 pr-3 text-right font-medium">Capacity min</th>
              <th className="py-2 pr-3 text-right font-medium">Booked min</th>
              <th className="py-2 pr-3 text-right font-medium">Booked pcs</th>
              <th className="py-2 pr-3 text-right font-medium">Booked</th>
              <th className="py-2 text-right font-medium">Free min</th>
            </tr>
          }
        >
          {data.capacity.map((row) => (
            <tr
              key={row.group_code}
              className={cn("border-b border-border/60", row.group_code === "ALL" && "font-semibold")}
            >
              <td className="py-2 pr-3">{groupName(data, row.group_code)}</td>
              <td className="py-2 pr-3 text-right">{pcs(row.machines)}</td>
              <td className="py-2 pr-3 text-right">{pcs(row.capacity_minutes)}</td>
              <td className="py-2 pr-3 text-right">{pcs(row.booked_minutes)}</td>
              <td className="py-2 pr-3 text-right">{pcs(row.booked_qty)}</td>
              <td className="py-2 pr-3 text-right">{pct(row.utilisation_pct)}</td>
              <td className="py-2 text-right">{pcs(row.free_minutes)}</td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <CapacityMeters rows={rows} />
      )}

      {overall && overall.capacity_minutes > 0 ? (
        <p className="mt-4 text-sm">
          {overall.free_minutes < 0 ? (
            <>
              Booking is {pct(overall.utilisation_pct)} of capacity in {monthLabel(data.month)}:{" "}
              <span className="font-semibold">{pcs(-overall.free_minutes)} minutes</span> more than the machines can
              knit.
            </>
          ) : (
            <>
              <span className="font-semibold">{pcs(overall.free_minutes)} minutes</span> are still free in{" "}
              {monthLabel(data.month)}.
            </>
          )}
        </p>
      ) : null}
    </Panel>
  )
}

// ------------------------------------------------------------ pipeline

function PipelinePanel({ data }: { data: ProductionDashboardData }) {
  const pipeline = data.pipeline
  const tiles: { label: string; value: number; icon: LucideIcon; color: string }[] = [
    { label: "Not started", value: pipeline.not_started, icon: Clock, color: "var(--muted-foreground)" },
    { label: "In production", value: pipeline.in_production, icon: PlayCircle, color: "var(--series-1)" },
    { label: "Closed", value: pipeline.closed, icon: CircleCheck, color: "var(--viz-good)" },
    { label: "Cancelled", value: pipeline.cancelled, icon: OctagonX, color: "var(--viz-critical)" },
  ]

  return (
    <Panel
      title="Order pipeline"
      subtitle={`The ${pcs(pipeline.total)} order lines scheduled for ${monthLabel(data.month)}.`}
    >
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg border border-border/70 p-3">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <tile.icon className="size-3.5" style={{ color: tile.color }} aria-hidden />
              {tile.label}
            </p>
            <p className="mt-1 text-2xl font-semibold tracking-tight">{pcs(tile.value)}</p>
            <p className="text-xs text-muted-foreground">
              {pipeline.total > 0 ? pct((tile.value / pipeline.total) * 100) : dash} of lines
            </p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        Pre-bookings holding machine time:{" "}
        <span className="font-medium text-foreground">{pcs(pipeline.pre_bookings_open)}</span> open of{" "}
        {pcs(pipeline.pre_bookings_total)}.
      </p>
    </Panel>
  )
}

// ------------------------------------------------------------ shipped value

function ShippedPanel({ data, className }: { data: ProductionDashboardData; className?: string }) {
  const [table, setTable] = useState(false)
  const year = data.month.slice(0, 4)
  const total = data.shipped.reduce((sum, row) => sum + row.shipped_value, 0)
  const currency = data.shipped[0]?.currency_code ?? "USD"

  const points = data.shipped.map((row) => ({
    key: row.month,
    label: shortMonth(row.month),
    value: row.shipped_value,
    detail: `${pcs(row.shipped_qty)} pcs shipped`,
  }))

  return (
    <Panel
      title={`Shipped value, ${year}`}
      subtitle={
        data.shipped.length > 0 ? (
          <>
            <span className="font-medium text-foreground">{reportMoney(total, currency)}</span> so far this year, from
            the export summary.
          </>
        ) : undefined
      }
      action={data.shipped.length > 0 ? <ViewToggle table={table} onChange={setTable} /> : null}
      className={className}
    >
      {data.shipped.length === 0 ? (
        <p className="text-sm text-muted-foreground">No shipped value is recorded for {year} yet.</p>
      ) : table ? (
        <DataTable
          head={
            <tr className="border-b border-border">
              <th className="py-2 pr-3 font-medium">Month</th>
              <th className="py-2 pr-3 text-right font-medium">Order pcs</th>
              <th className="py-2 pr-3 text-right font-medium">Shipped pcs</th>
              <th className="py-2 pr-3 text-right font-medium">Excess pcs</th>
              <th className="py-2 text-right font-medium">Shipped value</th>
            </tr>
          }
        >
          {data.shipped.map((row) => (
            <tr key={row.month} className="border-b border-border/60">
              <td className="py-2 pr-3">{monthLabel(row.month)}</td>
              <td className="py-2 pr-3 text-right">{pcs(row.order_qty)}</td>
              <td className="py-2 pr-3 text-right">{pcs(row.shipped_qty)}</td>
              <td className="py-2 pr-3 text-right">{pcs(row.excess_qty)}</td>
              <td className="py-2 text-right">{reportMoney(row.shipped_value, row.currency_code)}</td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <TrendChart
          points={points}
          format={(value) => `$${compact(value)}`}
          ariaLabel={`Shipped value by month, ${year}`}
        />
      )}
    </Panel>
  )
}

// ------------------------------------------------------------ yarn risk

function YarnRiskPanel({ data }: { data: ProductionDashboardData }) {
  const [showAll, setShowAll] = useState(false)
  const risk = data.yarn_risk
  const rows = showAll ? risk.rows : risk.rows.slice(0, 6)

  return (
    <Panel
      title="Yarn not in for inspection"
      subtitle={`${monthLabel(data.month)} orders whose proposed inspection has passed or is within ${risk.window_days} days, with yarn not marked in-house.`}
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-border/70 p-3">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <OctagonX className="size-3.5" style={{ color: "var(--viz-critical)" }} aria-hidden />
            Inspection passed
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight">{pcs(risk.overdue)}</p>
        </div>
        <div className="rounded-lg border border-border/70 p-3">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <AlertTriangle className="size-3.5" style={{ color: "var(--viz-warning)" }} aria-hidden />
            Within {risk.window_days} days
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight">{pcs(risk.due_soon)}</p>
        </div>
      </div>

      {risk.rows.length > 0 ? (
        <ul className="mt-4 divide-y divide-border/60 text-sm">
          {rows.map((row) => (
            <li key={row.po_id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-medium">{row.po_number}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[row.buyer_name, row.brand_name, row.merchandiser_name].filter(Boolean).join(" · ")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  Yarn: {row.yarn_import_status || row.yarn_local_status || "not marked in-house"}
                </p>
              </div>
              <div className="shrink-0 text-right text-xs">
                <p className="font-medium">{shortDate(row.inspection_date)}</p>
                <p className="text-muted-foreground">
                  {row.days_to_inspection < 0
                    ? `${-row.days_to_inspection} days late`
                    : row.days_to_inspection === 0
                      ? "today"
                      : `in ${row.days_to_inspection} days`}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">No inspection is waiting on yarn.</p>
      )}

      {risk.rows.length > 6 ? (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="mt-2 text-sm font-medium text-primary hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${risk.rows.length}`}
        </button>
      ) : null}
    </Panel>
  )
}

// ------------------------------------------------------------ top buyers

function TopBuyersPanel({ data }: { data: ProductionDashboardData }) {
  const through = shortMonth(data.month)

  return (
    <Panel
      title="Largest buyers this year"
      subtitle={`Pieces on orders not cancelled, Jan–${through} ${data.month.slice(0, 4)}.`}
    >
      {data.top_buyers.length > 0 ? (
        <RankedBars
          rows={data.top_buyers.map((buyer) => ({
            key: buyer.buyer_name,
            label: buyer.buyer_name,
            value: buyer.qty,
            hint: `${pcs(buyer.minutes)} min · ${pcs(buyer.orders)} order lines`,
          }))}
          format={(value) => `${compact(value)} pcs`}
        />
      ) : (
        <p className="text-sm text-muted-foreground">No orders yet this year.</p>
      )}
    </Panel>
  )
}

// ------------------------------------------------------------ shipped by floor, and the promise

function FactoryShipmentsPanel({ data }: { data: ProductionDashboardData }) {
  const total = data.factory_shipments.reduce((sum, row) => sum + row.qty, 0)

  return (
    <Panel
      title="Shipped by factory"
      subtitle={`Pieces out of each floor this year, to ${shortMonth(data.month)} ${data.month.slice(0, 4)}.`}
    >
      {data.factory_shipments.length > 0 ? (
        <>
          <RankedBars
            rows={data.factory_shipments.map((row) => ({
              key: row.factory,
              label: row.factory.replace(/:$/, ""),
              value: row.qty,
              hint: `${((row.qty / total) * 100).toFixed(1)}% of the group, last shipped ${shortMonth(`${row.last_month}-01`)}`,
            }))}
            format={(value) => `${compact(value)} pcs`}
          />
          <p className="mt-4 border-t border-border pt-3 text-sm">
            <span className="font-semibold tabular-nums">{pcs(total)}</span>{" "}
            <span className="text-muted-foreground">pieces shipped in all</span>
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          The schedule's factory-wise shipment table has nothing for this year yet.
        </p>
      )}
    </Panel>
  )
}

function BookingPromisePanel({ data }: { data: ProductionDashboardData }) {
  const rows = data.booking_promise

  return (
    <Panel
      title="Against the year's pre-booking"
      subtitle="What each buyer held machine time for in January, against what they have confirmed since — under every brand that pre-booking covers. Both companies."
    >
      {rows.length > 0 ? (
        <DataTable
          head={
            <tr className="border-b border-border">
              <th className="py-2 pr-3 font-medium">Buyer</th>
              <th className="py-2 pr-3 text-right font-medium">Pre-booked</th>
              <th className="py-2 pr-3 text-right font-medium">Confirmed</th>
              <th className="py-2 font-medium">Filled</th>
            </tr>
          }
        >
          {rows.map((row) => (
            <tr key={row.buyer} className="border-b border-border/60 last:border-0">
              <td className="py-2 pr-3 font-medium">{row.buyer}</td>
              <td className="py-2 pr-3 text-right">{row.pre_booked > 0 ? compact(row.pre_booked) : "—"}</td>
              <td className="py-2 pr-3 text-right">{compact(row.confirmed)}</td>
              <td className="py-2">
                {row.filled_pct === null ? (
                  <span className="text-xs text-muted-foreground">No time was held for these</span>
                ) : (
                  <div className="flex items-center gap-2">
                    <ShareMeter
                      value={Math.min(row.filled_pct, 100)}
                      display={row.filled_pct}
                      label={`${row.buyer} pre-booking filled`}
                    />
                    {row.filled_pct > 100 ? (
                      <span className="text-xs text-muted-foreground">past it</span>
                    ) : null}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <p className="text-sm text-muted-foreground">
          The comparison sheet holds no pre-booking for this year.
        </p>
      )}
      {rows.some((row) => row.balance > 0) ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {rows
            .filter((row) => row.balance > 0)
            .map((row) => `${row.buyer}: ${compact(row.balance)} pcs still to place`)
            .join(" · ")}
        </p>
      ) : null}
    </Panel>
  )
}

// ------------------------------------------------------------ machines and sampling

function MachinesPanel({ data }: { data: ProductionDashboardData }) {
  const totals = useMemo(
    () =>
      data.machines.reduce(
        (sum, unit) => ({
          production: sum.production + unit.production,
          sample: sum.sample + unit.sample,
          total: sum.total + unit.total,
        }),
        { production: 0, sample: 0, total: 0 }
      ),
    [data.machines]
  )
  const rows = [
    ...data.machines.map((unit) => ({ ...unit, name: UNIT_NAMES[unit.unit_code] ?? unit.unit_name })),
    { unit_code: "ALL", name: "All factories", ...totals },
  ]
  const costing = data.costing_minutes

  return (
    <Panel
      title="Machines"
      subtitle="Production machines give the capacity above; sample machines knit sampling, development and costing."
    >
      {data.machines.length === 0 ? (
        <p className="text-sm text-muted-foreground">No machines are recorded.</p>
      ) : (
        <DataTable
          head={
            <tr className="border-b border-border">
              <th className="py-2 pr-3 font-medium">Factory</th>
              <th className="py-2 pr-3 text-right font-medium">Production</th>
              <th className="py-2 pr-3 text-right font-medium">Sample</th>
              <th className="py-2 pr-3 text-right font-medium">Total</th>
              <th className="py-2 font-medium">In production</th>
            </tr>
          }
        >
          {rows.map((row) => {
            const share = row.total > 0 ? (row.production / row.total) * 100 : 0
            return (
              <tr
                key={row.unit_code}
                className={cn("border-b border-border/60", row.unit_code === "ALL" && "font-semibold")}
              >
                <td className="py-2 pr-3 whitespace-nowrap">{row.name}</td>
                <td className="py-2 pr-3 text-right">{pcs(row.production)}</td>
                <td className="py-2 pr-3 text-right">{pcs(row.sample)}</td>
                <td className="py-2 pr-3 text-right">{pcs(row.total)}</td>
                <td className="py-2">
                  <ShareMeter value={share} label={`${row.name} machines in production`} />
                </td>
              </tr>
            )
          })}
        </DataTable>
      )}

      <div className="mt-4 rounded-lg border border-border/70 p-3">
        <p className="text-xs text-muted-foreground">
          Sample / costing minutes on {monthLabel(data.month)} order lines
        </p>
        <p className="mt-1 text-2xl font-semibold tracking-tight">{pcs(costing.minutes)} min</p>
        <p className="text-xs text-muted-foreground">
          {pcs(costing.lines_with_costing)} of {pcs(costing.lines)} lines carry a costing minute
        </p>
      </div>
    </Panel>
  )
}

// ------------------------------------------------------------ minutes by month

function MinutesPanel({ data }: { data: ProductionDashboardData }) {
  const [byGauge, setByGauge] = useState(true)
  // A gauge nobody booked all year would be a column of dashes.
  const gaugeCodes = data.month_by_gauge.codes.filter((code) =>
    data.month_by_gauge.months.some((row) => (row.gauges[code]?.minutes ?? 0) > 0)
  )
  const groupCodes = data.groups.map((group) => group.group_code)
  const columns = byGauge ? gaugeCodes : groupCodes

  return (
    <Panel
      title={`Minutes by month, ${data.month.slice(0, 4)}`}
      subtitle="Booked minutes and the average minutes per piece, orders and pre-bookings not cancelled."
      action={
        <div role="group" aria-label="Break down by" className="inline-flex rounded-md border border-input p-0.5">
          {[
            { label: "Gauge", value: true },
            { label: "Gauge group", value: false },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              aria-pressed={byGauge === option.value}
              onClick={() => setByGauge(option.value)}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                byGauge === option.value ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th rowSpan={2} className="border-b border-border py-2 pr-3 text-left font-medium">
                Month
              </th>
              {columns.map((code) => (
                <th key={code} colSpan={2} className="px-3 pt-2 text-center font-medium">
                  {byGauge ? code : groupName(data, code)}
                </th>
              ))}
              {byGauge ? null : (
                <th colSpan={3} className="pt-2 pl-3 text-center font-medium">
                  All gauges
                </th>
              )}
            </tr>
            <tr className="border-b border-border">
              {columns.map((code) => (
                <HeaderPair key={code} />
              ))}
              {byGauge ? null : (
                <>
                  <th className="py-1.5 pl-3 text-right font-normal">Minutes</th>
                  <th className="py-1.5 pl-3 text-right font-normal">Pcs</th>
                  <th className="py-1.5 pl-3 text-right font-normal">Avg</th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {byGauge
              ? data.month_by_gauge.months.map((row) => (
                  <tr
                    key={row.month}
                    className={cn("border-b border-border/60", row.month === data.month && "bg-muted/60 font-medium")}
                    aria-current={row.month === data.month ? "true" : undefined}
                  >
                    <td className="py-2 pr-3 whitespace-nowrap">{monthLabel(row.month)}</td>
                    {gaugeCodes.map((code) => (
                      <Cells key={code} cell={row.gauges[code]} />
                    ))}
                  </tr>
                ))
              : data.month_by_group.map((row) => (
                  <tr
                    key={row.month}
                    className={cn("border-b border-border/60", row.month === data.month && "bg-muted/60 font-medium")}
                    aria-current={row.month === data.month ? "true" : undefined}
                  >
                    <td className="py-2 pr-3 whitespace-nowrap">{monthLabel(row.month)}</td>
                    {groupCodes.map((code) => (
                      <Cells key={code} cell={row.groups[code]} />
                    ))}
                    <td className="py-2 pl-3 text-right">{row.minutes > 0 ? pcs(row.minutes) : dash}</td>
                    <td className="py-2 pl-3 text-right">{row.qty > 0 ? pcs(row.qty) : dash}</td>
                    <td className="py-2 pl-3 text-right">{row.avg_minutes ?? dash}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Worked out from the order rows themselves. Where a TTL MIN cell in the schedule disagrees with quantity ×
        costing minutes, the import lists that row rather than carrying the cell.
      </p>
    </Panel>
  )
}

function HeaderPair() {
  return (
    <>
      <th className="py-1.5 pl-3 text-right font-normal">Minutes</th>
      <th className="py-1.5 pr-3 pl-2 text-right font-normal">Avg</th>
    </>
  )
}

function Cells({ cell }: { cell?: { minutes: number; avg_minutes: number | null } }) {
  return (
    <>
      <td className="py-2 pl-3 text-right">{cell && cell.minutes > 0 ? pcs(cell.minutes) : dash}</td>
      <td className="py-2 pr-3 pl-2 text-right text-muted-foreground">{cell?.avg_minutes ?? dash}</td>
    </>
  )
}
