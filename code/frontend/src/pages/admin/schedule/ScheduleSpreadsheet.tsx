import { useEffect, useRef, useState } from "react"
import { useLocation } from "react-router"
import { UniverSheetsConditionalFormattingPreset } from "@univerjs/preset-sheets-conditional-formatting"
import conditionalFormattingEnUS from "@univerjs/preset-sheets-conditional-formatting/locales/en-US"
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core"
import coreEnUS from "@univerjs/preset-sheets-core/locales/en-US"
import { UniverSheetsDataValidationPreset } from "@univerjs/preset-sheets-data-validation"
import dataValidationEnUS from "@univerjs/preset-sheets-data-validation/locales/en-US"
import { UniverSheetsDrawingPreset } from "@univerjs/preset-sheets-drawing"
import drawingEnUS from "@univerjs/preset-sheets-drawing/locales/en-US"
import { UniverSheetsFilterPreset } from "@univerjs/preset-sheets-filter"
import filterEnUS from "@univerjs/preset-sheets-filter/locales/en-US"
import { UniverSheetsFindReplacePreset } from "@univerjs/preset-sheets-find-replace"
import findReplaceEnUS from "@univerjs/preset-sheets-find-replace/locales/en-US"
import { UniverSheetsHyperLinkPreset } from "@univerjs/preset-sheets-hyper-link"
import hyperLinkEnUS from "@univerjs/preset-sheets-hyper-link/locales/en-US"
import { UniverSheetsNotePreset } from "@univerjs/preset-sheets-note"
import noteEnUS from "@univerjs/preset-sheets-note/locales/en-US"
import { UniverSheetsSortPreset } from "@univerjs/preset-sheets-sort"
import sortEnUS from "@univerjs/preset-sheets-sort/locales/en-US"
import { UniverSheetsTablePreset } from "@univerjs/preset-sheets-table"
import tableEnUS from "@univerjs/preset-sheets-table/locales/en-US"
import { CommandType, createUniver, LocaleType, mergeLocales, type IWorkbookData } from "@univerjs/presets"

import "@univerjs/preset-sheets-core/lib/index.css"
import "@univerjs/preset-sheets-filter/lib/index.css"
import "@univerjs/preset-sheets-sort/lib/index.css"
import "@univerjs/preset-sheets-find-replace/lib/index.css"
import "@univerjs/preset-sheets-conditional-formatting/lib/index.css"
import "@univerjs/preset-sheets-data-validation/lib/index.css"
import "@univerjs/preset-sheets-hyper-link/lib/index.css"
import "@univerjs/preset-sheets-note/lib/index.css"
import "@univerjs/preset-sheets-drawing/lib/index.css"
import "@univerjs/preset-sheets-table/lib/index.css"

import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { toApiError } from "@/lib/api"

import {
  approveChange,
  loadChanges,
  loadSchedule,
  colourRow,
  rejectChange,
  saveSchedule,
  type ScheduleChange,
} from "./schedule-api"
import { ApprovalsLegend, ApprovalsPanel, ChangeHoverCard } from "./schedule-approvals"
import { cellKey, paintWaitingCells, waitingText, type Paint } from "./schedule-paint"
import { downloadAsExcel } from "./schedule-export"
import { monthOfSheet, sheetNameOfMonth } from "./schedule-fields"
import { bringPicturesIn, emptyShelf, takePicturesOut } from "./schedule-pictures"
import { ScheduleSync } from "./schedule-sync"

/**
 * The master schedule, as a spreadsheet.
 *
 * Everything the planners do to this workbook in Excel they can do here:
 * formulas, formatting, merging, sorting, filtering, find and replace, notes,
 * inserting and deleting rows and columns, new sheets. That part is Univer, an
 * open-source spreadsheet, and this component does nothing to it but open the
 * workbook in it.
 *
 * What this adds is that the month sheets are the order book. A pause in
 * typing is the moment the sheet is compared with the orders: what changed on
 * the sheet goes to the orders, and the workbook itself is saved. Nobody
 * presses a save button, because nobody working in a sheet all day should have
 * to remember one.
 */

type Status =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "saved"; tied: number }
  | { kind: "saving" }
  | { kind: "retrying"; message: string }
  | { kind: "stale"; message: string }
  | { kind: "viewing"; tied: number }

