import { Plus, Save } from "lucide-react"
import { Fragment, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  useApproveDesignRequestMutation,
  useGetDesignYarnBreakdownsQuery,
  useSaveDesignYarnBreakdownMutation,
  type DesignConsumptionLine,
  type DesignRequest,
  type DesignYarnBreakdown,
} from "@/services/linkin-api"

import { dash, messageOf } from "../budget/budget-format"
import { ConsumptionPdfButton } from "./ConsumptionExportButtons"
import { consumptionExport, sentBreakdownExport } from "./consumption-export"
import { legacyScope, localSheetDate, sheetNumber } from "./yarn-sheet-format"
import {
  breakdownPieceTotal,
  breakdownWeights,
  lineQuantity,
} from "./yarn-sheet-math"
import {
  useGetConsumptionHandoversQuery,
  useSendConsumptionToYarnMutation,
} from "./consumption-handover-api"

const newKey = "new"
const savedKey = (po: string) => `saved:${po}`
const samePo = (left: string, right: string) =>
  left.trim().toLowerCase() === right.trim().toLowerCase()

function blankBreakdown(poNumber: string): DesignYarnBreakdown {
  return {
    po_number: poNumber,
    calculation_date: localSheetDate(),
    quantities: {},
    suppliers: {},
  }
}

function pounds(value: number | null | undefined, precision = 2) {
  return value === null || value === undefined
    ? dash
    : value.toLocaleString("en-US", {
        minimumFractionDigits: Math.min(2, precision),
        maximumFractionDigits: precision,
      })
}

export function MerchandisingYarnBreakdown({
  request,
}: {
  request: DesignRequest
}) {
  const breakdowns = useGetDesignYarnBreakdownsQuery(request.id)
  if (breakdowns.isError && !breakdowns.data) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <p>
          {messageOf(
            breakdowns.error,
            "The saved PO breakdowns could not be loaded."
          )}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void breakdowns.refetch()}
        >
          Retry
        </Button>
      </div>
    )
  }

  if (!breakdowns.data)
    return (
      <p className="text-sm text-muted-foreground">Loading yarn breakdowns…</p>
    )

  return <BreakdownEditor request={request} saved={breakdowns.data} />
}

