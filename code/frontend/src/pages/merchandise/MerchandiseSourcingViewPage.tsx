import { AlertTriangle, Package, Truck } from "lucide-react"
import { useMemo, useState } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { cn } from "@/lib/utils"
import { useGetSourcingOrdersQuery, type SourcingOrderRow } from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"
import { orderTone } from "../yarn/yarn-format"

/**
 * Has anybody bought what my order needs?
 *
 * The yarn and store modules own placing these orders and chasing them. This
 * screen answers the merchandiser's question instead, which is a different one:
 * the goods have to be here before the garments can be made, and the person who
 * promised the buyer a delivery date needs to know whether that is still true.
 *
 * The arrival date is read against the order's own delivery date rather than
 * against today — a yarn order landing three weeks late matters enormously if
 * the garments ship next month and not at all if they ship in June.
 */

/** How the expected arrival reads against what the buyer was promised. */
function urgency(row: SourcingOrderRow): { label: string; tone: string } | null {
  if (row.pending_qty <= 0) return null

  if (row.is_overdue) {
    return {
      label: "Late",
      tone: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    }
  }

  if (!row.expected_arrival || !row.order_delivery_date) return null

  const arrival = new Date(row.expected_arrival).getTime()
  const ship = new Date(row.order_delivery_date).getTime()

  if (Number.isNaN(arrival) || Number.isNaN(ship)) return null

  const daysOfSlack = Math.round((ship - arrival) / 86_400_000)

  if (daysOfSlack < 0) {
    return {
      label: "After the ship date",
      tone: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    }
  }

  // Knitting, linking, finishing and packing between the yarn landing and the
  // container leaving. A month is tight; a fortnight is not enough.
  if (daysOfSlack < 30) {
    return {
      label: `${daysOfSlack}d before shipping`,
      tone: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
    }
  }

  return null
}

export function MerchandiseSourcingViewPage() {
  const [filter, setFilter] = useState("Still coming")
  const [search, setSearch] = useState("")

  const orders = useGetSourcingOrdersQuery(undefined)
  const all = useMemo(() => orders.data ?? [], [orders.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((row) => {
      if (filter === "Still coming" && row.pending_qty <= 0) return false
      if (filter === "Late" && !row.is_overdue) return false
      if (filter === "Tight" && urgency(row) === null) return false

      if (!query) return true

      return [row.order_no, row.po_number, row.buyer, row.style_no, row.item_name, row.supplier]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const totals = useMemo(
    () => ({
      orders: all.filter((row) => row.pending_qty > 0).length,
      late: all.filter((row) => row.is_overdue).length,
      tight: all.filter((row) => urgency(row) !== null).length,
      pending: all.reduce((sum, row) => sum + row.pending_qty, 0),
    }),
    [all]
  )

  const columns: DataTableColumn<SourcingOrderRow>[] = [
    {
      key: "po_number",
      header: "Order",
      value: (row) => row.po_number ?? "",
      render: (row) => (
        <div>
          <p className="font-medium">{row.po_number ?? dash}</p>
          <p className="text-xs text-muted-foreground">
            {[row.buyer, row.style_no].filter(Boolean).join(" · ") || dash}
          </p>
        </div>
      ),
    },
    {
      key: "item_name",
      header: "What was bought",
      render: (row) => (
        <div>
          <p>{row.item_name ?? dash}</p>
          <p className="text-xs text-muted-foreground">
            {[row.item_category, row.material].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    {
      key: "supplier",
      header: "From",
      render: (row) => (
        <div>
          <p>{row.supplier ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.supplier_country ?? ""}</p>
        </div>
      ),
    },
    {
      key: "ordered_qty",
      header: "Ordered",
      className: "text-right",
      value: (row) => row.ordered_qty,
      render: (row) => <span className="tabular-nums">{qty(row.ordered_qty, row.uom)}</span>,
    },
    {
      key: "received_qty",
      header: "In",
      className: "text-right",
      value: (row) => row.received_qty,
      render: (row) => (
        <span className="font-medium tabular-nums">{qty(row.received_qty)}</span>
      ),
    },
    {
      key: "pending_qty",
      header: "Still out",
      className: "text-right",
      value: (row) => row.pending_qty,
      render: (row) =>
        row.pending_qty > 0 ? (
          <span className="tabular-nums text-amber-600">{qty(row.pending_qty)}</span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
    {
      key: "expected_arrival",
      header: "Expected",
      value: (row) => row.expected_arrival ?? "",
      render: (row) => {
        const flag = urgency(row)

        return (
          <div className="space-y-1">
            <p className="text-xs">{shortDate(row.expected_arrival)}</p>
            {flag ? (
              <span
                className={cn(
                  "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
                  flag.tone
                )}
                title={
                  row.order_delivery_date
                    ? `The garments ship on ${shortDate(row.order_delivery_date)}.`
                    : undefined
                }
              >
                {flag.label}
              </span>
            ) : null}
          </div>
        )
      },
    },
    {
      key: "order_delivery_date",
      header: "Ships",
      value: (row) => row.order_delivery_date ?? "",
      render: (row) => shortDate(row.order_delivery_date),
    },
    {
      key: "state",
      header: "Standing",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            orderTone[row.state]
          )}
        >
          {row.state}
        </span>
      ),
    },
  ]

  if (orders.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="What has been bought" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="What has been bought"
        description="Whether your orders' materials have been bought, and whether they will be here in time to make the garments."
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Still coming" value={String(totals.orders)} icon={Package} />
        <MetricCard label="Still out" value={qty(totals.pending)} icon={Truck} />
        <MetricCard
          label="Tight against the ship date"
          value={String(totals.tight)}
          icon={AlertTriangle}
          tone={totals.tight > 0 ? "warning" : "success"}
        />
        <MetricCard
          label="Late"
          value={String(totals.late)}
          tone={totals.late > 0 ? "danger" : "success"}
        />
      </div>

      <SearchFilterBar
        filters={["Still coming", "Tight", "Late", "Everything"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, order, buyer, style, item or supplier"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {orders.error ? (
        <EmptyState
          title="This could not be read"
          description={messageOf(orders.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={
            filter === "Still coming"
              ? "Everything ordered has arrived"
              : "Nothing matches that"
          }
          description="An order appears here once yarn or the store has bought against one of your orders."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}
    </div>
  )
}