type Question =
  | { kind: "remove"; rows: string[]; answer: (yes: boolean) => void }
  | { kind: "create"; count: number; sheets: string[]; answer: (yes: boolean) => void }

/** How long after the last keystroke the sheet is compared with the orders. */
const PAUSE = 900

/** Changes that are the spreadsheet working, not somebody changing it. */
const NOT_AN_EDIT = /^(formula\.|sheet\.mutation\.set-worksheet-row-auto-height|doc\.)/

function emptyWorkbook(): Partial<IWorkbookData> {
  return { id: "master-schedule", name: "MASTER SCHEDULE", sheetOrder: [], sheets: {}, styles: {} }
}

/** How often a read-only copy looks for the GM's latest save. */
const LOOK_AGAIN = 60000

/** How often the sheet looks for changes newly waiting for the GM. */
const LOOK_FOR_CHANGES = 30000

/** What the sheet can do about waiting changes, once it is open. */
type Approvals = {
  /** Go to the cell a change is for. */
  show: (change: ScheduleChange) => void
  /** Read what is waiting again — after a decision, the sheet too. */
  refresh: (sheetToo: boolean) => Promise<void>
}

/**
 * @param editable Whether this person keeps the schedule (the GM, the
 *   administrator) or reads it. Read-only, the sheet still shows what the
 *   orders say now; it simply never writes anything back.
 */
/** The sheet's colour key, as the bar offers it. */
const COLOURS: { value: string; label: string; fill: string }[] = [
  { value: "follow-up", label: "Green — follow up", fill: "#92D050" },
  { value: "pre-booking", label: "Grey — pre-booking", fill: "#BFBFBF" },
  { value: "new-insert", label: "Yellow — new insert", fill: "#FFFF00" },
  { value: "amendment", label: "Blue — amendment", fill: "#BDD7EE" },
  { value: "cancelled", label: "Red — cancelled", fill: "#FF0000" },
]

