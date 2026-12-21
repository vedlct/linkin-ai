import type { DesignRequest, DesignSheetDetails } from "@/services/linkin-api"

import { localSheetDate } from "./yarn-sheet-format"

export type LineDraft = {
  key: number
  sourceItemId?: number
  material_id: string
  uom_id: string
  colour_id: string
  size_id: string
  yarn_count: string
  combo_name: string
  yarn_colour_name: string
  yarn_colour_code: string
  yarn_composition: string
  consumption_per_unit: string
  wastage_pct: string
  remarks: string | null
}

export type DesignerDraft = {
  details: DesignSheetDetails
  lines: LineDraft[]
}

export function blankLine(
  key: number,
  combo: string,
  scope?: LineDraft
): LineDraft {
  return {
    key,
    combo_name: combo,
    material_id: "",
    uom_id: "",
    colour_id: scope?.colour_id ?? "",
    size_id: scope?.size_id ?? "",
    yarn_count: "",
    yarn_colour_name: "",
    yarn_colour_code: "",
    yarn_composition: "",
    consumption_per_unit: "",
    wastage_pct: "0",
    remarks: null,
  }
}

export function makeDesignerDraft(request: DesignRequest): DesignerDraft {
  return {
    details: request.sheet_details ?? { sheet_date: localSheetDate() },
    lines: request.lines.length
      ? request.lines.map((line) => ({
          key: line.id,
          sourceItemId: line.id,
          material_id: String(line.material_id),
          uom_id: String(line.uom_id),
          colour_id: line.colour_id?.toString() ?? "",
          size_id: line.size_id?.toString() ?? "",
          yarn_count: line.yarn_count ?? "",
          combo_name: line.combo_name ?? "",
          yarn_colour_name: line.yarn_colour_name ?? "",
          yarn_colour_code: line.yarn_colour_code ?? "",
          yarn_composition: line.yarn_composition ?? "",
          consumption_per_unit: String(line.consumption_per_unit),
          wastage_pct: String(line.wastage_pct),
          remarks: line.remarks,
        }))
      : [blankLine(1, "Combo 01")],
  }
}

export function lineGroup(line: LineDraft) {
  return line.combo_name
    ? `combo:${line.combo_name.trim().toLowerCase()}`
    : `legacy:${line.colour_id}:${line.size_id}`
}
