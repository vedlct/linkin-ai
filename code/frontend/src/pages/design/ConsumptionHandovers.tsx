import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { messageOf } from "../budget/budget-format"
import {
  useGetConsumptionHandoversQuery,
  useUpdateConsumptionHandoverMutation,
  type ReceiptRow,
  type SheetHandover,
} from "./consumption-handover-api"
import { sheetNumber } from "./yarn-sheet-format"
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
        Approved sheet → received material → QC test → Yarn shares the final
        result.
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
  const [receipts, setReceipts] = useState<ReceiptRow[]>(
    () =>
      row.receipt?.rows ??
      row.snapshot.lines
        .filter((line) => line.pieces > 0 && line.category === "Yarn")
        .map((line) => ({
          source_item_id: line.source_item_id,
          category: "Yarn",
          name: line.colour || line.name,
          unit: line.unit,
          received: Number(line.required_qty.toFixed(5)),
          lot_no: "",
        }))
  )
  const [figures, setFigures] = useState(() =>
    (row.receipt?.rows ?? []).map((item, index) => ({
      index,
      accepted: item.received,
      rejected: 0,
    }))
  )
  const [status, setStatus] = useState<"Pass" | "Fail" | "Conditional">("Pass")
  const [remarks, setRemarks] = useState("")
  const receiving = door === "yarn" && row.stage === "Sent to Yarn" && canWrite
  const inspecting = door === "quality" && row.stage === "With QC" && canWrite
  const save = async (action: "receive" | "qc" | "share") => {
    try {
      await update({
        id: row.id,
        action,
        body:
          action === "receive"
            ? { rows: receipts, remarks }
            : action === "qc"
              ? { status, rows: figures, remarks }
              : {},
      }).unwrap()
      toast.success(
        action === "receive"
          ? "Receipt saved and sent to QC."
          : action === "qc"
            ? "QC result returned to Yarn."
            : "Final result shared with the merchandiser."
      )
    } catch (error) {
      toast.error(messageOf(error, "The handover was not updated."))
    }
  }
  const receiptChange = (index: number, patch: Partial<ReceiptRow>) =>
    setReceipts((items) =>
      items.map((item, i) => (i === index ? { ...item, ...patch } : item))
    )
  return (
    <div className="yarn-sheet mt-4 space-y-3">
      <p>
        Buyer: {row.snapshot.buyer} · Sheet revision {row.snapshot.revision} ·
        Sent {row.sent_at}
      </p>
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
      {(receiving || row.receipt) && (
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
                  ...(receiving ? ["Actions"] : []),
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {receipts.map((item, i) => {
                const result = row.qc_result?.rows.find((r) => r.index === i)
                return (
                  <tr key={i}>
                    <td>{item.category}</td>
                    <td>
                      {receiving && item.category === "Accessory" ? (
                        <input
                          aria-label={`Accessory ${i + 1} name`}
                          maxLength={150}
                          className={input}
                          value={item.name}
                          onChange={(e) =>
                            receiptChange(i, { name: e.target.value })
                          }
                        />
                      ) : (
                        item.name
                      )}
                    </td>
                    <td>
                      {receiving && item.category === "Accessory" ? (
                        <select
                          aria-label={`Accessory ${i + 1} unit`}
                          className={input}
                          value={item.unit}
                          onChange={(e) =>
                            receiptChange(i, { unit: e.target.value })
                          }
                        >
                          {[
                            "PCS",
                            "SET",
                            "MTR",
                            "DOZ",
                            "ROLL",
                            "KG",
                            "LBS",
                            "GM",
                          ].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      ) : (
                        item.unit
                      )}
                    </td>
                    <td>
                      {receiving ? (
                        <input
                          aria-label={`${item.name || "Accessory"} received`}
                          type="number"
                          min="0.00001"
                          step="any"
                          className={input}
                          value={item.received}
                          onChange={(e) =>
                            receiptChange(i, {
                              received: Number(e.target.value),
                            })
                          }
                        />
                      ) : (
                        sheetNumber(item.received)
                      )}
                    </td>
                    <td>
                      {receiving ? (
                        <input
                          aria-label={`${item.name} lot`}
                          maxLength={100}
                          className={input}
                          value={item.lot_no ?? ""}
                          onChange={(e) =>
                            receiptChange(i, { lot_no: e.target.value })
                          }
                        />
                      ) : (
                        item.lot_no || "—"
                      )}
                    </td>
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
                            onChange={(e) =>
                              setFigures((all) =>
                                all.map((v, n) =>
                                  n === i
                                    ? { ...v, [key]: Number(e.target.value) }
                                    : v
                                )
                              )
                            }
                          />
                        ) : result ? (
                          sheetNumber(result[key])
                        ) : (
                          "—"
                        )}
                      </td>
                    ))}
                    {receiving && (
                      <td>
                        {item.category === "Accessory" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setReceipts((all) =>
                                all.filter((_, index) => index !== i)
                              )
                            }
                          >
                            Remove
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {receiving && (
        <Button
          size="sm"
          variant="outline"
          disabled={saving.isLoading}
          onClick={() =>
            setReceipts((all) => [
              ...all,
              { category: "Accessory", name: "", unit: "PCS", received: 1 },
            ])
          }
        >
          Add accessory
        </Button>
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
      {(receiving || inspecting) && (
        <>
          <textarea
            aria-label="Receipt or QC remarks"
            className={input}
            maxLength={500}
            placeholder={
              inspecting
                ? "Test findings / report reference"
                : "Supplier, challan and receipt notes"
            }
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
          />
          <Button
            disabled={saving.isLoading}
            onClick={() => void save(receiving ? "receive" : "qc")}
          >
            {receiving ? "Receive & send to QC" : "Send QC result to Yarn"}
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
      {door === "yarn" && row.stage === "QC Complete" && canWrite && (
        <Button disabled={saving.isLoading} onClick={() => void save("share")}>
          Confirm & share final result with merchandiser
        </Button>
      )}
      {row.shared_at && (
        <p className="font-medium text-emerald-700">
          Final result shared {row.shared_at}
        </p>
      )}
    </div>
  )
}
