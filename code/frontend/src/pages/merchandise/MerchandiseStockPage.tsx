import { Boxes, PackageSearch } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { cn } from "@/lib/utils"
import { useGetStockLotsQuery, type StockLotRow } from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import { poNumbersOf } from "@/lib/po-search"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * What is on the shelf, read from merchandising's side.
 *
 * Yarn and the store have their own screens, with their own department's
 * actions beside the numbers — inspecting a lot, issuing it, chasing a
 * delivery. A merchandiser is asking something simpler and has no business
 * doing any of that: has my order's yarn landed, and how much of it is still
 * free.
 *
 * Same rows, same ledger. Nothing here can change a quantity, and there is no
 * button that pretends otherwise.
 */

export function MerchandiseStockPage({ category }: { category: "Yarn" | "Accessory" }) {
  const [filter, setFilter] = useState("In stock")
  const [search, setSearch] = useState("")

  const lots = useGetStockLotsQuery({ category })
  const all = useMemo(() => lots.data ?? [], [lots.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((row) => {
      if (filter === "In stock" && row.qty_on_hand <= 0) return false
      if (filter === "Free to use" && row.qty_available <= 0) return false
      if (filter === "Claimed" && row.qty_reserved <= 0) return false
      if (filter === "Below reorder" && !row.below_reorder) return false

      if (!query) return true

      return [row.lot_no, row.material_code, row.material_name, row.supplier, row.composition, ...poNumbersOf(row)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const totals = useMemo(
    () => ({
      lots: rows.length,
      onHand: rows.reduce((sum, row) => sum + row.qty_on_hand, 0),
      available: rows.reduce((sum, row) => sum + row.qty_available, 0),
      reserved: rows.reduce((sum, row) => sum + row.qty_reserved, 0),
    }),
    [rows]
  )

  const columns: DataTableColumn<StockLotRow>[] = [
    {
      key: "material_name",
      header: category === "Yarn" ? "Yarn" : "Item",
      value: (row) => row.material_name ?? "",
      render: (row) => (
        <div>
          <p className="font-medium">{row.material_name ?? dash}</p>
          <p className="text-xs text-muted-foreground">
            {[row.material_code, row.composition, row.count_or_spec].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    {
      key: "lot_no",
      header: "Lot",
      value: (row) => row.lot_no ?? "",
      render: (row) => (
        // The ledger says where every one of these figures came from.
        <Link
          to={`/production/ledger?lot=${row.stock_item_id}`}
          className="hover:underline"
          title="Where this lot's quantities came from"
        >
          {row.lot_no ?? `#${row.stock_item_id}`}
        </Link>
      ),
    },
    { key: "location", header: "Where", render: (row) => row.location ?? dash },
    { key: "supplier", header: "From", render: (row) => row.supplier ?? dash },
    {
      key: "qty_on_hand",
      header: "On hand",
      className: "text-right",
      value: (row) => row.qty_on_hand,
      render: (row) => <span className="tabular-nums">{qty(row.qty_on_hand)}</span>,
    },
    {
      key: "qty_reserved",
      header: "Claimed",
      className: "text-right",
      value: (row) => row.qty_reserved,
      render: (row) =>
        row.qty_reserved > 0 ? (
          <span
            className="tabular-nums text-sky-600"
            title="Another order has already claimed this; a floor sent to collect it comes back empty-handed."
          >
            {qty(row.qty_reserved)}
          </span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
    {
      key: "qty_available",
      header: "Free",
      className: "text-right",
      value: (row) => row.qty_available,
      render: (row) => (
        <span className={cn("font-semibold tabular-nums", row.below_reorder && "text-amber-600")}>
          {qty(row.qty_available, row.uom)}
        </span>
      ),
    },
    {
      key: "last_movement_at",
      header: "Last moved",
      value: (row) => row.last_movement_at ?? "",
      render: (row) => shortDate(row.last_movement_at),
    },
  ]

  if (lots.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={category === "Yarn" ? "Yarn inventory" : "Store inventory"} />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={category === "Yarn" ? "Yarn inventory" : "Store inventory"}
        description="What the shelf holds, derived from the stock movements. Read-only from here — the store owns what happens to it."
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Lots" value={String(totals.lots)} icon={Boxes} />
        <MetricCard label="On hand" value={qty(totals.onHand)} />
        <MetricCard label="Claimed by orders" value={qty(totals.reserved)} icon={PackageSearch} />
        <MetricCard label="Free" value={qty(totals.available)} tone="success" />
      </div>

      <SearchFilterBar
        filters={["In stock", "Free to use", "Claimed", "Below reorder", "Everything"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, lot, code, name or supplier"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {lots.error ? (
        <EmptyState
          title="The shelf could not be read"
          description={messageOf(lots.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "In stock" ? "Nothing is on the shelf" : "No lot matches that"}
          description="A lot appears here once it has been inspected and accepted — arriving alone does not put it on the shelf."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}
    </div>
  )
}
