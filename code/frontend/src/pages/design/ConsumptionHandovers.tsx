import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { messageOf } from "../budget/budget-format"
import {
  useGetConsumptionHandoversQuery,
  useUpdateConsumptionHandoverMutation,
  type SheetHandover,
} from "./consumption-handover-api"
import { sheetNumber } from "./yarn-sheet-format"
import { HandoverInventorySheet } from "./HandoverInventorySheet"
import { ConsumptionPdfButton } from "./ConsumptionExportButtons"
import {
  inventoryReportExports,
  sentBreakdownExport,
} from "./consumption-export"
import { inventoryForHandover } from "./yarn-handover-inventory"
import "./yarn-sheets.css"

type Door = "merchandise" | "yarn" | "quality"
const input =
  "w-full rounded border border-input bg-background px-2 py-1.5 text-sm"

export function ConsumptionHandovers({ door }: { door: Door }) {
  const query = useGetConsumptionHandoversQuery(undefined, {
    pollingInterval: 15000,
    refetchOnFocus: true,
  })
  const [search, setSearch] = useState("")
  const [open, setOpen] = useState<number | null>(null)
  const [stage, setStage] = useState("All")
  const rows = (query.data ?? []).filter(
    (row) =>
      (stage === "All" || row.stage === stage) &&
      `${row.po_number} ${row.snapshot.style} ${row.snapshot.buyer}`
        .toLowerCase()
        .includes(search.toLowerCase())
  )
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <h2 className="text-lg font-semibold">
        Consumption handovers — Yarn & Accessories
      </h2>
      <p className="text-sm text-muted-foreground">
        {door === "quality"
          ? "Receipts and QC results"
          : "Yarn inventory reports for approved consumption sheets"}
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="Search consumption handovers"
          className={`${input} max-w-xs`}
          placeholder="Search PO, buyer or style"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Handover stage"
          className={`${input} max-w-48`}
          value={stage}
          onChange={(e) => setStage(e.target.value)}
        >
          {[
            "All",
            "Sent to Yarn",
            "With QC",
            "QC Complete",
            "Shared final",
          ].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          Refresh
        </Button>
      </div>
      {query.isError && (
        <p role="alert">
          {messageOf(query.error, "The handovers could not be read.")}
        </p>
      )}
      {!rows.length && (
        <p className="text-sm text-muted-foreground">
          {query.isLoading
            ? "Loading…"
            : "No matching handover. Save final quantities, approve the sheet, then choose Send to Yarn."}
        </p>
      )}
      {rows.map((row) => (
        <div key={row.id} className="rounded-xl border border-border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>{row.po_number}</strong> · {row.snapshot.style} ·{" "}
              {sheetNumber(row.snapshot.pieces, 0)} pcs{" "}
              <span className="ml-2 rounded bg-secondary px-2 py-1 text-xs">
                {row.stage}
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setOpen(open === row.id ? null : row.id)}
            >
              {open === row.id ? "Close" : "Open handover"}
            </Button>
          </div>
          {open === row.id && (
            <HandoverDetail
              key={`${row.id}-${row.stage}`}
              row={row}
              door={door}
            />
          )}
        </div>
      ))}
    </section>
  )
}

