import { Plus, Settings2, Trash2 } from "lucide-react"
import { toast } from "sonner"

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
import {
  consumptionFromDesignerWeight,
  designerSheetWeight,
  KILOGRAMS_PER_POUND,
} from "./yarn-sheet-math"

const headerFields = [
  { key: "gauge_ply", label: "Gauge & Ply", limit: 120 },
  { key: "yarn_type", label: "Yarn Type", limit: 255 },
  { key: "size_ratio", label: "Size Ratio", limit: 255 },
] as const

const yarnFields = [
  { key: "yarn_colour_name", label: "Colour name / code", limit: 120 },
  { key: "yarn_colour_code", label: "Name (yarn reference)", limit: 80 },
] as const

type UnitTotal = Map<string, { unit: string; net: number }>

function displayTotals(totals: UnitTotal) {
  return (
    [...totals.values()]
      .map(
        (total) =>
          `${total.unit === "lbs" ? total.net.toFixed(2) : sheetNumber(total.net, 4)} ${total.unit}`
      )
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
  const details = draft?.details ?? request.sheet_details
  const lines =
    draft?.lines ??
    (request.lines.length ? makeDesignerDraft(request).lines : [])
  const originals = new Map(request.lines.map((line) => [line.id, line]))
  const groups = new Map<string, LineDraft[]>()
  const byUnit = new Map(units.map((unit) => [String(unit.id), unit]))
  const totalsByGroup = new Map<string, UnitTotal>()
  const weightFactorFor = (line: LineDraft) => {
    const original = originals.get(line.key)
    return (
      referenceWeightFactor(byUnit.get(line.uom_id)) ??
      (String(original?.uom_id) === line.uom_id
        ? original?.weight_to_kg
        : null) ??
      (!line.uom_id && line.combo_name ? KILOGRAMS_PER_POUND : null)
    )
  }

  for (const line of lines) {
    const group = lineGroup(line)
    const rows = groups.get(group) ?? []
    rows.push(line)
    groups.set(group, rows)
    const totals = totalsByGroup.get(group) ?? new Map()
    totalsByGroup.set(group, totals)
    const value = Number(line.consumption_per_unit)
    if (!Number.isFinite(value) || value <= 0) continue

    const original = originals.get(line.key)
    const referenceUnit = byUnit.get(line.uom_id)
    const originalUnit =
      String(original?.uom_id) === line.uom_id ? original : undefined
    const kg = weightFactorFor(line)
    const unitKey = kg ? "weight" : line.uom_id
    const unit = kg
      ? "lbs"
      : (referenceUnit?.code ?? originalUnit?.uom ?? `Unit #${line.uom_id}`)
    const net = designerSheetWeight(value, kg)
    const previous = totals.get(unitKey)
    totals.set(unitKey, {
      unit,
      net: (previous?.net ?? 0) + net,
    })
  }

  const populatedTotals = [...totalsByGroup].filter(([, totals]) => totals.size)
  const canAverage =
    populatedTotals.length > 0 &&
    populatedTotals.every(
      ([key, totals]) =>
        (key.startsWith("combo:") ||
          (key === "legacy::" && populatedTotals.length === 1)) &&
        totals.size === 1 &&
        totals.has("weight")
    )
  const average = canAverage
    ? `${(populatedTotals.reduce((sum, [, totals]) => sum + (totals.get("weight")?.net ?? 0), 0) / populatedTotals.length).toFixed(2)} lbs`
    : dash
  const hasLegacy = lines.some((line) => !line.combo_name)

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
            Math.max(0, ...lines.map((line) => line.key), ...originals.keys()) +
              1,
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
      <h3 className="yarn-sheet-title">Yarn Consumption</h3>
      <div className="yarn-sheet-header yarn-sheet-designer-header">
        <div className="yarn-sheet-meta">
          <span>Merchandiser name</span>
          <span>{request.requested_by ?? dash}</span>
        </div>
        <div className="yarn-sheet-meta">
          <span>Buyer name</span>
          <span>{request.buyer ?? dash}</span>
        </div>
        <div className="yarn-sheet-meta">
          <span>Style name</span>
          <span>{request.style_name || request.style_no || dash}</span>
        </div>
        <label className="yarn-sheet-meta yarn-sheet-designer-date">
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
          <label
            key={key}
            className={`yarn-sheet-meta yarn-sheet-designer-${key}`}
          >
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
        <div className="yarn-sheet-meta yarn-sheet-designer-average">
          <span>Average Weight</span>
          <span>{average}</span>
        </div>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="yarn-sheet-grid yarn-sheet-paper">
          <caption className="caption-bottom pt-2 text-left text-xs text-muted-foreground">
            Combo 01: weight in lbs per dozen · Combo 02: wastage % · Combo
            03–05: yarn composition and count
          </caption>
          <colgroup>
            <col className="w-[26%]" />
            <col className="w-[7%]" />
            <col className="w-[11%]" />
            <col className="w-[11%]" />
            <col className="w-[13%]" />
            <col className="w-[13%]" />
            <col className="w-[19%]" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">COLOUR NAME/CODE</th>
              <th scope="col">NAME</th>
              <th scope="col">
                <abbr title="Weight in pounds per dozen">COMBO 01</abbr>
              </th>
              <th scope="col">
                <abbr title="Wastage percentage">COMBO 02</abbr>
              </th>
              <th scope="col">
                <abbr title="Yarn composition and count">COMBO 03</abbr>
              </th>
              <th scope="col">
                <abbr title="Yarn composition and count">COMBO 04</abbr>
              </th>
              <th scope="col">
                <abbr title="Yarn composition and count">COMBO 05</abbr>
              </th>
            </tr>
          </thead>
          {groups.size === 0 && (
            <tbody>
              <tr>
                <td colSpan={7}>No yarn lines have been entered.</td>
              </tr>
            </tbody>
          )}
          {[...groups].map(([group, rows]) => {
            const first = rows[0]
            const totals = totalsByGroup.get(group) ?? new Map()
            return (
              <tbody key={first.key}>
                {first.combo_name && (
                  <tr className="yarn-sheet-group">
                    <th colSpan={7} scope="rowgroup" className="text-left">
                      {draft ? (
                        <input
                          key={first.combo_name}
                          aria-label={`Combo title for ${first.combo_name}`}
                          className="yarn-sheet-control max-w-64 font-semibold"
                          defaultValue={first.combo_name}
                          maxLength={100}
                          disabled={busy}
                          onBlur={(event) => {
                            const name = event.currentTarget.value.trim()
                            const key = lineGroup({
                              ...first,
                              combo_name: name,
                            })
                            if (!name || (key !== group && groups.has(key))) {
                              event.currentTarget.value = first.combo_name
                              if (name)
                                toast.error(
                                  "This combo title is already in use."
                                )
                              return
                            }
                            event.currentTarget.value = name
                            if (name !== first.combo_name) {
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
                            if (event.key === "Enter") {
                              event.preventDefault()
                              event.currentTarget.blur()
                            }
                          }}
                        />
                      ) : (
                        first.combo_name
                      )}
                    </th>
                  </tr>
                )}
                {rows.map((line) => {
                  const original = originals.get(line.key)
                  const unit = byUnit.get(line.uom_id)
                  const weightFactor = weightFactorFor(line)
                  const weight = line.consumption_per_unit
                    ? designerSheetWeight(
                        Number(line.consumption_per_unit),
                        weightFactor
                      )
                    : null
                  const composition = [line.yarn_composition, line.yarn_count]
                    .filter(Boolean)
                    .join(" ? ")
                  return (
                    <tr key={line.key}>
                      {yarnFields.map(({ key, label, limit }) => (
                        <td key={key}>
                          {draft ? (
                            <input
                              aria-label={label}
                              className="yarn-sheet-control text-center"
                              maxLength={limit}
                              placeholder={
                                key === "yarn_colour_name" ? "Silver Mink" : "A"
                              }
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
                      <td>
                        {draft ? (
                          <input
                            aria-label={
                              weightFactor === null
                                ? "Consumption per piece"
                                : "Weight in pounds per dozen"
                            }
                            type="number"
                            min="0"
                            step="any"
                            placeholder="4.06"
                            className="yarn-sheet-control text-center"
                            disabled={busy}
                            value={
                              weight === null ? "" : Number(weight.toFixed(6))
                            }
                            onChange={(event) => {
                              const value = event.target.value
                              updateLine(line.key, {
                                consumption_per_unit:
                                  value === ""
                                    ? ""
                                    : String(
                                        consumptionFromDesignerWeight(
                                          Number(value),
                                          weightFactor
                                        )
                                      ),
                              })
                            }}
                          />
                        ) : weight === null ? (
                          dash
                        ) : (
                          sheetNumber(weight, 5)
                        )}
                        {weightFactor === null && line.uom_id && (
                          <span className="block text-xs text-muted-foreground">
                            {unit?.code ?? original?.uom}/pc
                          </span>
                        )}
                      </td>
                      <td>
                        {draft ? (
                          <div className="flex items-center">
                            <input
                              aria-label="Wastage percentage"
                              type="number"
                              min="0"
                              max="99.99"
                              step="any"
                              className="yarn-sheet-control text-center"
                              disabled={busy}
                              value={line.wastage_pct}
                              onChange={(event) =>
                                updateLine(line.key, {
                                  wastage_pct: event.target.value,
                                })
                              }
                            />
                            <span aria-hidden="true">%</span>
                          </div>
                        ) : (
                          `${sheetNumber(Number(line.wastage_pct))}%`
                        )}
                      </td>
                      <td colSpan={3} className="text-left">
                        {draft ? (
                          <>
                            <div className="flex items-start gap-1">
                              <textarea
                                aria-label="Yarn composition and count"
                                className="yarn-sheet-control min-h-8 resize-y"
                                rows={1}
                                maxLength={255}
                                placeholder="65% Recycled Polyester, 14% Acrylic ? 1/12 NM"
                                disabled={busy}
                                value={line.yarn_composition}
                                onChange={(event) =>
                                  updateLine(line.key, {
                                    yarn_composition: event.target.value,
                                  })
                                }
                              />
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
                            </div>
                            {line.combo_name && line.yarn_count && (
                              <span className="block px-2 text-xs text-muted-foreground">
                                {line.yarn_count}
                              </span>
                            )}
                            {!line.combo_name && (
                              <details className="yarn-sheet-line-details">
                                <summary>
                                  <Settings2 className="inline size-3" />{" "}
                                  {line.material_id
                                    ? "Material details"
                                    : "Select material"}
                                </summary>
                                <div className="grid gap-2 p-2 sm:grid-cols-2">
                                  <label className="min-w-0 sm:col-span-2">
                                    Material
                                    <select
                                      className="yarn-sheet-control"
                                      disabled={busy}
                                      value={line.material_id}
                                      onChange={(event) => {
                                        const material = materials.find(
                                          (item) =>
                                            String(item.id) ===
                                            event.target.value
                                        )
                                        updateLine(line.key, {
                                          material_id: event.target.value,
                                          uom_id:
                                            line.uom_id ||
                                            material?.uom_id?.toString() ||
                                            "",
                                        })
                                      }}
                                    >
                                      <option value="">Choose material</option>
                                      {line.material_id &&
                                        !materials.some(
                                          (item) =>
                                            String(item.id) === line.material_id
                                        ) && (
                                          <option
                                            value={line.material_id}
                                            disabled
                                          >
                                            {original?.material ??
                                              line.material_id}
                                          </option>
                                        )}
                                      {materials.map((item) => (
                                        <option key={item.id} value={item.id}>
                                          {[item.code, item.name]
                                            .filter(Boolean)
                                            .join(" ? ")}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label>
                                    Unit
                                    <select
                                      className="yarn-sheet-control"
                                      disabled={busy}
                                      value={line.uom_id}
                                      onChange={(event) =>
                                        updateLine(line.key, {
                                          uom_id: event.target.value,
                                        })
                                      }
                                    >
                                      <option value="">Choose unit</option>
                                      {line.uom_id &&
                                        !byUnit.has(line.uom_id) && (
                                          <option value={line.uom_id}>
                                            {original?.uom ?? line.uom_id}
                                          </option>
                                        )}
                                      {units.map((item) => (
                                        <option key={item.id} value={item.id}>
                                          {item.code ?? item.name ?? item.id}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label>
                                    Colour scope
                                    <select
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
                                          (item) =>
                                            String(item.id) === line.colour_id
                                        ) && (
                                          <option value={line.colour_id}>
                                            {original?.colour ?? line.colour_id}
                                          </option>
                                        )}
                                      {colours.map((item) => (
                                        <option key={item.id} value={item.id}>
                                          {item.name ?? item.code ?? item.id}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label>
                                    Size scope
                                    <select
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
                                          (item) =>
                                            String(item.id) === line.size_id
                                        ) && (
                                          <option value={line.size_id}>
                                            {original?.size ?? line.size_id}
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
                                  </label>
                                  {original?.yarn_count && (
                                    <label>
                                      Yarn count
                                      <input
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
                                    </label>
                                  )}
                                </div>
                              </details>
                            )}
                          </>
                        ) : (
                          <>
                            <span>{composition || dash}</span>
                            {!line.combo_name && original && (
                              <span className="block text-xs text-muted-foreground">
                                {legacyScope(original)}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
                <tr className="yarn-sheet-total font-semibold">
                  <td />
                  <th scope="row">T.T.L.</th>
                  <td colSpan={2} className="text-left whitespace-nowrap">
                    {displayTotals(totals)}
                  </td>
                  <td colSpan={3}>
                    {draft && (
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => addLine(first.combo_name, first)}
                        >
                          <Plus /> Add yarn
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              </tbody>
            )
          })}
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {canAverage && populatedTotals.length > 1 && (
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
