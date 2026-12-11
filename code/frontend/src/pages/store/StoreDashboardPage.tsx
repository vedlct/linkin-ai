import {
  AlertTriangle,
  Boxes,
  ClipboardList,
  FileSearch,
  PackageSearch,
  Truck,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { Link } from "react-router"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { OrdersWaitingForMe } from "@/components/shared/orders-waiting-for-me"
import { PageHeader } from "@/components/shared/page-header"
import { useGetStoreDashboardQuery } from "@/services/linkin-api"

import { messageOf, qty } from "./store-format"

/**
 * What the store should do today.
 *
 * Two counts matter more than the rest and are coloured when they are not zero:
 * deliveries nobody has checked, and floors waiting past the day they said they
 * needed the goods. Everything else on this screen is context.
 */

type Tile = {
  label: string
  value: string
  alarming?: boolean
  icon?: LucideIcon
  to?: string
}

export function StoreDashboardPage() {
  const dashboard = useGetStoreDashboardQuery(undefined)
  const figures = dashboard.data

  if (dashboard.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Store" />
        <LoadingState />
      </div>
    )
  }

  if (dashboard.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Store" />
        <EmptyState
          title="The figures could not be read"
          description={messageOf(dashboard.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const arriving: Tile[] = [
    {
      label: "Deliveries to check",
      value: String(figures?.receipts_awaiting_inspection ?? 0),
      alarming: (figures?.receipts_awaiting_inspection ?? 0) > 0,
      icon: FileSearch,
      to: "/store/inspection",
    },
    {
      label: "Items still undecided",
      value: String(figures?.lines_awaiting_inspection ?? 0),
      alarming: (figures?.lines_awaiting_inspection ?? 0) > 0,
      icon: PackageSearch,
      to: "/store/inspection",
    },
    {
      label: "Items rejected",
      value: String(figures?.rejected_lines ?? 0),
      icon: AlertTriangle,
      to: "/store/reports",
    },
    {
      label: "Orders tracked",
      value: String(figures?.orders_tracked ?? 0),
      icon: ClipboardList,
      to: "/store/po-list",
    },
  ]

  const asking: Tile[] = [
    {
      label: "Requests waiting",
      value: String(figures?.requisitions_pending ?? 0),
      alarming: (figures?.requisitions_pending ?? 0) > 0,
      icon: ClipboardList,
      to: "/store/requisitions",
    },
    {
      label: "Part sent",
      value: String(figures?.requisitions_part_issued ?? 0),
      icon: Truck,
      to: "/store/requisitions",
    },
    {
      label: "Past the day they were needed",
      value: String(figures?.requisitions_overdue ?? 0),
      alarming: (figures?.requisitions_overdue ?? 0) > 0,
      icon: AlertTriangle,
      to: "/store/requisitions",
    },
  ]

  const shelf: Tile[] = [
    {
      label: "Lots on the shelf",
      value: String(figures?.stock_lines ?? 0),
      icon: Boxes,
      to: "/store/inventory",
    },
    { label: "On hand", value: qty(figures?.stock_qty ?? 0) },
    {
      label: "Free to issue",
      value: qty(figures?.available_qty ?? 0),
      to: "/store/inventory",
    },
  ]

  return (
    <div className="space-y-8">
      <PageHeader
        title="Store"
        description="Accessories and trims: what arrived, what has been checked, and what the floors are waiting for."
      />
      <OrdersWaitingForMe />

      <TileSection title="Arriving" tiles={arriving} />
      <TileSection title="What the floors want" tiles={asking} />
      <TileSection title="On the shelf" tiles={shelf} />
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
