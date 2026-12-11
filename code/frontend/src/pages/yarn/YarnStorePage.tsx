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
import { useGetYarnInventoryQuery, type YarnInventoryRow } from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import { poNumbersOf } from "@/lib/po-search"

import { dash, kg, messageOf, num, shortDate, text } from "./yarn-format"

/**
 * What is actually on the shelf, lot by lot.
 *
 * Every quantity here is derived from the stock ledger: received less issued
 * less adjusted, with what other orders have already claimed held back. There
 * is no editable balance on this screen and there should not be one — a figure
 * somebody can type is a figure that stops agreeing with the movements behind
 * it, usually a week before anybody notices.
 *
 * Available is the number that matters. On hand includes what is reserved, and
 * a floor sent to collect reserved yarn comes back empty-handed.
 */

const statusTone: Record<string, string> = {
  "In Stock": "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Below Reorder": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  "Out of Stock": "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Reserved: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
}

export function YarnStorePage() {
  const [filter, setFilter] = useState("In stock")
  const [search, setSearch] = useState("")

  const inventory = useGetYarnInventoryQuery(undefined)
  const all = useMemo(() => inventory.data ?? [], [inventory.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((row) => {
      if (filter === "In stock" && num(row, "qty_on_hand") <= 0) return false
      if (filter === "Below reorder" && text(row, "stock_status") !== "Below Reorder") return false
      if (filter === "Reserved" && num(row, "qty_reserved") <= 0) return false

      if (!query) return true

      return [
        text(row, "material_code"),
        text(row, "material_name"),
        text(row, "lot_no"),
        text(row, "colour_name"),
        text(row, "supplier_name"),
        ...poNumbersOf(row),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const totals = useMemo(
    () => ({
      lots: rows.length,
      onHand: rows.reduce((sum, row) => sum + num(row, "qty_on_hand"), 0),
      available: rows.reduce((sum, row) => sum + num(row, "qty_available"), 0),
      reserved: rows.reduce((sum, row) => sum + num(row, "qty_reserved"), 0),
    }),
    [rows]
  )

  const columns: DataTableColumn<YarnInventoryRow>[] = [
    {
      key: "material_name",
      header: "Yarn",
      value: (row) => text(row, "material_name"),
      render: (row) => (
        <div>
          <p className="font-medium">{text(row, "material_name") || dash}</p>
          <p className="text-xs text-muted-foreground">
            {[text(row, "material_code"), text(row, "composition"), text(row, "count_or_spec")]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ),
    },
    {
      key: "lot_no",
      header: "Lot",
      value: (row) => text(row, "lot_no"),
      render: (row) => (
        <div>
          <p>{text(row, "lot_no") || dash}</p>
          <p className="text-xs text-muted-foreground">{text(row, "colour_name")}</p>
        </div>
      ),
    },
    {
      key: "location_code",
      header: "Where",
      value: (row) => text(row, "location_code"),
      render: (row) => text(row, "location_name") || text(row, "location_code") || dash,
    },
    {
      key: "supplier_name",
      header: "Supplier",
      value: (row) => text(row, "supplier_name"),
      render: (row) => (
        <div>
          <p>{text(row, "supplier_name") || dash}</p>
          <p className="text-xs text-muted-foreground">{text(row, "po_number")}</p>
        </div>
      ),
    },
    {
      key: "qty_received",
      header: "In",
      className: "text-right",
      value: (row) => num(row, "qty_received"),
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">
          {kg(num(row, "qty_received"))}
        </span>
      ),
    },
    {
      key: "qty_issued",
      header: "Out",
      className: "text-right",
      value: (row) => num(row, "qty_issued"),
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">{kg(num(row, "qty_issued"))}</span>
      ),
    },
    {
      key: "qty_reserved",
      header: "Claimed",
      className: "text-right",
      value: (row) => num(row, "qty_reserved"),
      render: (row) =>
        num(row, "qty_reserved") > 0 ? (
          <span className="tabular-nums text-sky-600">{kg(num(row, "qty_reserved"))}</span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
    {
      key: "qty_available",
      header: "Free",
      className: "text-right",
      value: (row) => num(row, "qty_available"),
      render: (row) => (
        <span className="font-semibold tabular-nums">
          {kg(num(row, "qty_available"), text(row, "uom_code"))}
        </span>
      ),
    },
    {
      key: "stock_status",
      header: "Standing",
      value: (row) => text(row, "stock_status"),
      render: (row) => {
        const status = text(row, "stock_status") || "In Stock"

        return (
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              statusTone[status] ?? statusTone["In Stock"]
            )}
          >
            {status}
          </span>
        )
      },
    },
    {
      key: "last_movement_at",
      header: "Last moved",
      value: (row) => text(row, "last_movement_at"),
      render: (row) => shortDate(text(row, "last_movement_at") || null),
    },
  ]

  if (inventory.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Yarn store" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Yarn store"
        description="Every figure here is what the stock movements add up to. None of it is typed."
        actions={
          <ReportExportButtons
            reportTitle="Yarn Inventory"
            tables={[
              {
                title: "Yarn Inventory",
                columns: [
                  "Material",
                  "Code",
                  "Composition",
                  "Lot",
                  "Colour",
                  "Location",
                  "Supplier",
                  "PO",
                  "Received",
                  "Issued",
                  "Reserved",
                  "On hand",
                  "Available",
                  "Unit",
                  "Status",
                ],
                rows: rows.map((row) => [
                  text(row, "material_name"),
                  text(row, "material_code"),
                  text(row, "composition"),
                  text(row, "lot_no"),
                  text(row, "colour_name"),
                  text(row, "location_name"),
                  text(row, "supplier_name"),
                  text(row, "po_number"),
                  num(row, "qty_received"),
                  num(row, "qty_issued"),
                  num(row, "qty_reserved"),
                  num(row, "qty_on_hand"),
                  num(row, "qty_available"),
                  text(row, "uom_code"),
                  text(row, "stock_status"),
                ]),
              },
            ]}
          />
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Lots" value={String(totals.lots)} icon={Boxes} />
        <MetricCard label="On hand" value={kg(totals.onHand)} />
        <MetricCard label="Claimed by orders" value={kg(totals.reserved)} icon={PackageSearch} />
        <MetricCard label="Free to issue" value={kg(totals.available)} tone="success" />
      </div>

      <SearchFilterBar
        filters={["In stock", "All lots", "Below reorder", "Reserved"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, yarn, lot, colour or supplier"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {inventory.error ? (
        <EmptyState
          title="The store could not be read"
          description={messageOf(inventory.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "In stock" ? "Nothing is in the store" : "No lot matches that"}
          description="A lot appears here once it has been inspected and accepted — arriving alone does not put it on the shelf."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}
    </div>
  )
}
