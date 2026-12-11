import { ArrowDownLeft, ArrowUpRight, Lock, ScrollText } from "lucide-react"
import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetLotHistoryQuery,
  useGetStockMovementsQuery,
  type StockMovementRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * The stock ledger.
 *
 * Every balance in the system is the sum of these entries, so this is the only
 * screen that can say why a figure looks wrong. It is read-only and there is no
 * button anywhere on it that writes: a ledger an application can edit is not a
 * ledger, and a mistake is undone by a reversing entry rather than by changing
 * the original.
 *
 * Opening a lot shows its whole story oldest-first with the balance after each
 * entry — which is the one context where "the balance after this" means
 * anything, and the check that the ledger and the shelf agree.
 */

const directionTone: Record<string, string> = {
  in: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  out: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  held: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
}

/** What the document behind an entry is called in words. */
const sourceLabels: Record<string, string> = {
  yarn_delivery_batches: "Yarn lot inspected",
  store_accessory_receipts: "Accessories delivery",
  yarn_issues: "Issued to the floor",
  store_issues: "Issued to the floor",
}

function when(value: string | null) {
  if (!value) return dash

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) return value

  return parsed.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function StockLedgerPage() {
  const [params, setParams] = useSearchParams()
  const openLot = params.get("lot") ? Number(params.get("lot")) : null

  const [filter, setFilter] = useState("Everything")
  const [search, setSearch] = useState("")

  const movements = useGetStockMovementsQuery({
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(filter === "In" ? { movementType: "receipt" } : {}),
    ...(filter === "Out" ? { movementType: "issue" } : {}),
    ...(filter === "Adjustments" ? { movementType: "adjustment" } : {}),
  })

  const history = useGetLotHistoryQuery(openLot as number, { skip: openLot === null })

  const rows = useMemo(() => movements.data ?? [], [movements.data])

  const totals = useMemo(
    () => ({
      entries: rows.length,
      inward: rows.filter((row) => row.direction === "in").reduce((sum, row) => sum + row.quantity, 0),
      outward: rows
        .filter((row) => row.direction === "out")
        .reduce((sum, row) => sum + row.quantity, 0),
      reversals: rows.filter((row) => row.reverses_movement_id !== null).length,
    }),
    [rows]
  )

  const columns: DataTableColumn<StockMovementRow>[] = [
    {
      key: "moved_at",
      header: "When",
      value: (row) => row.moved_at ?? "",
      render: (row) => (
        <div>
          <p className="text-xs">{when(row.moved_at)}</p>
          <p className="text-xs text-muted-foreground">{row.moved_by ?? dash}</p>
        </div>
      ),
    },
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
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ lot: String(row.stock_item_id) })}
          className={cn(
            "text-left hover:underline",
            row.stock_item_id === openLot && "font-medium text-primary underline"
          )}
        >
          {row.lot_no ?? `#${row.stock_item_id}`}
        </button>
      ),
    },
    { key: "location", header: "Where", render: (row) => row.location ?? dash },
    {
      key: "movement_type",
      header: "What happened",
      render: (row) => (
        <div className="space-y-1">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              directionTone[row.direction]
            )}
          >
            {row.movement_type}
          </span>
          <p className="text-[11px] text-muted-foreground">
            {sourceLabels[row.source_table ?? ""] ?? row.source_table ?? dash}
          </p>
        </div>
      ),
    },
    {
      key: "signed_qty",
      header: "Quantity",
      className: "text-right",
      value: (row) => row.signed_qty,
      render: (row) => (
        <span
          className={cn(
            "font-medium tabular-nums",
            row.direction === "in" && "text-emerald-600",
            row.direction === "out" && "text-rose-600"
          )}
        >
          {row.direction === "out" ? "−" : row.direction === "in" ? "+" : ""}
          {qty(Math.abs(row.quantity))}
        </span>
      ),
    },
    {
      key: "po_number",
      header: "Against",
      render: (row) => row.po_number ?? dash,
    },
    {
      key: "reverses_movement_id",
      header: "",
      sortable: false,
      render: (row) =>
        row.reverses_movement_id !== null ? (
          <span
            className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
            title={`Reverses entry #${row.reverses_movement_id}`}
          >
            reversal
          </span>
        ) : null,
    },
  ]

  if (movements.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Stock ledger" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stock ledger"
        description="Every balance in the system is the sum of these entries. Nothing on this screen writes to it."
        actions={
          <ReportExportButtons
            reportTitle="Stock Ledger"
            tables={[
              {
                title: "Stock Ledger",
                columns: [
                  "When",
                  "By",
                  "Item",
                  "Code",
                  "Lot",
                  "Location",
                  "Movement",
                  "Direction",
                  "Quantity",
                  "Signed",
                  "Order",
                  "Source",
                  "Source id",
                  "Reverses",
                  "Note",
                ],
                rows: rows.map((row) => [
                  row.moved_at,
                  row.moved_by,
                  row.material_name,
                  row.material_code,
                  row.lot_no,
                  row.location,
                  row.movement_type,
                  row.direction,
                  row.quantity,
                  row.signed_qty,
                  row.po_number,
                  row.source_table,
                  row.source_id,
                  row.reverses_movement_id,
                  row.remarks,
                ]),
              },
            ]}
          />
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Entries" value={String(totals.entries)} icon={ScrollText} />
        <MetricCard label="In" value={qty(totals.inward)} icon={ArrowDownLeft} tone="success" />
        <MetricCard label="Out" value={qty(totals.outward)} icon={ArrowUpRight} />
        <MetricCard
          label="Reversals"
          value={String(totals.reversals)}
          icon={Lock}
          tone={totals.reversals > 0 ? "warning" : "default"}
        />
      </div>

      <SearchFilterBar
        filters={["Everything", "In", "Out", "Adjustments"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, lot, item code or name"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {movements.error ? (
        <EmptyState
          title="The ledger could not be read"
          description={messageOf(movements.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has moved"
          description="An entry appears here the moment stock is received or issued — written by the procedure that did it, never by hand."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      {openLot !== null && history.data ? (
        <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                {history.data.lot_no ?? `Lot #${history.data.stock_item_id}`} ·{" "}
                {history.data.material_name ?? dash}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {history.data.location ?? dash} · on hand{" "}
                <span className="font-medium tabular-nums">{qty(history.data.qty_on_hand)}</span>,
                claimed <span className="tabular-nums">{qty(history.data.qty_reserved)}</span>,
                free <span className="tabular-nums">{qty(history.data.qty_available)}</span>
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                params.delete("lot")
                setParams(params)
              }}
            >
              Close
            </Button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border/60">
                  <th className="p-2">When</th>
                  <th className="p-2">What happened</th>
                  <th className="p-2">Against</th>
                  <th className="p-2 text-right">Quantity</th>
                  <th className="p-2 text-right">Balance after</th>
                  <th className="p-2">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {history.data.movements.map((entry) => (
                  <tr key={entry.id}>
                    <td className="p-2 text-xs">{when(entry.moved_at)}</td>
                    <td className="p-2">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
                          directionTone[entry.direction]
                        )}
                      >
                        {entry.movement_type}
                      </span>
                      {entry.reverses_movement_id !== null ? (
                        <span className="ml-2 text-[11px] text-amber-600">
                          reverses #{entry.reverses_movement_id}
                        </span>
                      ) : null}
                    </td>
                    <td className="p-2">{entry.po_number ?? dash}</td>
                    <td
                      className={cn(
                        "p-2 text-right tabular-nums",
                        entry.direction === "in" && "text-emerald-600",
                        entry.direction === "out" && "text-rose-600"
                      )}
                    >
                      {entry.direction === "out" ? "−" : entry.direction === "in" ? "+" : ""}
                      {qty(Math.abs(entry.quantity))}
                    </td>
                    <td className="p-2 text-right font-medium tabular-nums">
                      {qty(entry.balance_after)}
                    </td>
                    <td className="p-2 text-xs text-muted-foreground">{entry.moved_by ?? dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {history.data.movements.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              The balance after the last entry is what the shelf holds. If the two ever disagree,
              one of them is lying — and it is not the ledger.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing has moved on this lot.</p>
          )}
        </section>
      ) : null}
    </div>
  )
}