function HandoverDetail({ row, door }: { row: SheetHandover; door: Door }) {
  const { user } = useAuth()
  const canWrite =
    user?.role === "super_admin" || user?.writable?.includes(door)
  const [update, saving] = useUpdateConsumptionHandoverMutation()
  const [inventory, setInventory] = useState(() => inventoryForHandover(row))
  const [inventoryChanged, setInventoryChanged] = useState(false)
  const receipts = row.receipt?.rows ?? []
  const [figures, setFigures] = useState(() =>
    (row.receipt?.rows ?? []).map((item, index) => ({
      index,
      accepted: item.received,
      rejected: 0,
    }))
  )
  const [status, setStatus] = useState<"Pass" | "Fail" | "Conditional">("Pass")
  const [remarks, setRemarks] = useState("")
  const inspecting = door === "quality" && row.stage === "With QC" && canWrite
  const editingInventory =
    door === "yarn" && row.stage !== "Shared final" && canWrite
  const save = async (action: "qc" | "share" | "inventory") => {
    if (action !== "qc" && inventory.columns.some((column) => !column.date)) {
      toast.error("Enter a date for every movement column.")
      return
    }
    if (
      action === "share" &&
      !inventory.rows.some((line) =>
        line.quantities.some((quantity) => quantity !== null)
      )
    ) {
      toast.error("Enter a dated quantity before sending the inventory report.")
      return
    }
    try {
      const result = await update({
        id: row.id,
        action,
        body:
          action === "qc"
            ? { status, rows: figures, remarks }
            : action === "inventory"
              ? inventory
              : { inventory },
      }).unwrap()
      if (action === "inventory" && result.inventory) {
        setInventory(result.inventory)
        setInventoryChanged(false)
      }
      toast.success(
        action === "qc"
          ? "QC result returned to Yarn."
          : action === "inventory"
            ? "Yarn inventory report saved."
            : "Inventory report sent to the merchandiser."
      )
    } catch (error) {
      toast.error(messageOf(error, "The handover was not updated."))
    }
  }
  const inventoryActions = door === "yarn" && (
    <div className="flex flex-wrap items-center gap-2">
      {!inventoryChanged && (inventory.version > 0 || row.receipt) && (
        <ConsumptionPdfButton
          label="Inventory PDF"
          build={() => inventoryReportExports(row, inventory)}
        />
      )}
      {editingInventory && (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!inventoryChanged || saving.isLoading}
            onClick={() => void save("inventory")}
          >
            Save inventory report
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving.isLoading}
            onClick={() => void save("share")}
          >
            Send to Merchandiser
          </Button>
        </>
      )}
    </div>
  )
  return (
    <div className="yarn-sheet mt-4 space-y-3">
      <p>
        Buyer: {row.snapshot.buyer} · Sheet revision {row.snapshot.revision} ·
        Sent {row.sent_at}
      </p>
      <ConsumptionPdfButton
        label="Sent to Yarn PDF"
        build={() => [sentBreakdownExport(row)]}
      />
      <details>
        <summary className="cursor-pointer font-medium">
          Approved yarn breakdown (snapshot)
        </summary>
        <div className="overflow-auto">
          <table className="yarn-sheet-grid mt-2 min-w-[750px]">
            <thead>
              <tr>
                {[
                  "Combo",
                  "Colour",
                  "Composition",
                  "Supplier",
                  "Pcs",
                  "Wt/dz lbs",
                  "Net lbs",
                  "Gross lbs",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {row.snapshot.lines.map((line) => (
                <tr key={line.source_item_id}>
                  {[
                    line.combo,
                    line.colour,
                    line.composition,
                    line.supplier,
                    line.pieces,
                    line.dozen_lbs,
                    line.net_lbs,
                    line.gross_lbs,
                  ].map((value, i) => (
                    <td key={i}>
                      {typeof value === "number"
                        ? sheetNumber(value)
                        : (value ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {door === "yarn" && inventory.rows.length > 0 && (
        <>
          <HandoverInventorySheet
            handover={row}
            report={inventory}
            busy={saving.isLoading}
            actions={inventoryActions}
            onChange={
              editingInventory
                ? (next) => {
                    setInventory(next)
                    setInventoryChanged(true)
                  }
                : undefined
            }
          />
        </>
      )}
      {door !== "yarn" && receipts.length > 0 && (
        <div className="overflow-auto">
          <table className="yarn-sheet-grid min-w-[700px]">
            <thead>
              <tr>
                {[
                  "Type",
                  "Material / colour",
                  "Unit",
                  "Received",
                  "Lot",
                  "Accepted",
                  "Rejected",
                ].map((heading) => (
                  <th key={heading} scope="col">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {receipts.map((item, i) => {
                const result = row.qc_result?.rows.find(
                  (entry) => entry.index === i
                )
                return (
                  <tr key={i}>
                    <td>{item.category}</td>
                    <td>{item.name}</td>
                    <td>{item.unit}</td>
                    <td>{sheetNumber(item.received)}</td>
                    <td>{item.lot_no || "?"}</td>
                    {(["accepted", "rejected"] as const).map((key) => (
                      <td key={key}>
                        {inspecting ? (
                          <input
                            aria-label={`${item.name} ${key}`}
                            type="number"
                            min="0"
                            max={item.received}
                            step="any"
                            className={input}
                            value={figures[i]?.[key] ?? 0}
                            onChange={(event) =>
                              setFigures((all) =>
                                all.map((entry, index) =>
                                  index === i
                                    ? {
                                        ...entry,
                                        [key]: Number(event.target.value),
                                      }
                                    : entry
                                )
                              )
                            }
                          />
                        ) : result ? (
                          sheetNumber(result[key])
                        ) : (
                          "?"
                        )}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {inspecting && (
        <label className="flex items-center gap-2">
          QC verdict{" "}
          <select
            className={`${input} max-w-44`}
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            {["Pass", "Conditional", "Fail"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      )}
      {inspecting && (
        <>
          <textarea
            aria-label="QC remarks"
            className={input}
            maxLength={500}
            placeholder="Test findings / report reference"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
          />
          <Button disabled={saving.isLoading} onClick={() => void save("qc")}>
            Send QC result to Yarn
          </Button>
        </>
      )}
      {row.qc_result && (
        <p>
          <strong>QC: {row.qc_result.status}</strong> · {row.qc_result.remarks}{" "}
          · Tested {row.inspected_at}
        </p>
      )}
      {row.received_at && (
        <p className="text-xs text-muted-foreground">
          Received and sent to QC {row.received_at}
        </p>
      )}
      {row.shared_at && (
        <p className="font-medium text-emerald-700">
          Final result shared {row.shared_at}
        </p>
      )}
    </div>
  )
}
