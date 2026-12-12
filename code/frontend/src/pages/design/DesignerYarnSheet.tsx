import { Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import type {
  DesignRequest,
  DesignSheetDetails,
  ReferenceOption,
} from "@/services/linkin-api"

import { dash, shortDate } from "../budget/budget-format"
import {
  blankLine,
  lineGroup,
  makeDesignerDraft,
  type DesignerDraft,
  type LineDraft,
} from "./designer-yarn-draft"
import {
  legacyScope,
  referenceWeightFactor,
  sheetNumber,
} from "./yarn-sheet-format"
import { KILOGRAMS_PER_POUND } from "./yarn-sheet-math"

const headerFields = [
  { key: "gauge_ply", label: "Gauge & Ply", limit: 120 },
  { key: "yarn_type", label: "Yarn Type", limit: 255 },
  { key: "size_ratio", label: "Size Ratio", limit: 255 },
] as const

const yarnFields = [
  { key: "yarn_colour_name", label: "Yarn colour name", limit: 120 },
  { key: "yarn_colour_code", label: "Yarn colour code", limit: 80 },
  { key: "yarn_composition", label: "Composition", limit: 255 },
] as const

type UnitTotal = Map<string, { unit: string; net: number; gross: number }>

function displayTotals(totals: UnitTotal, field: "net" | "gross", basis = 1) {
  return (
    [...totals.values()]
      .map((total) => `${sheetNumber(total[field] * basis)} ${total.unit}`)
      .join(" + ") || dash
  )
}

export function DesignerYarnSheet({
  request,
  draft,
  onChange,
  materials,
  units,
  colours,
  sizes,
  busy,
}: {
  request: DesignRequest
  draft: DesignerDraft | null
  onChange: (draft: DesignerDraft) => void
  materials: ReferenceOption[]
  units: ReferenceOption[]
  colours: ReferenceOption[]
  sizes: ReferenceOption[]
  busy: boolean
}) {
  const [basis, setBasis] = useState(12)
  const details = draft?.details ?? request.sheet_details
  const lines =
    draft?.lines ??
    (request.lines.length ? makeDesignerDraft(request).lines : [])
  const originals = new Map(request.lines.map((line) => [line.id, line]))
  const groups = new Map<string, LineDraft[]>()
  const byUnit = new Map(units.map((unit) => [String(unit.id), unit]))
  const yarnMaterials = materials.filter(
    (material) => material.category === "Yarn"
  )
  const weightUnits = units.filter((unit) => unit.family === "weight")
  const totalsByGroup = new Map<string, UnitTotal>()

  for (const line of lines) {
    const group = lineGroup(line)
    const rows = groups.get(group) ?? []
    rows.push(line)
    groups.set(group, rows)
    const totals = totalsByGroup.get(group) ?? new Map()
    totalsByGroup.set(group, totals)
    if (!line.consumption_per_unit || !line.uom_id) continue

    const original = originals.get(line.key)
    const referenceUnit = byUnit.get(line.uom_id)
    const originalUnit =
      String(original?.uom_id) === line.uom_id ? original : undefined
    const kg =
      referenceWeightFactor(referenceUnit) ?? originalUnit?.weight_to_kg ?? null
    const unitKey = kg ? "weight" : line.uom_id
    const unit = kg
      ? "lbs"
      : (referenceUnit?.code ?? originalUnit?.uom ?? `Unit #${line.uom_id}`)
    const net =
      Number(line.consumption_per_unit) *
      (kg === null ? 1 : kg / KILOGRAMS_PER_POUND)
    const gross = net * (1 + Number(line.wastage_pct) / 100)
    const previous = totals.get(unitKey)
    totals.set(unitKey, {
      unit,
      net: (previous?.net ?? 0) + net,
      gross: (previous?.gross ?? 0) + gross,
    })
  }

  const canAverage =
    [...totalsByGroup].every(
      ([key, totals]) =>
        (key.startsWith("combo:") ||
          (key === "legacy::" && totalsByGroup.size === 1)) &&
        totals.size === 1 &&
        totals.has("weight")
    ) && totalsByGroup.size > 0
  const average = canAverage
    ? `${sheetNumber(([...totalsByGroup.values()].reduce((sum, totals) => sum + (totals.get("weight")?.net ?? 0), 0) / totalsByGroup.size) * basis)} lbs / ${basis === 12 ? "dozen" : "pc"}`
    : dash
  const hasLegacy = lines.some((line) => !line.combo_name)
  const columnCount = 10 + Number(hasLegacy) + Number(!!draft)

  const updateLine = (key: number, change: Partial<LineDraft>) => {
    if (draft)
      onChange({
        ...draft,
        lines: lines.map((line) =>
          line.key === key ? { ...line, ...change } : line
        ),
      })
  }
  const updateDetail = (key: keyof DesignSheetDetails, value: string) => {
    if (draft) onChange({ ...draft, details: { ...details, [key]: value } })
  }
  const addLine = (combo: string, scope?: LineDraft) => {
    if (draft)
      onChange({
        ...draft,
        lines: [
          ...lines,
          blankLine(
            Math.max(0, ...lines.map((line) => line.key)) + 1,
            combo,
            scope
          ),
        ],
      })
  }
  const addCombo = () => {
    let number = groups.size + 1
    let name = `Combo ${String(number).padStart(2, "0")}`
    while (groups.has(`combo:${name.toLowerCase()}`)) {
      number += 1
      name = `Combo ${String(number).padStart(2, "0")}`
    }
    addLine(name)
  }

  return (
    <div className="yarn-sheet">
      <h3 className="yarn-sheet-title">Yarn Consumption Sheet</h3>
      <div className="my-2 flex flex-wrap items-center gap-3 text-sm">
        <label>
          Weight basis{" "}
          <select
            className="ml-2 rounded border border-input bg-background p-1"
            aria-label="Consumption weight basis"
            value={basis}
            onChange={(event) => setBasis(Number(event.target.value))}
          >
            <option value={12}>Per dozen (12 garments)</option>
            <option value={1}>Per piece (1 garment)</option>
          </select>
        </label>
        <span className="text-xs text-muted-foreground">
          Design supplies the unit recipe. Order quantities stay blank for
          merchandising.
        </span>
      </div>
      <div className="yarn-sheet-header">
        <div className="yarn-sheet-meta">
          <span>Merchandiser</span>
          <span>{request.requested_by ?? dash}</span>
        </div>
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
          {draft ? (
            <input
              type="date"
              className="yarn-sheet-control"
              disabled={busy}
              value={details?.sheet_date ?? ""}
              onChange={(event) =>
                updateDetail("sheet_date", event.target.value)
              }
            />
          ) : (
            <span>
              {shortDate(details?.sheet_date ?? request.requested_at)}
            </span>
          )}
        </label>
        {headerFields.map(({ key, label, limit }) => (
          <label key={key} className="yarn-sheet-meta">
            <span>{label}</span>
            {draft ? (
              <input
                className="yarn-sheet-control"
                maxLength={limit}
                disabled={busy}
                value={details?.[key] ?? ""}
                onChange={(event) => updateDetail(key, event.target.value)}
              />
            ) : (
              <span>{details?.[key] || dash}</span>
            )}
          </label>
        ))}
        <div className="yarn-sheet-meta">
          <span>Average Weight</span>
          <span>{average}</span>
        </div>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="yarn-sheet-grid min-w-[60rem]">
          <thead>
            <tr>
              <th scope="col">Material</th>
              {hasLegacy && <th scope="col">Colour / size scope</th>}
              <th scope="col">Yarn colour name</th>
              <th scope="col">Yarn colour code</th>
              <th scope="col">Composition</th>
              <th scope="col">Yarn count</th>
              <th scope="col">Net weight / {basis === 12 ? "dozen" : "pc"}</th>
              <th scope="col">Unit</th>
              <th scope="col" className="text-right">
                Waste %
              </th>
              <th scope="col" className="text-right">
                Gross weight / {basis === 12 ? "dozen" : "pc"}
              </th>
              <th scope="col">Order qty (pcs)</th>
              {draft && (
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          {groups.size === 0 && (
            <tbody>
              <tr>
                <td colSpan={columnCount} className="text-muted-foreground">
                  No yarn lines have been entered.
                </td>
              </tr>
            </tbody>
          )}
          {[...groups].map(([group, rows]) => {
            const first = rows[0]
            const groupLabel =
              first.combo_name || "Existing colour / size scope"
            const totals = totalsByGroup.get(group) ?? new Map()
            return (
              <tbody key={first.key}>
                <tr className="yarn-sheet-group">
                  <th scope="rowgroup" colSpan={columnCount}>
                    <div className="flex items-center justify-between gap-2 text-left">
                      {draft && first.combo_name ? (
                        <input
                          key={first.combo_name}
                          aria-label="Combo name"
                          className="yarn-sheet-control max-w-52"
                          maxLength={100}
                          disabled={busy}
                          defaultValue={first.combo_name}
                          onBlur={(event) => {
                            const name = event.target.value.trim()
                            const key = `combo:${name.toLowerCase()}`
                            if (!name || (key !== group && groups.has(key))) {
                              event.target.value = first.combo_name
                              toast.error(
                                name
                                  ? "A combo already has that name."
                                  : "Enter a combo name."
                              )
                            } else if (name !== first.combo_name) {
                              onChange({
                                ...draft,
                                lines: lines.map((line) =>
                                  lineGroup(line) === group
                                    ? { ...line, combo_name: name }
                                    : line
                                ),
                              })
                            }
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              event.currentTarget.blur()
                          }}
                        />
                      ) : (
                        <span>{groupLabel}</span>
                      )}
                      {draft && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => addLine(first.combo_name, first)}
                        >
                          <Plus /> Add yarn
                        </Button>
                      )}
                    </div>
                  </th>
                </tr>
                {rows.map((line) => {
                  const original = originals.get(line.key)
                  const unit = byUnit.get(line.uom_id)
                  const materialOptions = line.combo_name
                    ? yarnMaterials
                    : materials
                  const unitOptions = line.combo_name ? weightUnits : units
                  const gross = line.consumption_per_unit
                    ? sheetNumber(
                        Number(line.consumption_per_unit) *
                          basis *
                          (1 + Number(line.wastage_pct) / 100)
                      )
                    : dash
                  return (
                    <tr key={line.key}>
                      <td className="min-w-40">
                        {draft ? (
                          <select
                            aria-label="Material"
                            className="yarn-sheet-control"
                            disabled={busy}
                            value={line.material_id}
                            onChange={(event) => {
                              const material = materialOptions.find(
                                (option) =>
                                  String(option.id) === event.target.value
                              )
                              const defaultUnit = material?.uom_id?.toString()
                              const chosenUnit =
                                defaultUnit &&
                                unitOptions.some(
                                  (item) => String(item.id) === defaultUnit
                                )
                                  ? defaultUnit
                                  : line.uom_id
                              updateLine(line.key, {
                                material_id: event.target.value,
                                uom_id: chosenUnit,
                              })
                            }}
                          >
                            <option value="">Choose material</option>
                            {line.material_id &&
                              !materialOptions.some(
                                (item) => String(item.id) === line.material_id
                              ) && (
                                <option value={line.material_id} disabled>
                                  {original?.material ??
                                    `Material #${line.material_id}`}
                                </option>
                              )}
                            {materialOptions.map((item) => (
                              <option key={item.id} value={item.id}>
                                {[item.code, item.name]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </option>
                            ))}
                          </select>
                        ) : (
                          (original?.material ??
                          original?.material_code ??
                          dash)
                        )}
                      </td>
                      {hasLegacy && (
                        <td className="min-w-32">
                          {line.combo_name ? (
                            dash
                          ) : draft ? (
                            <>
                              <select
                                aria-label="Existing colour scope"
                                className="yarn-sheet-control"
                                disabled={busy}
                                value={line.colour_id}
                                onChange={(event) =>
                                  updateLine(line.key, {
                                    colour_id: event.target.value,
                                  })
                                }
                              >
                                <option value="">Any colour</option>
                                {line.colour_id &&
                                  !colours.some(
                                    (item) => String(item.id) === line.colour_id
                                  ) && (
                                    <option value={line.colour_id}>
                                      {original?.colour ??
                                        `Colour #${line.colour_id}`}
                                    </option>
                                  )}
                                {colours.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.name ?? item.code ?? item.id}
                                  </option>
                                ))}
                              </select>
                              <select
                                aria-label="Existing size scope"
                                className="yarn-sheet-control"
                                disabled={busy}
                                value={line.size_id}
                                onChange={(event) =>
                                  updateLine(line.key, {
                                    size_id: event.target.value,
                                  })
                                }
                              >
                                <option value="">Any size</option>
                                {line.size_id &&
                                  !sizes.some(
                                    (item) => String(item.id) === line.size_id
                                  ) && (
                                    <option value={line.size_id}>
                                      {original?.size ??
                                        `Size #${line.size_id}`}
                                    </option>
                                  )}
                                {sizes.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.code ??
                                      item.name ??
                                      item.label ??
                                      item.id}
                                  </option>
                                ))}
                              </select>
                            </>
                          ) : original ? (
                            legacyScope(original)
                          ) : (
                            dash
                          )}
                        </td>
                      )}
                      {yarnFields.map(({ key, label, limit }) => (
                        <td key={key} className="min-w-28">
                          {draft ? (
                            <input
                              aria-label={label}
                              className="yarn-sheet-control"
                              maxLength={limit}
                              disabled={busy}
                              value={line[key]}
                              onChange={(event) =>
                                updateLine(line.key, {
                                  [key]: event.target.value,
                                })
                              }
                            />
                          ) : (
                            line[key] ||
                            (key === "yarn_colour_name"
                              ? original?.colour
                              : null) ||
                            dash
                          )}
                        </td>
                      ))}
                      <td className="min-w-24">
                        {draft ? (
                          <input
                            aria-label="Yarn count"
                            className="yarn-sheet-control"
                            maxLength={40}
                            disabled={busy}
                            value={line.yarn_count}
                            onChange={(event) =>
                              updateLine(line.key, {
                                yarn_count: event.target.value,
                              })
                            }
                          />
                        ) : (
                          line.yarn_count || dash
                        )}
                      </td>
                      <td className="min-w-24 text-right">
                        {draft ? (
                          <input
                            aria-label={
                              basis === 12
                                ? "Net weight per dozen"
                                : "Net weight per piece"
                            }
                            type="number"
                            min="0"
                            step="any"
                            className="yarn-sheet-control text-right"
                            disabled={busy}
                            value={
                              line.consumption_per_unit === ""
                                ? ""
                                : Number(
                                    (
                                      Number(line.consumption_per_unit) * basis
                                    ).toFixed(5)
                                  )
                            }
                            onChange={(event) =>
                              updateLine(line.key, {
                                consumption_per_unit:
                                  event.target.value === ""
                                    ? ""
                                    : String(
                                        Number(event.target.value) / basis
                                      ),
                              })
                            }
                          />
                        ) : (
                          sheetNumber(Number(line.consumption_per_unit) * basis)
                        )}
                      </td>
                      <td>
                        {draft ? (
                          <select
                            aria-label="Unit"
                            className="yarn-sheet-control min-w-16"
                            disabled={busy}
                            value={line.uom_id}
                            onChange={(event) =>
                              updateLine(line.key, {
                                uom_id: event.target.value,
                              })
                            }
                          >
                            <option value="">Unit</option>
                            {line.uom_id &&
                              !unitOptions.some(
                                (item) => String(item.id) === line.uom_id
                              ) && (
                                <option value={line.uom_id} disabled>
                                  {original?.uom ?? `Unit #${line.uom_id}`}
                                </option>
                              )}
                            {unitOptions.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.code ?? item.name ?? item.id}
                              </option>
                            ))}
                          </select>
                        ) : (
                          (original?.uom ?? unit?.code ?? dash)
                        )}
                      </td>
                      <td className="min-w-20 text-right">
                        {draft ? (
                          <input
                            aria-label="Wastage %"
                            type="number"
                            min="0"
                            max="99.99"
                            step="any"
                            className="yarn-sheet-control text-right"
                            disabled={busy}
                            value={line.wastage_pct}
                            onChange={(event) =>
                              updateLine(line.key, {
                                wastage_pct: event.target.value,
                              })
                            }
                          />
                        ) : (
                          `${sheetNumber(Number(line.wastage_pct))}%`
                        )}
                      </td>
                      <td className="text-right">{gross}</td>
                      <td aria-label="Order quantity left for merchandising" />
                      {draft && (
                        <td>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Remove yarn line"
                            disabled={busy}
                            onClick={() =>
                              onChange({
                                ...draft,
                                lines: lines.filter(
                                  (row) => row.key !== line.key
                                ),
                              })
                            }
                          >
                            <Trash2 />
                          </Button>
                        </td>
                      )}
                    </tr>
                  )
                })}
                <tr className="yarn-sheet-total font-semibold">
                  <th
                    scope="row"
                    colSpan={columnCount - 2}
                    className="text-left"
                  >
                    Subtotal / {basis === 12 ? "dozen" : "pc"}
                  </th>
                  <td colSpan={2} className="text-right">
                    Net {displayTotals(totals, "net", basis)} · Gross{" "}
                    {displayTotals(totals, "gross", basis)}
                  </td>
                </tr>
              </tbody>
            )
          })}
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {canAverage && totalsByGroup.size > 1 && (
          <p className="text-xs text-muted-foreground">
            Average uses the net weight of each combo equally.
          </p>
        )}
        {draft && !hasLegacy && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={busy}
            onClick={addCombo}
          >
            <Plus /> Add combo
          </Button>
        )}
      </div>
    </div>
  )
}
