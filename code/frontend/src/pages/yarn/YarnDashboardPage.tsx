import {
  AlertTriangle,
  Boxes,
  ClipboardList,
  FileSearch,
  FlaskConical,
  Package,
  PackageSearch,
  Palette,
  Truck,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { Link } from "react-router"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { useGetYarnDashboardQuery } from "@/services/linkin-api"

import { kg, messageOf } from "./yarn-format"

/**
 * What the yarn module opens on.
 *
 * Only the things somebody should do something about today. Two of them stop a
 * floor rather than merely being untidy, and they are coloured accordingly: a
 * lot sitting uninspected is yarn the knitters are waiting for, and a swatch
 * that came back rejected is a lot that must not go up at all.
 */

type Tile = {
  label: string
  value: string
  alarming?: boolean
  icon?: LucideIcon
  to?: string
}

export function YarnDashboardPage() {
  const dashboard = useGetYarnDashboardQuery(undefined)
  const figures = dashboard.data

  if (dashboard.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Yarn" />
        <LoadingState />
      </div>
    )
  }

  if (dashboard.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Yarn" />
        <EmptyState
          title="The figures could not be read"
          description={messageOf(dashboard.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const buying: Tile[] = [
    {
      label: "Requests unanswered",
      value: String(figures?.open_requests ?? 0),
      alarming: (figures?.open_requests ?? 0) > 0,
      icon: ClipboardList,
      to: "/yarn/requisition",
    },
    {
      label: "Short, nothing ordered",
      value: String(figures?.requests_short ?? 0),
      alarming: (figures?.requests_short ?? 0) > 0,
      icon: PackageSearch,
      to: "/yarn/requisition",
    },
    {
      label: "Orders running",
      value: String(figures?.live_orders ?? 0),
      icon: Package,
      to: "/yarn/po-list",
    },
    {
      label: "Orders late",
      value: String(figures?.overdue_orders ?? 0),
      alarming: (figures?.overdue_orders ?? 0) > 0,
      icon: AlertTriangle,
      to: "/yarn/po-list",
    },
  ]

  const arriving: Tile[] = [
    {
      label: "Still to arrive",
      value: kg(figures?.pending_qty ?? 0),
      icon: Truck,
      to: "/yarn/po-list",
    },
    {
      label: "Lots waiting to be inspected",
      value: String(figures?.batches_awaiting_inspection ?? 0),
      alarming: (figures?.batches_awaiting_inspection ?? 0) > 0,
      icon: FileSearch,
      to: "/yarn/inspection",
    },
    {
      label: "Swatches with the buyer",
      value: String(figures?.swatches_with_buyer ?? 0),
      icon: Palette,
      to: "/yarn/swatch-card",
    },
    {
      label: "Shade rejected",
      value: String(figures?.swatches_rejected ?? 0),
      alarming: (figures?.swatches_rejected ?? 0) > 0,
      icon: Palette,
      to: "/yarn/swatch-card",
    },
  ]

  const store: Tile[] = [
    {
      label: "Lots in the store",
      value: String(figures?.stock_lines ?? 0),
      icon: Boxes,
      to: "/yarn/inventory",
    },
    {
      label: "Below their reorder level",
      value: String(figures?.low_stock_lines ?? 0),
      alarming: (figures?.low_stock_lines ?? 0) > 0,
      icon: PackageSearch,
      to: "/yarn/inventory",
    },
    {
      label: "Tests failed",
      value: String(figures?.failed_tests ?? 0),
      alarming: (figures?.failed_tests ?? 0) > 0,
      icon: FlaskConical,
      to: "/yarn/report",
    },
  ]

  return (
    <div className="space-y-8">
      <PageHeader
        title="Yarn"
        description="From “can we cover this order?” to “it is on the machine”."
      />

      <TileSection title="Buying" tiles={buying} />
      <TileSection title="Arriving" tiles={arriving} />
      <TileSection title="In the store" tiles={store} />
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
