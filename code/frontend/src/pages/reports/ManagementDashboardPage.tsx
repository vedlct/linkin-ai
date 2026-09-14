import {
  AlertTriangle,
  BadgeCheck,
  Banknote,
  CalendarClock,
  ClipboardList,
  FileWarning,
  Gauge,
  PackageSearch,
  Scale,
  ShieldAlert,
  Wallet,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { Link } from "react-router"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { useGetManagementDashboardQuery } from "@/services/linkin-api"

import { messageOf, pcs, reportMoney } from "./report-format"

/**
 * What management is looking at when it opens the system.
 *
 * One view, `vw_dashboard_metrics`, computes every figure here for the acting
 * company. The screen's whole job is to decide which of them is alarming: a
 * count that should be zero is coloured when it is not, and the rest are shown
 * plainly. Nothing here is a total assembled in the browser, so the number on
 * this screen and the number on the report behind it cannot drift apart.
 */

type Tile = {
  label: string
  value: string
  /** Zero is the healthy answer for these, so anything above it is coloured. */
  alarming?: boolean
  icon?: LucideIcon
  to?: string
}

export function ManagementDashboardPage() {
  const dashboard = useGetManagementDashboardQuery(undefined)
  const figures = dashboard.data

  if (dashboard.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Management dashboard" />
        <LoadingState />
      </div>
    )
  }

  if (dashboard.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Management dashboard" />
        <EmptyState
          title="The figures could not be read"
          description={messageOf(dashboard.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const order: Tile[] = [
    {
      label: "Live orders",
      value: pcs(figures?.active_orders ?? 0),
      icon: ClipboardList,
      to: "/management/po-tracker",
    },
    {
      label: "Past their delivery date",
      value: pcs(figures?.overdue_orders ?? 0),
      alarming: (figures?.overdue_orders ?? 0) > 0,
      icon: AlertTriangle,
      to: "/management/po-tracker",
    },
    {
      label: "Confirmed quantity",
      value: `${pcs(figures?.total_confirmed_qty ?? 0)} pcs`,
      icon: Scale,
      to: "/management/month-wise-confirmed-qty",
    },
    {
      label: "Orders awaiting review",
      value: pcs(figures?.orders_awaiting_review ?? 0),
      alarming: (figures?.orders_awaiting_review ?? 0) > 0,
      icon: FileWarning,
      to: "/merchandise",
    },
  ]

  const money: Tile[] = [
    {
      label: "Budget left",
      value: reportMoney(figures?.budget_remaining_usd ?? 0, "USD"),
      icon: Wallet,
      to: "/budget/ceilings",
    },
    {
      label: "Ceilings exhausted",
      value: pcs(figures?.budgets_exhausted ?? 0),
      alarming: (figures?.budgets_exhausted ?? 0) > 0,
      icon: ShieldAlert,
      to: "/budget/ceilings",
    },
    {
      label: "Invoices awaiting approval",
      value: pcs(figures?.pis_awaiting_approval ?? 0),
      alarming: (figures?.pis_awaiting_approval ?? 0) > 0,
      icon: BadgeCheck,
      to: "/budget/approvals",
    },
    {
      label: "Payments pending",
      value: pcs(figures?.payments_pending ?? 0),
      icon: Banknote,
      to: "/commercial/payments",
    },
    {
      label: "LCs expiring soon",
      value: pcs(figures?.lcs_expiring_soon ?? 0),
      alarming: (figures?.lcs_expiring_soon ?? 0) > 0,
      icon: CalendarClock,
      to: "/commercial/letters-of-credit",
    },
  ]

  const floor: Tile[] = [
    {
      label: "Requirements not covered",
      value: pcs(figures?.requirements_uncovered ?? 0),
      alarming: (figures?.requirements_uncovered ?? 0) > 0,
      icon: PackageSearch,
      to: "/sourcing/requirements",
    },
    {
      label: "Months overbooked",
      value: pcs(figures?.capacity_months_overbooked ?? 0),
      alarming: (figures?.capacity_months_overbooked ?? 0) > 0,
      icon: Gauge,
      to: "/capacity/planning",
    },
    {
      label: "Stock items below their level",
      value: pcs(figures?.low_stock_items ?? 0),
      alarming: (figures?.low_stock_items ?? 0) > 0,
      icon: PackageSearch,
    },
    {
      label: "Samples with the buyer",
      value: pcs(figures?.samples_with_buyer ?? 0),
      icon: ClipboardList,
      to: "/sample/status-board",
    },
  ]

  return (
    <div className="space-y-8">
      <PageHeader
        title="Management dashboard"
        description="Every figure here is read from the same view the reports are built on, for the company you are acting as."
      />

      <TileSection title="Orders" tiles={order} />
      <TileSection title="Money" tiles={money} />
      <TileSection title="Materials, capacity and samples" tiles={floor} />
    </div>
  )
}

function TileSection({ title, tiles }: { title: string; tiles: Tile[] }) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {tiles.map((tile) => {
          const card = (
            <MetricCard
              label={tile.label}
              value={tile.value}
              icon={tile.icon}
              tone={tile.alarming ? "warning" : "default"}
            />
          )

          return tile.to ? (
            <Link
              key={tile.label}
              to={tile.to}
              className="rounded-xl transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {card}
            </Link>
          ) : (
            <div key={tile.label}>{card}</div>
          )
        })}
      </div>
    </section>
  )
}
