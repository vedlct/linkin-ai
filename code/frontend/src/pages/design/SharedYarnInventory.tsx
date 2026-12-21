import { useState } from "react"

import { Button } from "@/components/ui/button"
import { messageOf } from "../budget/budget-format"
import { HandoverInventorySheet } from "./HandoverInventorySheet"
import { ConsumptionPdfButton } from "./ConsumptionExportButtons"
import { inventoryReportExports } from "./consumption-export"
import { useGetSharedYarnInventoryQuery } from "./consumption-handover-api"
import {
  inventoryForHandover,
  inventorySources,
  inventoryTotal,
} from "./yarn-handover-inventory"
import { sheetNumber } from "./yarn-sheet-format"

export function SharedYarnInventory() {
  const query = useGetSharedYarnInventoryQuery(undefined, {
    pollingInterval: 15000,
    refetchOnFocus: true,
    refetchOnMountOrArgChange: true,
  })
  const [search, setSearch] = useState("")
  const [open, setOpen] = useState<number | null>(null)
  const needle = search.trim().toLowerCase()
  const handovers = (query.data ?? []).filter((row) =>
    [row.po_number, row.snapshot.buyer, row.snapshot.style].some((value) =>
      value?.toLowerCase().includes(needle)
    )
  )

  return (
    <section className="space-y-3">
      <input
        aria-label="Search shared yarn reports"
        placeholder="Search PO, buyer or style"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="w-full max-w-sm rounded-md border border-input bg-card px-3 py-2 text-sm"
      />
      {query.isError && (
        <p role="alert">
          {messageOf(query.error, "The shared reports could not be read.")}
        </p>
      )}
      {!query.isError && !handovers.length && (
        <p className="text-sm text-muted-foreground">
          {query.isLoading
            ? "Loading reports…"
            : "No matching shared yarn reports."}
        </p>
      )}
      {handovers.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[58rem] text-sm">
            <thead className="border-b border-border bg-muted text-left">
              <tr>
                {[
                  "PO",
                  "Buyer",
                  "Style",
                  "Net received",
                  "Balance",
                  "Shared on",
                  "Report",
                ].map((label) => (
                  <th scope="col" key={label} className="px-3 py-2">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            {handovers.map((handover) => {
              const report = inventoryForHandover(handover)
              const lines = inventorySources(handover)
              const units = [...new Set(lines.map((line) => line.unit))]
              const quantities = new Map(
                report.rows.map((line) => [
                  line.source_item_id,
                  inventoryTotal(line.quantities),
                ])
              )
              const summary = units.map((unit) => {
                const group = lines.filter((line) => line.unit === unit)
                const total = group.reduce(
                  (sum, line) =>
                    sum + (quantities.get(line.source_item_id) ?? 0),
                  0
                )
                return {
                  unit,
                  total,
                  balance:
                    total -
                    group.reduce((sum, line) => sum + line.required_qty, 0),
                }
              })
              const showTotals = (key: "total" | "balance") =>
                summary
                  .map((row) => `${sheetNumber(row[key], 5)} ${row.unit}`)
                  .join(" · ") || "—"
              return (
                <tbody
                  key={handover.id}
                  className="border-b border-border last:border-0"
                >
                  <tr>
                    <th scope="row" className="px-3 py-2 text-left">
                      {handover.po_number}
                    </th>
                    <td className="px-3 py-2">
                      {handover.snapshot.buyer || "—"}
                    </td>
                    <td className="px-3 py-2">
                      {handover.snapshot.style || "—"}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {showTotals("total")}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {showTotals("balance")}
                    </td>
                    <td className="px-3 py-2">
                      {handover.shared_at?.slice(0, 10) ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {report.rows.length > 0 && (
                          <ConsumptionPdfButton
                            label="Inventory PDF"
                            build={() =>
                              inventoryReportExports(handover, report)
                            }
                          />
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-expanded={open === handover.id}
                          onClick={() =>
                            setOpen(open === handover.id ? null : handover.id)
                          }
                        >
                          {open === handover.id ? "Close" : "View report"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                  {open === handover.id && (
                    <tr>
                      <td colSpan={7} className="p-3">
                        <HandoverInventorySheet
                          handover={handover}
                          report={report}
                        />
                        {handover.qc_result?.remarks && (
                          <p className="mt-2 text-xs text-muted-foreground">
                            {handover.qc_result.remarks}
                          </p>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              )
            })}
          </table>
        </div>
      )}
    </section>
  )
}
