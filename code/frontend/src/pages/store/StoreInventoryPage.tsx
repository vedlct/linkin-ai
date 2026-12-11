import { Boxes, PackageSearch } from "lucide-react"
import { useMemo, useState } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { cn } from "@/lib/utils"
import { useGetStoreInventoryQuery, type StoreStockRow } from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import { poNumbersOf } from "@/lib/po-search"

import { dash, messageOf, qty, shortDate } from "./store-format"

/**
 * What the accessories store is holding, lot by lot.
 *
 * Every figure comes from the stock ledger: received less issued, with what
 * other orders have claimed held back. There is no editable balance and there
 * should not be one — a number somebody can type stops agreeing with the
 * movements behind it, usually a week before anybody notices.
 *
 * Free, not on hand, is the figure to read: a floor sent to collect reserved
 * buttons comes back empty-handed.
 */

export function StoreInventoryPage() {
  const [filter, setFilter] = useState("In stock")
  const [search, setSearch] = useState("")

  const inventory = useGetStoreInventoryQuery(undefined)
  const all = useMemo(() => inventory.data ?? [], [inventory.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((row) => {
      if (filter === "In stock" && row.qty_on_hand <= 0) return false
      if (filter === "Below reorder" && !row.below_reorder) return false
      if (filter === "Claimed" && row.qty_reserved <= 0) return false

      if (!query) return true

      return [row.lot_no, row.material_code, row.material_name, row.supplier, ...poNumbersOf(row)]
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
      low: rows.filter((row) => row.below_reorder).length,
    }),
    [rows]
  )

  const columns: DataTableColumn<StoreStockRow>[] = [
    {
      key: "material_name",
      header: "Item",
      value: (row) => row.material_name ?? "",
      render: (row) => (
        <div>
          <p className="font-medium">{row.material_name ?? dash}</p>
          <p className="text-xs text-muted-foreground">
            {[row.material_code, row.category].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    {
      key: "lot_no",
      header: "Lot",
      value: (row) => row.lot_no ?? "",
      render: (row) => row.lot_no ?? dash,
    },
    {
      key: "location_code",
      header: "Where",
      value: (row) => row.location_code ?? "",
      render: (row) => row.location_name ?? row.location_code ?? dash,
    },
    {
      key: "supplier",
      header: "Supplier",
      render: (row) => row.supplier ?? dash,
    },
    {
      key: "qty_received",
      header: "In",
      className: "text-right",
      value: (row) => row.qty_received,
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">{qty(row.qty_received)}</span>
      ),
    },
    {
      key: "qty_issued",
      header: "Out",
      className: "text-right",
      value: (row) => row.qty_issued,
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">{qty(row.qty_issued)}</span>
      ),
    },
    {
      key: "qty_reserved",
      header: "Claimed",
      className: "text-right",
      value: (row) => row.qty_reserved,
      render: (row) =>
        row.qty_reserved > 0 ? (
          <span className="tabular-nums text-sky-600">{qty(row.qty_reserved)}</span>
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
        <span
          className={cn(
            "font-semibold tabular-nums",
            row.below_reorder && "text-amber-600"
          )}
        >
          {qty(row.qty_available, row.uom)}
        </span>
      ),
    },
    {
      key: "reorder_level",
      header: "Reorder at",
      className: "text-right",
      value: (row) => row.reorder_level ?? 0,
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">
          {row.reorder_level === null ? dash : qty(row.reorder_level)}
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

  if (inventory.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Store inventory" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store inventory"
        description="What the shelf holds, derived from the stock movements rather than typed."
        actions={
          <ReportExportButtons
            reportTitle="Store Inventory"
            tables={[
              {
                title: "Store Inventory",
                columns: [
                  "Item",
                  "Code",
                  "Lot",
                  "Location",
                  "Supplier",
                  "Received",
                  "Issued",
                  "Reserved",
                  "On hand",
                  "Available",
                  "Unit",
                  "Reorder level",
                ],
                rows: rows.map((row) => [
                  row.material_name,
                  row.material_code,
                  row.lot_no,
                  row.location_name,
                  row.supplier,
                  row.qty_received,
                  row.qty_issued,
                  row.qty_reserved,
                  row.qty_on_hand,
                  row.qty_available,
                  row.uom,
                  row.reorder_level,
                ]),
              },
            ]}
          />
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Lots" value={String(totals.lots)} icon={Boxes} />
        <MetricCard label="On hand" value={qty(totals.onHand)} />
        <MetricCard label="Free to issue" value={qty(totals.available)} tone="success" />
        <MetricCard
          label="Below reorder"
          value={String(totals.low)}
          icon={PackageSearch}
          tone={totals.low > 0 ? "warning" : "default"}
        />
      </div>

      <SearchFilterBar
        filters={["In stock", "All lots", "Below reorder", "Claimed"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, item, lot or supplier"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {inventory.error ? (
        <EmptyState
          title="The shelf could not be read"
          description={messageOf(inventory.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "In stock" ? "Nothing is on the shelf" : "No lot matches that"}
          description="An item appears here once a delivery line has been inspected and accepted."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}
    </div>
  )
}
