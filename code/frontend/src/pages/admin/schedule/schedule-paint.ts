import { INTERCEPTOR_POINT, SheetInterceptorService } from "@univerjs/preset-sheets-core"
import {
  BorderStyleTypes,
  InterceptorEffectEnum,
  type ICellCustomRender,
  type ICellDataForSheetInterceptor,
  type IStyleData,
  type Univer,
} from "@univerjs/presets"

import type { ScheduleChange } from "./schedule-api"

/**
 * Changes waiting for the GM, shown on the sheet the way Excel shows tracked
 * changes.
 *
 * A cell somebody asked to change is boxed and painted, carries Excel's
 * corner mark, and reads what it says now and what was asked — 3000 → 4200 —
 * so the change can be read without opening anything. A row new to the sheet
 * is painted across, and its SL says NEW.
 *
 * All of it is drawn, never written: the cell keeps what it holds, so the
 * formula bar, typing into the cell, the formulas that read it and the file
 * downloaded from the sheet all see the approved value, and the paint cannot
 * outlive the decision.
 */

/** A cell somebody has asked to change. */
export const WAITING_CELL = "#F8CBAD"
/** A row new to the sheet. */
export const WAITING_ROW = "#FCE4D6"
/** The box round a waiting cell, and its lettering. */
export const WAITING_EDGE = "#C65911"
export const WAITING_INK = "#843C0C"
/** An order somebody asked to take off the schedule. */
export const WAITING_GONE = "#F4CCCC"
/** A cell a merchandiser has typed into on My PO and not yet sent. */
export const DRAFT_CELL = "#DDEBF7"
export const DRAFT_EDGE = "#2F5597"

export type Paint = {
  /** Waiting for the GM: one cell, or a whole new row; or typed and not sent. */
  kind: "cell" | "row" | "draft" | "gone"
  /** What the cell reads while the change waits, instead of what it holds. */
  text?: string
}

/** What a waiting cell reads: what it says now, then what was asked. */
export function waitingText(change: ScheduleChange): string {
  const shown = (value: string | null) => (value === null || value === "" ? "(blank)" : value)

  return `${shown(change.current_value)} → ${shown(change.new_value)}`
}

/** Where a cell is, as the painter looks it up. */
export function cellKey(sheetId: string, row: number, column: number): string {
  return `${sheetId}:${row}:${column}`
}

const EDGE = { s: BorderStyleTypes.MEDIUM, cl: { rgb: WAITING_EDGE } }

const DRAFT_LINE = { s: BorderStyleTypes.MEDIUM, cl: { rgb: DRAFT_EDGE } }

function styleOf(paint: Paint, own: IStyleData): IStyleData {
  if (paint.kind === "row") {
    return { ...own, bg: { rgb: WAITING_ROW } }
  }

  if (paint.kind === "gone") {
    return { ...own, bg: { rgb: WAITING_GONE }, st: { s: 1 } }
  }

  if (paint.kind === "draft") {
    return { ...own, bg: { rgb: DRAFT_CELL }, bd: { ...(own.bd ?? {}), t: DRAFT_LINE, b: DRAFT_LINE, l: DRAFT_LINE, r: DRAFT_LINE } }
  }

  return {
    ...own,
    bg: { rgb: WAITING_CELL },
    bl: 1,
    cl: { rgb: WAITING_INK },
    bd: { ...(own.bd ?? {}), t: EDGE, b: EDGE, l: EDGE, r: EDGE },
  }
}

/** Words drawn over a cell in its place, wrapped to its width, in the waiting ink. */
function lettering(text: string): ICellCustomRender {
  return {
    zIndex: 3,
    drawWith(ctx, info) {
      const { startX, startY, endX, endY } = info.primaryWithCoord
      const width = endX - startX
      const height = endY - startY
      const size = info.style?.fs ?? 10
      const line = size * 1.5

      ctx.save()
      ctx.beginPath()
      ctx.rect(startX, startY, width, height)
      ctx.clip()
      ctx.font = `bold ${size}pt ${info.style?.ff ?? "Arial"}`
      ctx.fillStyle = WAITING_INK
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"

      const lines: string[] = []
      let current = ""
      for (const word of text.split(/\s+/)) {
        const tried = current ? `${current} ${word}` : word
        if (current && ctx.measureText(tried).width > width - 6) {
          lines.push(current)
          current = word
        } else {
          current = tried
        }
      }
      if (current) lines.push(current)

      const top = startY + (height - lines.length * line) / 2 + line / 2
      lines.forEach((words, index) => ctx.fillText(words, startX + width / 2, top + index * line))
      ctx.restore()
    },
  }
}

/**
 * Paint cells on the sheet without touching them.
 *
 * @returns set() to say which cells are painted how, and dispose() to stop.
 */
export function paintWaitingCells(univer: Univer) {
  let painted = new Map<string, Paint>()

  const interceptors = univer.__getInjector().get(SheetInterceptorService)

  const look = interceptors.intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
    effect: InterceptorEffectEnum.Style,
    // After conditional formatting, so a waiting cell shows as waiting even
    // where a rule colours it too.
    priority: 100,
    handler: (cell, place, next) => {
      const paint = painted.get(cellKey(place.subUnitId, place.row, place.col))
      if (!paint) return next(cell)

      const own = cell?.s
      const style: IStyleData =
        typeof own === "string" ? (place.workbook.getStyles().get(own) ?? {}) : (own ?? {})
      const drawn: ICellDataForSheetInterceptor = { ...(cell ?? {}), s: styleOf(paint, style) }

      if (paint.kind === "cell") {
        drawn.markers = { ...(cell?.markers ?? {}), tr: { color: WAITING_EDGE, size: 7 } }
      }

      if (paint.text !== undefined) {
        drawn.fontRenderExtension = { ...(cell?.fontRenderExtension ?? {}), isSkip: true }
        drawn.customRender = [...(cell?.customRender ?? []), lettering(paint.text)]
      }

      return next(drawn)
    },
  })

  return {
    set(next: Map<string, Paint>) {
      painted = next
    },
    dispose() {
      look.dispose()
    },
  }
}
