import { Plus, X } from "lucide-react"
import type { ClipboardEvent, ReactNode } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import type {
  SheetHandover,
  YarnInventoryReport,
} from "./consumption-handover-api"
import { inventorySources, inventoryTotal } from "./yarn-handover-inventory"
import { localSheetDate, sheetNumber } from "./yarn-sheet-format"
import "./yarn-sheets.css"

const movementLabels = {
  receipt: "Receipt",
  replacement: "Replacement",
  return: "Return",
}
const draftCell = "yarn-sheet-control"
const number = (value: number) => sheetNumber(value, 5)

export function HandoverInventorySheet({
  handover,
  report,
  onChange,
  busy,
  actions,
}: {
  handover: SheetHandover
  report: YarnInventoryReport
  onChange?: (report: YarnInventoryReport) => void
  busy?: boolean
  actions?: ReactNode
}) {
  const sources = new Map(
    inventorySources(handover).map((line) => [line.source_item_id, line])
  )
  const rows = report.rows.flatMap((entry, index) => {
    const source = sources.get(entry.source_item_id)
    return source ? [{ entry, source, index }] : []
  })
  if (!rows.length) return null

  const unitGroups = [...new Set(rows.map(({ source }) => source.unit))]
  const setRow = (
    index: number,
    change: Partial<YarnInventoryReport["rows"][number]>
  ) => {
    onChange?.({
      ...report,
      rows: report.rows.map((row, i) =>
        i === index ? { ...row, ...change } : row
      ),
    })
  }
  const setColumn = (
    index: number,
    change: Partial<YarnInventoryReport["columns"][number]>
  ) => {
    onChange?.({
      ...report,
      columns: report.columns.map((column, i) =>
        i === index ? { ...column, ...change } : column
      ),
      rows: change.kind
        ? report.rows.map((row) => ({
            ...row,
            quantities: row.quantities.map((value, i) =>
              value !== null && i === index
                ? change.kind === "return"
                  ? -Math.abs(value)
                  : Math.abs(value)
                : value
            ),
          }))
        : report.rows,
    })
  }
  const paste = (
    event: ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    columnIndex: number
  ) => {
    const text = event.clipboardData.getData("text/plain")
    if (!/[\t\n]/.test(text)) return
    event.preventDefault()
    const pasted = text
      .replace(/\r/g, "")
      .replace(/\n$/, "")
      .split("\n")
      .map((line) => line.split("\t"))
    if (
      rowIndex + pasted.length > report.rows.length ||
      pasted.some(
        (line) =>
          columnIndex + line.length > report.columns.length ||
          line.some(
            (cell) =>
              cell.trim() !== "" &&
              (!Number.isFinite(Number(cell)) ||
                Math.abs(Number(cell)) > 999999999)
          )
      )
    ) {
      toast.error("Paste numeric quantities within the dated cells.")
      return
    }
    onChange?.({
      ...report,
      rows: report.rows.map((row, index) => {
        const values = pasted[index - rowIndex]
        return values
          ? {
              ...row,
              quantities: row.quantities.map((value, column) => {
                const cell = values[column - columnIndex]
                return cell === undefined
                  ? value
                  : cell.trim() === ""
                    ? null
                    : (report.columns[column].kind === "return" ? -1 : 1) *
                      Math.abs(Number(cell))
              }),
            }
          : row
      }),
    })
  }

  return (
    <div className="yarn-sheet space-y-2">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border bg-muted/25 px-3 py-3">
        <div className="min-w-0 space-y-2">
          <h3 className="text-sm font-semibold">YARN INVENTORY REPORT</h3>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="font-medium">BUYER:</dt>
            <dd className="wrap-break-word">
              {handover.snapshot.buyer || "—"}
            </dd>
            <dt className="font-medium">STYLE:</dt>
            <dd className="wrap-break-word">
              {handover.snapshot.style || "—"}
            </dd>
            <dt className="font-medium">ORDER QTY:</dt>
            <dd className="tabular-nums">
              {number(handover.snapshot.pieces)} PCS
            </dd>
            <dt className="font-medium">COMPOSITION:</dt>
            <dd className="wrap-break-word">
              {handover.snapshot.sheet_details?.yarn_type || "—"}
            </dd>
          </dl>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium">
            PO NO: {handover.po_number}
          </span>
          {onChange && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || report.columns.length >= 100}
              onClick={() =>
                onChange({
                  ...report,
                  columns: [
                    ...report.columns,
                    { date: localSheetDate(), kind: "receipt" },
                  ],
                  rows: report.rows.map((row) => ({
                    ...row,
                    quantities: [...row.quantities, null],
                  })),
                })
              }
            >
              <Plus /> Add date
            </Button>
          )}
        </div>
      </header>
      {actions}
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="yarn-sheet-grid yarn-inventory-grid">
          <thead>
            <tr>
              {["S/NO", "COLOR", "SUPPLIER", "REQ/QTY"].map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
              {report.columns.map((column, i) => (
                <th
                  key={i}
                  scope="col"
                  className="min-w-32"
                  data-movement={column.kind}
                >
                  {onChange ? (
                    <div className="space-y-1">
                      <div className="flex gap-1">
                        <select
                          aria-label={`Movement ${i + 1} type`}
                          className={draftCell}
                          value={column.kind}
                          disabled={busy}
                          onChange={(event) =>
                            setColumn(i, {
                              kind: event.target.value as typeof column.kind,
                            })
                          }
                        >
                          {Object.entries(movementLabels).map(
                            ([value, label]) => (
                              <option value={value} key={value}>
                                {label}
                              </option>
                            )
                          )}
                        </select>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Remove date column ${i + 1}`}
                          disabled={busy || report.columns.length === 1}
                          onClick={() =>
                            onChange({
                              ...report,
                              columns: report.columns.filter((_, n) => n !== i),
                              rows: report.rows.map((row) => ({
                                ...row,
                                quantities: row.quantities.filter(
                                  (_, n) => n !== i
                                ),
                              })),
                            })
                          }
                        >
                          <X />
                        </Button>
                      </div>
                      <input
                        aria-label={`Movement ${i + 1} date`}
                        type="date"
                        className={draftCell}
                        disabled={busy}
                        value={column.date}
                        onChange={(event) =>
                          setColumn(i, { date: event.target.value })
                        }
                      />
                      <input
                        aria-label={`Movement ${i + 1} reference`}
                        placeholder="Reference"
                        maxLength={100}
                        className={draftCell}
                        disabled={busy}
                        value={column.reference ?? ""}
                        onChange={(event) =>
                          setColumn(i, { reference: event.target.value })
                        }
                      />
                    </div>
                  ) : (
                    <>
                      {column.date}
                      <span className="block text-xs">
                        {movementLabels[column.kind]}
                        {column.reference ? ` · ${column.reference}` : ""}
                      </span>
                    </>
                  )}
                </th>
              ))}
              {["TOTAL", "BALANCE", "REMARKS"].map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ entry, source, index }) => {
              const total = inventoryTotal(entry.quantities)
              const colour = source.colour || source.name
              return (
                <tr key={entry.source_item_id}>
                  <td>{index + 1}</td>
                  <th scope="row" className="min-w-36 text-left">
                    {colour}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {source.composition}
                    </span>
                  </th>
                  <td className="min-w-32">
                    {onChange ? (
                      <input
                        aria-label={`Supplier for ${colour}`}
                        className={draftCell}
                        maxLength={255}
                        disabled={busy}
                        value={entry.supplier ?? ""}
                        onChange={(event) =>
                          setRow(index, { supplier: event.target.value })
                        }
                      />
                    ) : (
                      entry.supplier || "—"
                    )}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    {number(source.required_qty)} {source.unit}
                  </td>
                  {report.columns.map((column, columnIndex) => (
                    <td
                      key={columnIndex}
                      data-movement={column.kind}
                      className="text-right"
                    >
                      {onChange ? (
                        <input
                          aria-label={`${colour}, movement ${columnIndex + 1} quantity`}
                          className={`${draftCell} text-right`}
                          type="number"
                          step="any"
                          min={column.kind === "return" ? -999999999 : 0}
                          max={999999999}
                          disabled={busy}
                          value={entry.quantities[columnIndex] ?? ""}
                          onPaste={(event) => paste(event, index, columnIndex)}
                          onChange={(event) => {
                            const value = event.target.value
                            const parsed = Number(value)
                            if (
                              !Number.isFinite(parsed) ||
                              Math.abs(parsed) > 999999999
                            )
                              return
                            const quantity =
                              value === ""
                                ? null
                                : (column.kind === "return" ? -1 : 1) *
                                  Math.abs(parsed)
                            setRow(index, {
                              quantities: entry.quantities.map((old, n) =>
                                n === columnIndex ? quantity : old
                              ),
                            })
                          }}
                        />
                      ) : entry.quantities[columnIndex] == null ? (
                        ""
                      ) : (
                        number(entry.quantities[columnIndex])
                      )}
                    </td>
                  ))}
                  <td className="text-right">{number(total)}</td>
                  <td className="text-right">
                    {number(total - source.required_qty)}
                  </td>
                  <td className="min-w-40">
                    {onChange ? (
                      <input
                        aria-label={`Remarks for ${colour}`}
                        className={draftCell}
                        maxLength={500}
                        disabled={busy}
                        value={entry.remarks ?? ""}
                        onChange={(event) =>
                          setRow(index, { remarks: event.target.value })
                        }
                      />
                    ) : (
                      entry.remarks || "—"
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot className="yarn-sheet-total">
            {unitGroups.map((unit) => {
              const group = rows.filter(({ source }) => source.unit === unit)
              const required = group.reduce(
                (sum, { source }) => sum + source.required_qty,
                0
              )
              const total = group.reduce(
                (sum, { entry }) => sum + inventoryTotal(entry.quantities),
                0
              )
              return (
                <tr key={unit}>
                  <th scope="row" colSpan={3}>
                    TOTAL ({unit})
                  </th>
                  <td className="text-right">{number(required)}</td>
                  {report.columns.map((column, i) => (
                    <td
                      key={i}
                      data-movement={column.kind}
                      className="text-right"
                    >
                      {number(
                        group.reduce(
                          (sum, { entry }) => sum + (entry.quantities[i] ?? 0),
                          0
                        )
                      )}
                    </td>
                  ))}
                  <td className="text-right">{number(total)}</td>
                  <td className="text-right">{number(total - required)}</td>
                  <td />
                </tr>
              )
            })}
          </tfoot>
        </table>
      </div>
    </div>
  )
}