function BreakdownEditor({
  request,
  saved,
}: {
  request: DesignRequest
  saved: DesignYarnBreakdown[]
}) {
  const defaultPo = request.po_number ?? ""
  const [active, setActive] = useState(() => {
    const match = saved.find((sheet) => samePo(sheet.po_number, defaultPo))
    return match
      ? savedKey(match.po_number)
      : defaultPo || !saved.length
        ? newKey
        : savedKey(saved[0].po_number)
  })
  const [drafts, setDrafts] = useState<Record<string, DesignYarnBreakdown>>({})
  const [recentSave, setRecentSave] = useState<DesignYarnBreakdown | null>(null)
  const [saveBreakdown, saving] = useSaveDesignYarnBreakdownMutation()
  const [sendToYarn, sending] = useSendConsumptionToYarnMutation()
  const [approve, approving] = useApproveDesignRequestMutation()
  const [sentPo, setSentPo] = useState<string | null>(null)
  const handovers = useGetConsumptionHandoversQuery()
  const available = recentSave
    ? [
        ...saved.filter(
          (sheet) => !samePo(sheet.po_number, recentSave.po_number)
        ),
        recentSave,
      ]
    : saved
  const original = available.find(
    (sheet) => savedKey(sheet.po_number) === active
  )
  const sent = handovers.data?.find(
    (handover) =>
      handover.request_id === request.id &&
      !!original &&
      samePo(handover.po_number, original.po_number)
  )
  const draft =
    drafts[active] ??
    original ??
    blankBreakdown(
      available.some((sheet) => samePo(sheet.po_number, defaultPo))
        ? ""
        : defaultPo
    )
  const locked =
    (sentPo !== null && samePo(sentPo, draft.po_number)) ||
    (handovers.data ?? []).some(
      (handover) =>
        handover.request_id === request.id &&
        samePo(handover.po_number, draft.po_number)
    )
  const update = (changes: Partial<DesignYarnBreakdown>) => {
    setDrafts((previous) => ({
      ...previous,
      [active]: { ...draft, ...changes },
    }))
  }
  // Expand saved group quantities to the individual rows on the first edit.
  // Deleting an input then leaves that row blank instead of restoring the old group value.
  const quantities = Object.fromEntries(
    request.lines.flatMap((line) => {
      const value = lineQuantity(line, draft.quantities)
      return value === undefined ? [] : [[`line:${line.id}`, value] as const]
    })
  )

  const groups = new Map<string, DesignConsumptionLine[]>()
  const weightRows = new Map<number, ReturnType<typeof breakdownWeights>>()
  let net = 0
  let gross = 0
  let excluded = 0
  let hasExtendedWeight = false
  for (const line of request.lines) {
    const rows = groups.get(line.quantity_key) ?? []
    rows.push(line)
    groups.set(line.quantity_key, rows)
    const weights = breakdownWeights(
      Number(line.consumption_per_unit),
      line.weight_to_kg,
      Number(line.wastage_pct),
      lineQuantity(line, quantities)
    )
    weightRows.set(line.id, weights)
    if (!weights) excluded += 1
    if (weights && weights.net !== null) {
      hasExtendedWeight = true
      net += weights.net
      gross += weights.gross ?? 0
    }
  }
  const pieces = breakdownPieceTotal(request.lines, quantities)
  const missingQuantity = request.lines.some(
    (line) => lineQuantity(line, quantities) === undefined
  )

  const save = async () => {
    const po = draft.po_number.trim()
    if (
      active === newKey &&
      available.some((sheet) => samePo(sheet.po_number, po))
    ) {
      toast.error(
        po
          ? "Open this saved PO to edit its breakdown."
          : "Open the saved unnamed draft to edit its breakdown."
      )
      return
    }

    try {
      const result = await saveBreakdown({
        id: request.id,
        breakdown: {
          ...draft,
          po_number: po,
          quantities,
          suppliers: Object.fromEntries(
            request.lines
              .map((line) => [
                String(line.id),
                draft.suppliers[line.id]?.trim() ?? "",
              ])
              .filter(([, name]) => name)
          ),
        },
      }).unwrap()
      setRecentSave(result)
      setDrafts((previous) => {
        const next = { ...previous }
        delete next[active]
        return next
      })
      setActive(savedKey(result.po_number))
      toast.success(
        po ? `Yarn breakdown for ${po} saved.` : "Unnamed yarn breakdown saved."
      )
    } catch (error) {
      toast.error(messageOf(error, "The yarn breakdown was not saved."))
    }
  }

  return (
    <div className="yarn-sheet">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {sent ? (
          <ConsumptionPdfButton
            label="Sent to Yarn PDF"
            build={() => [sentBreakdownExport(sent)]}
          />
        ) : (
          original && (
            <ConsumptionPdfButton
              label="Breakdown PDF"
              build={() => [consumptionExport(request, original)]}
            />
          )
        )}
        {available.length > 0 && (
          <label className="flex items-center gap-2 text-sm font-medium">
            Saved PO
            <select
              className="rounded-md border border-input bg-background px-2 py-1.5 text-sm"
              value={active}
              disabled={
                saving.isLoading || sending.isLoading || approving.isLoading
              }
              onChange={(event) => setActive(event.target.value)}
            >
              <option value={newKey}>New breakdown</option>
              {available.map((sheet) => (
                <option key={sheet.po_number} value={savedKey(sheet.po_number)}>
                  {sheet.po_number || "Unnamed draft"}
                </option>
              ))}
            </select>
          </label>
        )}
        {active !== newKey && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              saving.isLoading || sending.isLoading || approving.isLoading
            }
            onClick={() => setActive(newKey)}
          >
            <Plus /> New PO breakdown
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          className="ml-auto"
          disabled={saving.isLoading || sending.isLoading || locked}
          onClick={() => void save()}
        >
          <Save /> {saving.isLoading ? "Saving…" : "Save breakdown"}
        </Button>
      </div>
      <div className="my-3 flex flex-wrap items-center gap-3">
        {request.status === "Submitted" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={approving.isLoading || saving.isLoading}
            onClick={async () => {
              try {
                await approve(request.id).unwrap()
                toast.success("Consumption sheet approved.")
              } catch (error) {
                toast.error(messageOf(error, "The sheet was not approved."))
              }
            }}
          >
            {approving.isLoading ? "Approving…" : "Approve sheet"}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          disabled={
            sending.isLoading ||
            locked ||
            saving.isLoading ||
            request.status !== "Approved" ||
            !original?.po_number ||
            !!drafts[active] ||
            missingQuantity ||
            !pieces
          }
          onClick={async () => {
            try {
              await sendToYarn({
                id: request.id,
                po_number: draft.po_number,
              }).unwrap()
              setSentPo(draft.po_number)
              toast.success(
                "Final breakdown sent to the yarn controller. Track receipt and QC below."
              )
            } catch (error) {
              toast.error(messageOf(error, "The breakdown was not sent."))
            }
          }}
        >
          {locked
            ? "Sent to Yarn"
            : sending.isLoading
              ? "Sending…"
              : "Send to Yarn"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Enter every row quantity, save with a PO number, and approve the sheet
          to send it.
        </p>
      </div>
      <div className="overflow-x-auto">
        <div className="yarn-breakdown-paper">
          <div className="yarn-breakdown-rail">
            <span>YARN BREAKDOWN CALCULATOR</span>
          </div>
          <table className="yarn-sheet-grid yarn-breakdown-grid">
            <colgroup>
              <col className="w-[9%]" />
              <col className="w-[13%]" />
              <col className="w-[16%]" />
              <col className="w-[19%]" />
              <col className="w-[9%]" />
              <col className="w-[7%]" />
              <col className="w-[6%]" />
              <col className="w-[8%]" />
              <col className="w-[6%]" />
              <col className="w-[7%]" />
            </colgroup>
            <thead>
              <tr className="yarn-sheet-total">
                <td colSpan={2}>
                  <label className="yarn-breakdown-meta">
                    <span>PO NO:</span>
                    <input
                      aria-label="PO number"
                      className="yarn-sheet-control"
                      maxLength={40}
                      placeholder="Enter PO number"
                      value={draft.po_number}
                      readOnly={active !== newKey}
                      disabled={saving.isLoading || sending.isLoading || locked}
                      onChange={(event) =>
                        update({ po_number: event.target.value })
                      }
                    />
                  </label>
                </td>
                <th colSpan={6} className="text-center text-sm">
                  YARN BREAKDOWN
                </th>
                <td colSpan={2}>
                  <strong>BUYER:</strong> {request.buyer ?? dash}
                </td>
              </tr>
              <tr className="bg-background">
                <td
                  colSpan={2}
                  title="Counts the highest row quantity in each combo once"
                >
                  <strong>QUANTITY:</strong>{" "}
                  <span aria-live="polite">
                    {pieces == null ? dash : sheetNumber(pieces, 0)}
                  </span>{" "}
                  Pcs
                </td>
                <td colSpan={6} className="text-center font-semibold">
                  {request.sheet_details?.yarn_type || dash}
                </td>
                <td colSpan={2}>
                  <label className="yarn-breakdown-meta">
                    <span>DATE:</span>
                    <input
                      type="date"
                      className="yarn-sheet-control"
                      value={draft.calculation_date ?? ""}
                      disabled={saving.isLoading || sending.isLoading || locked}
                      onChange={(event) =>
                        update({ calculation_date: event.target.value || null })
                      }
                    />
                  </label>
                </td>
              </tr>
              <tr>
                <th scope="col">STYLE NAME:</th>
                <th scope="col">COMBO</th>
                <th scope="col">COLOR NAME</th>
                <th scope="col">Composition</th>
                <th scope="col">Supplier</th>
                <th scope="col">QTY. (PCS)</th>
                <th scope="col" title="Pounds per dozen">
                  WT / DZ
                </th>
                <th scope="col" title="Extended net weight in pounds">
                  TTL WT / DZ
                </th>
                <th scope="col">WASTAGE</th>
                <th scope="col">TTL QTY. (LBS)</th>
              </tr>
            </thead>
            <tbody>
              {[...groups].map(([key, rows], groupIndex) => {
                const groupLabel = rows[0].combo_name || legacyScope(rows[0])
                const dozenWeight = rows.every((line) =>
                  weightRows.get(line.id)
                )
                  ? rows.reduce(
                      (sum, line) =>
                        sum + (weightRows.get(line.id)?.dozen ?? 0),
                      0
                    )
                  : null
                return (
                  <Fragment key={key}>
                    {rows.map((line, index) => {
                      const weights = weightRows.get(line.id)
                      const colour =
                        line.yarn_colour_name ||
                        line.colour ||
                        line.yarn_colour_code
                      return (
                        <tr key={line.id}>
                          {groupIndex === 0 && index === 0 && (
                            <th
                              scope="rowgroup"
                              rowSpan={request.lines.length + groups.size}
                              className="yarn-sheet-group min-w-32 text-left"
                            >
                              {request.style_name || request.style_no || dash}
                              {request.style_name && request.style_no && (
                                <span className="block text-xs font-normal text-muted-foreground">
                                  {request.style_no}
                                </span>
                              )}
                            </th>
                          )}
                          {index === 0 && (
                            <th
                              rowSpan={rows.length}
                              className="yarn-sheet-group min-w-28 text-left"
                            >
                              {groupLabel}
                            </th>
                          )}
                          <td
                            className="min-w-32"
                            title={line.yarn_colour_code || undefined}
                          >
                            {colour || line.material || dash}
                          </td>
                          <td>
                            {[line.yarn_composition, line.yarn_count]
                              .filter(Boolean)
                              .join(" ? ") || dash}
                          </td>
                          <td className="min-w-32">
                            <input
                              aria-label={`Supplier for ${groupLabel}, ${colour || line.material || "yarn"}`}
                              className="yarn-sheet-control"
                              maxLength={255}
                              value={draft.suppliers[line.id] ?? ""}
                              disabled={
                                saving.isLoading || sending.isLoading || locked
                              }
                              onChange={(event) =>
                                update({
                                  suppliers: {
                                    ...draft.suppliers,
                                    [line.id]: event.target.value,
                                  },
                                })
                              }
                            />
                          </td>
                          <td className="yarn-sheet-quantity">
                            <input
                              aria-label={`QTY. (PCS) for ${groupLabel}, ${colour || "yarn"}`}
                              inputMode="numeric"
                              className="yarn-sheet-control text-right"
                              value={lineQuantity(line, quantities) ?? ""}
                              disabled={
                                saving.isLoading || sending.isLoading || locked
                              }
                              onChange={(event) => {
                                const value = event.target.value
                                if (
                                  !/^\d*$/.test(value) ||
                                  !Number.isSafeInteger(Number(value))
                                )
                                  return
                                const next = { ...quantities }
                                const rowKey = `line:${line.id}`
                                if (value) next[rowKey] = Number(value)
                                else delete next[rowKey]
                                update({ quantities: next })
                              }}
                            />
                          </td>
                          <td className="text-right">
                            {weights ? (
                              pounds(weights.dozen)
                            ) : (
                              <span title="Excluded from pound totals">
                                {sheetNumber(Number(line.consumption_per_unit))}{" "}
                                {line.uom ?? "units"}/pc
                              </span>
                            )}
                          </td>
                          <td className="text-right">
                            {pounds(weights?.net, 4)}
                          </td>
                          <td className="text-right">
                            {sheetNumber(Number(line.wastage_pct))}%
                          </td>
                          <td className="text-right">
                            {pounds(weights?.gross, 0)}
                          </td>
                        </tr>
                      )
                    })}
                    <tr className="yarn-sheet-total font-semibold">
                      <th scope="row" colSpan={5} className="text-left">
                        <span className="sr-only">{groupLabel} subtotal</span>
                      </th>
                      <td className="text-right">{pounds(dozenWeight)}</td>
                      <td colSpan={3} />
                    </tr>
                  </Fragment>
                )
              })}
            </tbody>
            <tfoot className="yarn-sheet-total font-semibold">
              <tr>
                <th scope="row" colSpan={5} className="text-left">
                  TOTAL=
                </th>
                <td className="text-right">
                  {pieces == null ? dash : sheetNumber(pieces, 0)}
                </td>
                <td />
                <td className="text-right">
                  {pounds(hasExtendedWeight ? net : null, 4)}
                </td>
                <td />
                <td className="text-right">
                  {pounds(hasExtendedWeight ? gross : null, 0)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      {excluded > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Pound totals exclude {excluded === 1 ? "one row" : `${excluded} rows`}{" "}
          without a weight conversion.
        </p>
      )}
      {missingQuantity && (
        <p className="mt-2 text-xs text-muted-foreground">
          Enter 0 for any yarn row that is unused. The PO quantity counts the
          highest row quantity in each combo once.
        </p>
      )}
      {pieces === null && (
        <p className="mt-2 text-xs text-muted-foreground">
          The entered colour and size scopes overlap, so the total pieces are
          unknown.
        </p>
      )}
    </div>
  )
}
