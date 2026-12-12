import { Plus, Save } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  useGetDesignYarnBreakdownsQuery,
  useSaveDesignYarnBreakdownMutation,
  type DesignConsumptionLine,
  type DesignRequest,
  type DesignYarnBreakdown,
} from "@/services/linkin-api"

import { dash, messageOf } from "../budget/budget-format"
import { legacyScope, localSheetDate, sheetNumber } from "./yarn-sheet-format"
import { breakdownWeights, sumBreakdownPieces } from "./yarn-sheet-math"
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

function pounds(value: number | null | undefined) {
  return value === null || value === undefined
    ? dash
    : value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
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
  const draft =
    drafts[active] ??
    original ??
    blankBreakdown(
      available.some((sheet) => samePo(sheet.po_number, defaultPo))
        ? ""
        : defaultPo
    )
  const locked = (handovers.data ?? []).some(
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
      draft.quantities[line.quantity_key]
    )
    weightRows.set(line.id, weights)
    if (!weights) excluded += 1
    if (weights && weights.net !== null) {
      hasExtendedWeight = true
      net += weights.net
      gross += weights.gross ?? 0
    }
  }
  const pieces = sumBreakdownPieces([...groups.keys()], draft.quantities)
  const missingComboQuantity = [...groups.keys()].some(
    (key) => key.startsWith("combo:") && !Object.hasOwn(draft.quantities, key)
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
          quantities: Object.fromEntries(
            Object.entries(draft.quantities).filter(([key]) => groups.has(key))
          ),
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
        {available.length > 0 && (
          <label className="flex items-center gap-2 text-sm font-medium">
            Saved PO
            <select
              className="rounded-md border border-input bg-background px-2 py-1.5 text-sm"
              value={active}
              disabled={saving.isLoading}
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
            disabled={saving.isLoading}
            onClick={() => setActive(newKey)}
          >
            <Plus /> New PO breakdown
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          className="ml-auto"
          disabled={saving.isLoading || locked}
          onClick={() => void save()}
        >
          <Save /> {saving.isLoading ? "Saving…" : "Save breakdown"}
        </Button>
      </div>
      <h3 className="yarn-sheet-title">Yarn Breakdown</h3>
      <div className="my-3 flex flex-wrap items-center gap-3">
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
            missingComboQuantity ||
            !pieces
          }
          onClick={async () => {
            try {
              await sendToYarn({
                id: request.id,
                po_number: draft.po_number,
              }).unwrap()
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
          Save a named PO and every combo quantity, then approve the sheet.
          Sending locks this PO breakdown; corrections need a revision.
        </p>
      </div>
      <div className="yarn-sheet-header">
        <label className="yarn-sheet-meta">
          <span>PO No.</span>
          <input
            aria-label="PO number"
            className="yarn-sheet-control"
            placeholder="Unnamed draft"
            maxLength={40}
            value={draft.po_number}
            readOnly={active !== newKey}
            disabled={saving.isLoading || locked}
            onChange={(event) => update({ po_number: event.target.value })}
          />
        </label>
        <div className="yarn-sheet-meta">
          <span>Buyer</span>
          <span>{request.buyer ?? dash}</span>
        </div>
        <div className="yarn-sheet-meta">
          <span>Style</span>
          <span>{request.style_no ?? dash}</span>
        </div>
        <label className="yarn-sheet-meta">
          <span>Date</span>
          <input
            type="date"
            className="yarn-sheet-control"
            value={draft.calculation_date ?? ""}
            disabled={saving.isLoading || locked}
            onChange={(event) =>
              update({ calculation_date: event.target.value || null })
            }
          />
        </label>
        <div className="yarn-sheet-meta">
          <span>Total Qty (pcs)</span>
          <span aria-live="polite">
            {pieces === null ? dash : sheetNumber(pieces, 0)}
          </span>
        </div>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="yarn-sheet-grid min-w-[55rem]">
          <thead>
            <tr>
              <th scope="col">Combo</th>
              <th scope="col">Colour</th>
              <th scope="col">Composition</th>
              <th scope="col">Supplier</th>
              <th scope="col" className="text-right">
                Qty (pcs)
              </th>
              <th scope="col" className="text-right">
                Wt/dozen (lbs)
              </th>
              <th scope="col" className="text-right">
                Total net (lbs)
              </th>
              <th scope="col" className="text-right">
                Wastage %
              </th>
              <th scope="col" className="text-right">
                Total gross (lbs)
              </th>
            </tr>
          </thead>
          {[...groups].map(([key, rows]) => {
            const groupLabel = rows[0].combo_name || legacyScope(rows[0])
            return (
              <tbody key={key}>
                {rows.map((line, index) => {
                  const weights = weightRows.get(line.id)
                  const colour = [
                    line.yarn_colour_name || line.colour,
                    line.yarn_colour_code,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                  return (
                    <tr key={line.id}>
                      {index === 0 && (
                        <th
                          scope="rowgroup"
                          rowSpan={rows.length}
                          className="yarn-sheet-group text-left"
                        >
                          {groupLabel}
                        </th>
                      )}
                      <td className="min-w-32">
                        <span className="block">
                          {colour || line.material || dash}
                        </span>
                        {colour && line.material && (
                          <span className="text-xs text-muted-foreground">
                            {line.material}
                          </span>
                        )}
                      </td>
                      <td>{line.yarn_composition || dash}</td>
                      <td className="min-w-32">
                        <input
                          aria-label={`Supplier for ${groupLabel}, ${colour || line.material || "yarn"}`}
                          className="yarn-sheet-control"
                          maxLength={255}
                          value={draft.suppliers[line.id] ?? ""}
                          disabled={saving.isLoading || locked}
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
                      {index === 0 && (
                        <td
                          rowSpan={rows.length}
                          className="yarn-sheet-group min-w-24"
                        >
                          <input
                            aria-label={`Qty (pcs) for ${groupLabel}`}
                            inputMode="numeric"
                            className="yarn-sheet-control text-right"
                            value={draft.quantities[key] ?? ""}
                            disabled={saving.isLoading || locked}
                            onChange={(event) => {
                              const value = event.target.value
                              if (
                                !/^\d*$/.test(value) ||
                                !Number.isSafeInteger(Number(value))
                              )
                                return
                              const quantities = { ...draft.quantities }
                              if (value) quantities[key] = Number(value)
                              else delete quantities[key]
                              update({ quantities })
                            }}
                          />
                        </td>
                      )}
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
                      <td className="text-right">{pounds(weights?.net)}</td>
                      <td className="text-right">
                        {sheetNumber(Number(line.wastage_pct))}%
                      </td>
                      <td className="text-right">{pounds(weights?.gross)}</td>
                    </tr>
                  )
                })}
              </tbody>
            )
          })}
          <tfoot className="yarn-sheet-total font-semibold">
            <tr>
              <th scope="row" colSpan={4} className="text-left">
                Grand total
              </th>
              <td className="text-right">
                {pieces === null ? dash : sheetNumber(pieces, 0)}
              </td>
              <td />
              <td className="text-right">
                {pounds(hasExtendedWeight ? net : null)}
              </td>
              <td />
              <td className="text-right">
                {pounds(hasExtendedWeight ? gross : null)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {excluded > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Pound totals exclude {excluded === 1 ? "one row" : `${excluded} rows`}{" "}
          without a weight conversion.
        </p>
      )}
      {missingComboQuantity && (
        <p className="mt-2 text-xs text-muted-foreground">
          Enter a quantity for each combo before Yarn can use this PO. Enter 0
          for any unused combo.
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