export default function ScheduleSpreadsheet({
  editable,
  colours = [],
  lettering = false,
}: {
  editable: boolean
  /** The colours this reader may paint rows with, from the bar: management every one, a merchandiser yellow and blue. */
  colours?: string[]
  /** Whether they may turn the red lettering on and off. */
  lettering?: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const rowPainter = useRef<((change: { schedule_highlight?: string | null; schedule_awareness?: boolean }) => Promise<void>) | null>(null)
  const [painting, setPainting] = useState(false)
  const [status, setStatus] = useState<Status>({ kind: "loading" })
  const [refused, setRefused] = useState<string[]>([])
  const [question, setQuestion] = useState<Question | null>(null)
  const [downloading, setDownloading] = useState(false)
  const download = useRef<(() => Promise<void>) | null>(null)
  const [changes, setChanges] = useState<ScheduleChange[]>([])
  const [panelOpen, setPanelOpen] = useState(false)
  const [focused, setFocused] = useState<number | null>(null)
  const approvals = useRef<Approvals | null>(null)
  // The note shown on a waiting cell while the pointer is on it.
  const [hover, setHover] = useState<{ ids: number[]; x: number; y: number } | null>(null)
  const pointer = useRef({ x: 0, y: 0 })
  const overCard = useRef(false)
  const hideTimer = useRef<number | undefined>(undefined)
  const location = useLocation()
  const followedLink = useRef<string | null>(null)

  // Opened from a notification while the sheet is already open: look again,
  // which goes to the change the link is about.
  useEffect(() => {
    void approvals.current?.refresh(false)
  }, [location.search])

  const decide = async (action: () => Promise<void>, done: string) => {
    try {
      await action()
      toast.success(done)
    } catch (error) {
      toast.error(toApiError(error).message)
    }

    await approvals.current?.refresh(true)
  }

  const onDownload = () => {
    if (!download.current || downloading) return

    setDownloading(true)
    void download.current()
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "The file could not be written."))
      .finally(() => setDownloading(false))
  }

  useEffect(() => {
    let closed = false
    let close = () => {}

    const ask = {
      remove: (rows: string[]) =>
        new Promise<boolean>((answer) => setQuestion({ kind: "remove", rows, answer })),
      create: (count: number, sheets: string[]) =>
        new Promise<boolean>((answer) => setQuestion({ kind: "create", count, sheets, answer })),
    }

    void (async () => {
      let loaded
      const pictures = emptyShelf()

      try {
        loaded = await loadSchedule()

        if (loaded.document) {
          loaded.document.snapshot = await bringPicturesIn(loaded.document.snapshot, pictures)
        }
      } catch (error) {
        if (!closed) setStatus({ kind: "failed", message: toApiError(error).message })
        return
      }

      if (closed || !host.current) return

      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: {
          [LocaleType.EN_US]: mergeLocales(
            coreEnUS, filterEnUS, sortEnUS, findReplaceEnUS, conditionalFormattingEnUS,
            dataValidationEnUS, hyperLinkEnUS, noteEnUS, drawingEnUS, tableEnUS
          ),
        },
        presets: [
          UniverSheetsCorePreset({ container: host.current }),
          UniverSheetsFilterPreset(),
          UniverSheetsSortPreset(),
          UniverSheetsFindReplacePreset(),
          UniverSheetsConditionalFormattingPreset(),
          UniverSheetsDataValidationPreset(),
          UniverSheetsHyperLinkPreset(),
          UniverSheetsNotePreset(),
          UniverSheetsDrawingPreset(),
          UniverSheetsTablePreset(),
        ],
      })

      const book = univerAPI.createWorkbook(loaded.document?.snapshot ?? emptyWorkbook())
      const sync = new ScheduleSync(
        univerAPI, book, loaded.columns, loaded.key,
        loaded.document?.sync ?? { rows: {}, order: {}, seen: {} }, ask
      )

      // Changes waiting for the GM: painted on the sheet as it is drawn, never
      // written into it. Which changes a painted cell is for, to find them
      // again when somebody points at it or clicks on it.
      const painter = paintWaitingCells(univer)
      let changeAt = new Map<string, number[]>()
      let placeOf = new Map<number, { sheet: ReturnType<typeof book.getActiveSheet>; row: number; column: number }>()

      const paint = (list: ScheduleChange[]) => {
        const where = sync.whereIs()
        const paints = new Map<string, Paint>()
        const at = new Map<string, number[]>()
        const mark = (key: string, paint: Paint, id: number) => {
          paints.set(key, paint)
          at.set(key, [...(at.get(key) ?? []), id])
        }
        const places = new Map<number, { sheet: ReturnType<typeof book.getActiveSheet>; row: number; column: number }>()

        // Whole new rows first, so a cell asked about on one shows as a cell.
        const ordered = [...list].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "new_row" ? -1 : 1))

        for (const change of ordered) {
          const place = where.get(change.po_id)
          if (!place) continue

          const id = place.sheet.getSheetId()
          const first = place.at.sl ?? place.at.buyer_name ?? 0

          if (change.kind === "new_row" || change.kind === "remove_row") {
            const kind = change.kind === "new_row" ? "row" : "gone"
            const text = change.kind === "new_row" ? "NEW" : "DELETE?"

            for (const column of Object.values(place.at)) {
              mark(cellKey(id, place.row, column), column === first ? { kind, text } : { kind }, change.request_id)
            }

            places.set(change.request_id, { sheet: place.sheet, row: place.row, column: first })
            continue
          }

          // Row colour, red lettering and month are the row's, shown on SL,
          // which keeps its number; a column's cell reads now → asked.
          const own = change.column ? place.at[change.column] : undefined
          const column = own ?? first
          mark(cellKey(id, place.row, column), own === undefined ? { kind: "cell" } : { kind: "cell", text: waitingText(change) }, change.request_id)
          places.set(change.request_id, { sheet: place.sheet, row: place.row, column })
        }

        painter.set(paints)
        changeAt = at
        placeOf = places
        book.getActiveSheet().refreshCanvas()
      }

      const readChanges = async () => {
        const list = await loadChanges()
        if (closed) return list

        setChanges(list)
        paint(list)

        // Opened from a notification: go straight to the change it is about.
        const link = window.location.search
        const asked = Number(new URLSearchParams(link).get("change"))
        const target = asked && followedLink.current !== link ? list.find((change) => change.request_id === asked) : undefined

        if (target) {
          followedLink.current = link
          approvals.current?.show(target)
          setPanelOpen(true)
        }

        return list
      }

      let version = loaded.version
      let unsaved = false
      let running = false
      let again = false
      let stopped = false
      let timer: number | undefined
      let lastRead = Date.now()

      const soon = (wait = PAUSE) => {
        window.clearTimeout(timer)
        // Somebody reading the schedule changes nothing on it, so there is
        // nothing to send and nothing to save.
        if (!stopped && editable) timer = window.setTimeout(() => void settle(), wait)
      }

      /** Compare the sheet with the orders, then save the workbook. */
      const settle = async () => {
        if (stopped) return
        if (running) {
          again = true
          return
        }

        running = true
        setStatus({ kind: "saving" })

        try {
          const report = await sync.push()

          if (report.pullAgain) {
            sync.pull((await loadSchedule(true)).months)
            lastRead = Date.now()
          }

          if (report.refused.length > 0) setRefused(report.refused)
          else if (report.sent > 0) setRefused([])

          const changed = report.sent + report.created + report.removed + report.reordered > 0

          if (unsaved || changed) {
            unsaved = false
            version = await saveSchedule(
              { snapshot: await takePicturesOut(book.save(), pictures), sync: sync.state },
              version
            )
          }

          if (!closed) setStatus({ kind: "saved", tied: sync.tied })
        } catch (error) {
          const problem = toApiError(error)

          if (problem.code === "workbook_moved_on") {
            // Somebody else saved. Carrying on would overwrite their work.
            stopped = true
            if (!closed) setStatus({ kind: "stale", message: problem.message })
          } else {
            unsaved = true
            if (!closed) setStatus({ kind: "retrying", message: problem.message })
            soon(6000)
          }
        } finally {
          running = false

          if (again) {
            again = false
            soon(200)
          }
        }
      }

      const listening = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
        if (event.type !== CommandType.MUTATION || NOT_AN_EDIT.test(event.id)) {
          // A formula that has just been worked out can change what a tied row
          // says, so it is worth a look — but it is not something to save.
          if (event.id === "formula.mutation.set-formula-calculation-result" && !sync.writing) soon()
          return
        }

        unsaved = true
        if (!sync.writing) soon()
      })

      // Read-only: when the GM saves, say so, and offer the new version.
      const lookAgain = () => {
        if (stopped || editable) return

        void loadSchedule(true)
          .then((fresh) => {
            if (stopped || fresh.version === version) return

            stopped = true
            setStatus({ kind: "stale", message: "The schedule has been changed since you opened it. Reload to see the latest." })
          })
          .catch(() => {})
      }
      const watching = editable ? undefined : window.setInterval(lookAgain, LOOK_AGAIN)
      const lookingForChanges = window.setInterval(() => void readChanges().catch(() => {}), LOOK_FOR_CHANGES)

      // A click on a waiting cell opens what is waiting on it.
      const clicking = univerAPI.addEvent(univerAPI.Event.CellClicked, (params) => {
        const ids = changeAt.get(cellKey(params.worksheet.getSheetId(), params.row, params.column))
        if (ids === undefined) return

        setFocused(ids[0])
        setPanelOpen(true)
      })

      // Pointing at a waiting cell shows who asked for what, as Excel shows a
      // note; moving off it puts the note away, unless the pointer went into it.
      const hovering = univerAPI.addEvent(univerAPI.Event.CellHover, (params) => {
        const ids = changeAt.get(cellKey(params.worksheet.getSheetId(), params.row, params.column))
        window.clearTimeout(hideTimer.current)

        if (ids !== undefined) {
          setHover({ ids, x: pointer.current.x, y: pointer.current.y })
          return
        }

        hideTimer.current = window.setTimeout(() => {
          if (!overCard.current) setHover(null)
        }, 350)
      })

      // Read-only, but allowed to colour: paint the selected rows' orders, and
      // bring the sheet up to date with them.
      rowPainter.current = async (change) => {
        const sheet = book.getActiveSheet()
        const range = sheet.getSelection()?.getActiveRange()?.getRange()
        if (!range) {
          toast.info("Click a row on the sheet first, then pick its colour.")
          return
        }
        const orders = new Set<number>()
        for (let row = range.startRow; row <= Math.min(range.endRow, range.startRow + 200); row++) {
          const po = sync.orderAt(sheet, row)
          if (po !== null) orders.add(po)
        }
        if (orders.size === 0) {
          toast.info("That row is not an order. Click a row with a buyer and a style on it.")
          return
        }
        let done = 0
        for (const po of orders) {
          try {
            await colourRow(po, change)
            done++
          } catch (error) {
            const message = (error as { response?: { data?: { message?: string } } }).response?.data?.message
            toast.error(message ?? "The colour could not be saved.")
            break
          }
        }
        if (done === 0) return
        const fresh = await loadSchedule(true)
        book.setEditable(true)
        try {
          sync.pull(fresh.months)
        } finally {
          book.setEditable(false)
        }
        toast.success(`${done} row${done === 1 ? "" : "s"} coloured.`, {
          description: "The people it concerns are notified.",
        })
      }

      approvals.current = {
        show: (change) => {
          const place = placeOf.get(change.request_id)
          setFocused(change.request_id)
          if (!place) return

          book.setActiveSheet(place.sheet)
          place.sheet.getRange(place.row, place.column).activate()
          place.sheet.scrollToCell(Math.max(0, place.row - 3), Math.max(0, place.column - 2))
        },
        refresh: async (sheetToo) => {
          // A decision changed the orders; the sheet shows the orders, so it
          // is brought up to date and saved — once anything already under
          // way has finished.
          if (sheetToo && editable && !stopped) {
            while (running) await new Promise((resolve) => window.setTimeout(resolve, 150))

            sync.pull((await loadSchedule(true)).months)
            lastRead = Date.now()
            unsaved = true
            soon(200)
          }

          await readChanges().catch(() => {})
        },
      }

      // What changed on the orders while this tab was in the background.
      const onFocus = () => {
        if (!editable) {
          lookAgain()
          return
        }

        if (stopped || running || unsaved || Date.now() - lastRead < 30000) return

        lastRead = Date.now()
        void loadSchedule(true)
          .then((fresh) => {
            if (stopped || running) return

            if (fresh.version !== version) {
              stopped = true
              setStatus({
                kind: "stale",
                message: "Somebody else has saved the schedule since you opened it. Reload to see their changes.",
              })
              return
            }

            sync.pull(fresh.months)
            if (unsaved) soon(200)
          })
          .catch(() => {})
      }

      const onLeave = (event: BeforeUnloadEvent) => {
        if (unsaved || running) event.preventDefault()
      }

      window.addEventListener("focus", onFocus)
      window.addEventListener("beforeunload", onLeave)

      close = () => {
        stopped = true
        window.clearTimeout(timer)
        window.clearInterval(watching)
        window.clearInterval(lookingForChanges)
        clicking.dispose()
        hovering.dispose()
        window.clearTimeout(hideTimer.current)
        painter.dispose()
        approvals.current = null
        window.removeEventListener("focus", onFocus)
        window.removeEventListener("beforeunload", onLeave)
        listening.dispose()
        univer.dispose()
      }

      if (closed) {
        close()
        return
      }

      // The sheet opens showing what the orders say now, not what they said
      // when it was last saved.
      window.setTimeout(() => {
        if (stopped) return

        try {
          sync.pull(loaded.months)

          // It opens on the month the factory is in, the way a person opening
          // the workbook goes straight to it.
          const thisMonth = sheetNameOfMonth(new Date().toISOString().slice(0, 7))
          const opensOn =
            book.getSheetByName(thisMonth) ??
            book.getSheets().find((sheet) => monthOfSheet(sheet.getSheetName()) !== null)

          if (opensOn) book.setActiveSheet(opensOn)

          // What is waiting for the GM, painted on — and for the GM, open
          // beside the sheet when there is anything to decide.
          void readChanges().catch(() => {})

          if (editable) {
            setStatus({ kind: "saved", tied: sync.tied })
            soon(300)
          } else {
            // After the sheet has been brought up to date with the orders:
            // from here on nobody reading it can type into it.
            book.setEditable(false)
            setStatus({ kind: "viewing", tied: sync.tied })
          }
        } catch (error) {
          setStatus({ kind: "failed", message: error instanceof Error ? error.message : String(error) })
        }
      }, 400)

      download.current = () => {
        const stamp = new Date().toISOString().slice(0, 10).split("-").reverse().join(".")
        return downloadAsExcel(book, `MASTER SCHEDULE; UPDATE DATED ${stamp}.xlsx`)
      }

      // For looking at what the sheet is doing while testing it.
      ;(window as unknown as { __schedule?: unknown }).__schedule = { univerAPI, book, sync }
    })()

    return () => {
      closed = true
      close()
    }
  }, [editable])

  const answer = (yes: boolean) => {
    question?.answer(yes)
    setQuestion(null)
  }

  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col overflow-hidden rounded-md border border-border bg-background">
      <div className="flex h-8 shrink-0 items-center gap-3 border-b border-border bg-muted/50 px-3 text-xs">
        <span className="font-semibold tracking-wide">MASTER SCHEDULE</span>
        <StatusLine status={status} />
        <button
          type="button"
          onClick={() => setPanelOpen((open) => !open)}
          aria-pressed={panelOpen}
          className={
            changes.length > 0
              ? "ml-auto rounded border border-[#C55A11]/40 bg-[#F4B183]/50 px-2 py-0.5 font-medium hover:bg-[#F4B183]/70"
              : "ml-auto rounded border border-border bg-background px-2 py-0.5 font-medium hover:bg-muted"
          }
        >
          Waiting for approval · {changes.length}
        </button>
        {!editable && (colours.length > 0 || lettering) && status.kind === "viewing" ? (
          <span className="flex items-center gap-1 border-l border-border pl-3">
            <span className="text-muted-foreground">Row colour:</span>
            {COLOURS.filter((colour) => colours.includes(colour.value)).map((colour) => (
              <button
                key={colour.value}
                type="button"
                disabled={painting}
                title={`Paint the selected row ${colour.label}`}
                onClick={async () => {
                  setPainting(true)
                  await rowPainter.current?.({ schedule_highlight: colour.value }).finally(() => setPainting(false))
                }}
                className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-medium hover:bg-muted disabled:opacity-50"
              >
                <span className="size-2.5 rounded-sm border border-black/20" style={{ background: colour.fill }} aria-hidden />
                {colour.label.split(" — ")[0]}
              </button>
            ))}
            {lettering ? (
              <button
                type="button"
                disabled={painting}
                title="Turn the red lettering (awareness) on the selected row"
                onClick={async () => {
                  setPainting(true)
                  await rowPainter.current?.({ schedule_awareness: true }).finally(() => setPainting(false))
                }}
                className="rounded border border-border bg-background px-1.5 py-0.5 font-semibold text-red-600 hover:bg-muted disabled:opacity-50"
              >
                Red lettering
              </button>
            ) : null}
            {lettering ? (
              <button
                type="button"
                disabled={painting}
                title="Take the colour and the red lettering off the selected row"
                onClick={async () => {
                  setPainting(true)
                  await rowPainter.current?.({ schedule_highlight: null, schedule_awareness: false }).finally(() => setPainting(false))
                }}
                className="rounded border border-border bg-background px-1.5 py-0.5 font-medium hover:bg-muted disabled:opacity-50"
              >
                Clear
              </button>
            ) : null}
          </span>
        ) : null}
        <button
          type="button"
          onClick={onDownload}
          disabled={downloading || status.kind === "loading" || status.kind === "failed"}
          className="rounded border border-border bg-background px-2 py-0.5 font-medium hover:bg-muted disabled:opacity-50"
        >
          {downloading ? "Writing the file…" : "Download as Excel"}
        </button>
        {refused.length > 0 && (
          <details className="relative">
            <summary className="cursor-pointer list-none rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
              {refused.length} {refused.length === 1 ? "cell is" : "cells are"} on the sheet but not on the order
            </summary>
            <div className="absolute right-0 z-50 mt-1 max-h-72 w-[30rem] overflow-auto rounded-md border border-border bg-background p-3 shadow-lg">
              <p className="mb-2 text-muted-foreground">
                The sheet keeps what you typed. The order could not take it, for the reason given:
              </p>
              <ul className="space-y-1.5">
                {refused.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </div>
          </details>
        )}
        {status.kind === "stale" && (
          <Button size="sm" className="h-6" onClick={() => window.location.reload()}>
            Reload
          </Button>
        )}
      </div>

      {changes.length > 0 && (
        <ApprovalsLegend
          changes={changes}
          onShow={(change) => {
            approvals.current?.show(change)
            setPanelOpen(true)
          }}
        />
      )}

      <div className="relative min-h-0 flex-1">
        <div
          ref={host}
          className="absolute inset-0"
          onPointerMoveCapture={(event) => {
            pointer.current = { x: event.clientX, y: event.clientY }
          }}
        />

        {hover &&
          (() => {
            const list = changes.filter((change) => hover.ids.includes(change.request_id))
            if (list.length === 0) return null

            return (
              <ChangeHoverCard
                changes={list}
                x={hover.x}
                y={hover.y}
                editable={editable}
                onEnter={() => {
                  overCard.current = true
                  window.clearTimeout(hideTimer.current)
                }}
                onLeave={() => {
                  overCard.current = false
                  setHover(null)
                }}
                onApprove={async (change, corrected) => {
                  await decide(
                    () => approveChange(change.request_id, corrected),
                    change.kind === "new_row" ? "Kept on the sheet." : change.kind === "remove_row" ? "Taken off the schedule." : `${change.head} approved.`
                  )
                  overCard.current = false
                  setHover(null)
                }}
                onReject={async (change) => {
                  await decide(
                    () => rejectChange(change.request_id),
                    change.kind === "new_row" ? "Taken off the sheet." : change.kind === "remove_row" ? "Kept on the schedule." : `${change.head} turned down.`
                  )
                  overCard.current = false
                  setHover(null)
                }}
              />
            )
          })()}

        {panelOpen && (
          <ApprovalsPanel
            changes={changes}
            editable={editable}
            focused={focused}
            onShow={(change) => approvals.current?.show(change)}
            onApprove={(change, corrected) =>
              decide(
                () => approveChange(change.request_id, corrected),
                change.kind === "new_row" ? "Kept on the sheet." : change.kind === "remove_row" ? "Taken off the schedule." : `${change.head} approved.`
              )
            }
            onReject={(change) =>
              decide(
                () => rejectChange(change.request_id),
                change.kind === "new_row" ? "Taken off the sheet." : change.kind === "remove_row" ? "Kept on the schedule." : `${change.head} turned down.`
              )
            }
            onClose={() => setPanelOpen(false)}
          />
        )}

        {(status.kind === "loading" || status.kind === "failed") && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-background">
            <p className={status.kind === "failed" ? "max-w-md text-center text-sm text-destructive" : "text-sm text-muted-foreground"}>
              {status.kind === "failed" ? status.message : "Opening the schedule…"}
            </p>
          </div>
        )}
      </div>

      {question && (
        <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-lg border border-border bg-background p-5 shadow-xl">
            {question.kind === "remove" ? (
              <>
                <h2 className="text-base font-semibold">
                  Delete {question.rows.length === 1 ? "this order" : `these ${question.rows.length} orders`}?
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  {question.rows.length === 1 ? "A row that is an order has" : "Rows that are orders have"} been
                  removed from the sheet. Deleting {question.rows.length === 1 ? "it" : "them"} takes the
                  {question.rows.length === 1 ? " order" : " orders"} out of the whole system, not just off this sheet.
                </p>
                <ul className="mt-3 max-h-48 space-y-1 overflow-auto rounded border border-border bg-muted/40 p-2 text-sm">
                  {question.rows.slice(0, 200).map((row, index) => (
                    <li key={index}>{row}</li>
                  ))}
                </ul>
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="outline" onClick={() => answer(false)}>
                    Keep the orders, put the rows back
                  </Button>
                  <Button variant="destructive" onClick={() => answer(true)}>
                    Delete
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-base font-semibold">Raise {question.count} new orders?</h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  {question.count} rows on {question.sheets.join(", ")} have a buyer on them and are not orders
                  yet — as happens after pasting a block of rows or copying a sheet. Raising them creates one order
                  for each row.
                </p>
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="outline" onClick={() => answer(false)}>
                    Leave them as plain rows
                  </Button>
                  <Button onClick={() => answer(true)}>Raise the orders</Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function StatusLine({ status }: { status: Status }) {
  if (status.kind === "saved") {
    return (
      <span className="text-muted-foreground">
        All changes saved · {status.tied.toLocaleString()} rows are orders
      </span>
    )
  }

  if (status.kind === "viewing") {
    return (
      <span className="text-muted-foreground">
        View only — the GM and the administrator keep this schedule · {status.tied.toLocaleString()} rows are orders
      </span>
    )
  }

  if (status.kind === "saving") return <span className="text-muted-foreground">Saving…</span>
  if (status.kind === "retrying") return <span className="text-amber-700">Not saved yet — {status.message} Trying again.</span>
  if (status.kind === "stale") return <span className="text-destructive">{status.message}</span>

  return null
}
