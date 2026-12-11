import { Check, ChevronDown, FileSpreadsheet, Plus, X } from "lucide-react"
import * as React from "react"

import {
  composeCell,
  emptyValues,
  parseCell,
  type ComposeValue,
} from "@/lib/compose-cell"
import { STATUS_TONES, statusTone } from "@/lib/po-entry-layout"
import { cn } from "@/lib/utils"
import type { ComposePart } from "@/services/linkin-api"

type ComposeFieldProps = {
  id: string
  parts: ComposePart[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

/**
 * A master schedule cell filled from its parts — small, and mostly dropdowns.
 *
 * Where the cell lists things (trims, attachments, sample phases), every item
 * picked is a row of its own with its own status, dates and comment, as the
 * GM writes "ZIPPER+BUTTON IN-HOUSE (4TH MAY) | BADGE ORDERED ETA 20TH MAY".
 * Items that stand together are grouped in one row. Only the dates a status
 * needs are shown: an in-house date for IN-HOUSE, an ETA for ORDERED.
 *
 * The cell underneath is written from the rows and stays editable: a cell the
 * rows cannot say is kept exactly as typed and never rewritten behind anyone.
 */

/** The row's left edge, coloured by its status. */
const EDGE: Record<string, string> = {
  good: "border-l-emerald-500",
  progress: "border-l-amber-500",
  ordered: "border-l-blue-500",
  bad: "border-l-rose-500",
  special: "border-l-violet-500",
  neutral: "border-l-slate-300 dark:border-l-slate-600",
}

/** Rows of one cell, written one after the other. */
const SEPARATOR = " | "

const box =
  "h-8 rounded-lg border border-input bg-background px-2 text-xs outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60 dark:[color-scheme:dark]"

type Shape = {
  /** The list of things, where the cell has one: Items, Attachments, Sample phase. */
  items: number | null
  /** The one-of status. */
  status: number | null
}

function shapeOf(parts: ComposePart[]): Shape {
  const items = parts.findIndex((part) => part.type === "choice" && part.multi)
  const status = parts.findIndex(
    (part) => part.type === "choice" && !part.multi
  )
  return {
    items: items === -1 ? null : items,
    status: status === -1 ? null : status,
  }
}

/** The rows a cell was written from, or null when they cannot write it. */
function readRows(parts: ComposePart[], cell: string): ComposeValue[][] | null {
  if (cell.trim() === "") return []
  const rows = cell.split(/\s*\|\s*/).map((piece) => parseCell(parts, piece))
  return rows.every((row): row is ComposeValue[] => row !== null) ? rows : null
}

const writeRows = (parts: ComposePart[], rows: ComposeValue[][]) =>
  rows
    .map((row) => composeCell(parts, row))
    .filter(Boolean)
    .join(SEPARATOR)

const asList = (value: ComposeValue | undefined) =>
  Array.isArray(value)
    ? value
    : typeof value === "string" && value
      ? [value]
      : []

/** Which dates a status calls for, by the part's own label. */
function wanted(part: ComposePart, status: string): boolean {
  const label = part.label.toLowerCase()
  const s = status.toUpperCase()
  if (!s) return false
  if (label.includes("balance")) return s.includes("PARTIAL")
  if (label.includes("in-house") || label.includes("in house"))
    return s.includes("IN-HOUSE") || s.includes("IN HOUSE")
  if (label.includes("eta"))
    return (
      (s.includes("ORDER") && !s.includes("NOT")) ||
      s.includes("PARTIAL") ||
      s.includes("PENDING") ||
      s.includes("ARRANGE")
    )
  return true
}

export function ComposeField({
  id,
  parts,
  value,
  onChange,
  disabled,
}: ComposeFieldProps) {
  const shape = shapeOf(parts)
  const [rows, setRows] = React.useState<ComposeValue[][]>(
    () => readRows(parts, value) ?? []
  )
  // The cell as this field last knew it. Anything else arriving was filled from
  // outside — another order opened, Reset pressed — and is read afresh.
  const [known, setKnown] = React.useState(value)
  const [readable, setReadable] = React.useState(
    () => readRows(parts, value) !== null
  )

  if (value !== known) {
    const parsed = readRows(parts, value)
    setKnown(value)
    setRows(parsed ?? [])
    setReadable(parsed !== null)
  }

  const commit = (next: ComposeValue[][]) => {
    const cell = writeRows(parts, next)
    setRows(next)
    setKnown(cell)
    setReadable(true)
    onChange(cell)
  }

  // A list with nothing else to say — certificates — is one dropdown.
  const listOnly =
    shape.items !== null && shape.status === null && parts.length === 1
  // No list — the yarn and production status — is a single row, always there.
  const single = shape.items === null
  const shown = single && rows.length === 0 ? [emptyValues(parts)] : rows

  const setRow = (index: number, row: ComposeValue[]) => {
    const next = shown.map((current, i) => (i === index ? row : current))
    commit(next.filter((r) => composeCell(parts, r) !== "" || single))
  }

  const itemsPart = shape.items === null ? null : parts[shape.items]
  const allItems =
    itemsPart && itemsPart.type === "choice" ? itemsPart.options : []
  const used = new Set(
    shape.items === null
      ? []
      : rows.flatMap((row) => asList(row[shape.items as number]))
  )

  if (listOnly && itemsPart && itemsPart.type === "choice") {
    const picked = asList(rows[0]?.[0])
    return (
      <div className="space-y-1.5">
        <MultiPick
          label={itemsPart.label}
          options={itemsPart.options}
          picked={picked}
          disabled={disabled}
          onChange={(next) => commit(next.length ? [[next]] : [])}
        />
        <CellLine
          id={id}
          value={value}
          readable={readable}
          disabled={disabled}
          parts={parts}
          onTyped={(cell, parsed) => {
            setKnown(cell)
            setRows(parsed ?? [])
            setReadable(parsed !== null)
            onChange(cell)
          }}
        />
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      {shown.map((row, index) => (
        <Row
          key={index}
          parts={parts}
          shape={shape}
          row={row}
          // Items not in any other row, and this row's own.
          free={allItems.filter(
            (item) =>
              !used.has(item) || asList(row[shape.items ?? -1]).includes(item)
          )}
          disabled={disabled}
          removable={!single}
          onChange={(next) => setRow(index, next)}
          onRemove={() => commit(shown.filter((_, i) => i !== index))}
        />
      ))}

      <div className="flex flex-wrap items-start gap-1.5">
        {!single && itemsPart && itemsPart.type === "choice" ? (
          <AddItem
            label={itemsPart.label}
            options={allItems.filter((item) => !used.has(item))}
            disabled={disabled}
            onAdd={(item) => {
              const row = emptyValues(parts)
              row[shape.items as number] = [item]
              commit([...rows, row])
            }}
          />
        ) : null}
        <div className="min-w-[14rem] flex-1">
          <CellLine
            id={id}
            value={value}
            readable={readable}
            disabled={disabled}
            parts={parts}
            onTyped={(cell, parsed) => {
              setKnown(cell)
              setRows(parsed ?? [])
              setReadable(parsed !== null)
              onChange(cell)
            }}
          />
        </div>
      </div>
    </div>
  )
}

/** One row: its items, a status, the dates that status needs, a comment. */
function Row({
  parts,
  shape,
  row,
  free,
  disabled,
  removable,
  onChange,
  onRemove,
}: {
  parts: ComposePart[]
  shape: Shape
  row: ComposeValue[]
  free: string[]
  disabled?: boolean
  removable: boolean
  onChange: (row: ComposeValue[]) => void
  onRemove: () => void
}) {
  const status = shape.status === null ? "" : String(row[shape.status] ?? "")
  const tone = STATUS_TONES[statusTone(status)]
  const set = (index: number, next: ComposeValue) =>
    onChange(row.map((v, i) => (i === index ? next : v)))

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1.5 rounded-lg border border-l-4 border-border bg-muted/20 p-1.5",
        EDGE[status ? statusTone(status) : "neutral"]
      )}
    >
      {parts.map((part, index) => {
        if (part.type === "choice" && part.multi && index === shape.items) {
          return (
            <MultiPick
              key={index}
              label={part.label}
              options={free}
              picked={asList(row[index])}
              disabled={disabled}
              compact
              onChange={(next) =>
                set(
                  index,
                  part.options.filter((o) => next.includes(o))
                )
              }
            />
          )
        }

        if (part.type === "choice") {
          return (
            <span key={index} className="relative inline-flex items-center">
              <span
                className={cn(
                  "pointer-events-none absolute left-2 size-2 rounded-full",
                  status ? tone.dot : "bg-muted-foreground/30"
                )}
                aria-hidden
              />
              <select
                value={String(row[index] ?? "")}
                disabled={disabled}
                onChange={(event) => set(index, event.target.value)}
                aria-label={part.label}
                className={cn(
                  box,
                  "min-w-[8.5rem] pl-5 font-semibold",
                  status ? "" : "text-muted-foreground"
                )}
              >
                <option value="">{part.label}…</option>
                {part.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </span>
          )
        }

        if (part.type === "date") {
          const current =
            typeof row[index] === "string" ? (row[index] as string) : ""
          if (!current && !(shape.status === null || wanted(part, status)))
            return null
          return (
            <label
              key={index}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
            >
              {part.label}
              <input
                type="date"
                value={current}
                disabled={disabled}
                onChange={(event) => set(index, event.target.value)}
                className={cn(box, "w-[8.5rem]")}
              />
            </label>
          )
        }

        if (part.type === "flag") {
          // Revised goes with an ETA; shown once there is one, or once ticked.
          const eta = parts.findIndex(
            (p) =>
              p.type === "date" &&
              p.label.toLowerCase().includes("eta") &&
              !p.label.toLowerCase().includes("balance")
          )
          const hasEta =
            eta !== -1 && typeof row[eta] === "string" && row[eta] !== ""
          if (row[index] !== true && !hasEta) return null
          return (
            <label
              key={index}
              className={cn(
                "inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium",
                row[index] === true
                  ? "border-orange-400 bg-orange-50 text-orange-800 dark:bg-orange-400/10 dark:text-orange-200"
                  : "border-input text-muted-foreground"
              )}
            >
              <input
                type="checkbox"
                checked={row[index] === true}
                disabled={disabled}
                onChange={(event) => set(index, event.target.checked)}
                className="size-3.5 accent-orange-500"
              />
              Revised
            </label>
          )
        }

        if (part.type === "note") {
          return (
            <input
              key={index}
              type="text"
              value={
                typeof row[index] === "string" ? (row[index] as string) : ""
              }
              disabled={disabled}
              onChange={(event) => set(index, event.target.value)}
              placeholder="Comment"
              aria-label={part.label}
              className={cn(box, "min-w-[7rem] flex-1")}
            />
          )
        }

        return null
      })}

      {removable ? (
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Remove this row"
          title="Remove this row"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

/** Add an item as a row of its own: a dropdown of what is not picked yet, or a name typed in. */
function AddItem({
  label,
  options,
  disabled,
  onAdd,
}: {
  label: string
  options: string[]
  disabled?: boolean
  onAdd: (item: string) => void
}) {
  return (
    <span className="relative inline-flex items-center">
      <Plus
        className="pointer-events-none absolute left-2 size-3.5 text-indigo-600"
        aria-hidden
      />
      <select
        value=""
        disabled={disabled}
        onChange={(event) => {
          const choice = event.target.value
          if (choice === "__other") {
            const typed = (
              window.prompt(`Another ${label.toLowerCase()}:`) ?? ""
            )
              .trim()
              .toUpperCase()
            if (typed) onAdd(typed)
          } else if (choice) {
            onAdd(choice)
          }
        }}
        className={cn(
          box,
          "border-dashed border-indigo-300 pl-6 font-semibold text-indigo-700 dark:border-indigo-400/40 dark:text-indigo-200"
        )}
        aria-label={`Add ${label.toLowerCase()}`}
      >
        <option value="">Add {label.toLowerCase()}…</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
        <option value="__other">Other — type it…</option>
      </select>
    </span>
  )
}

/** A dropdown of ticks: several picked from one list. */
function MultiPick({
  label,
  options,
  picked,
  disabled,
  compact,
  onChange,
}: {
  label: string
  options: string[]
  picked: string[]
  disabled?: boolean
  compact?: boolean
  onChange: (picked: string[]) => void
}) {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", away)
    return () => document.removeEventListener("mousedown", away)
  }, [open])

  // Something picked that the list does not have — typed in — stays listed.
  const all = [...options, ...picked.filter((p) => !options.includes(p))]

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          box,
          "inline-flex max-w-full items-center gap-1 text-left font-semibold",
          compact ? "min-w-[7rem]" : "w-full",
          picked.length
            ? "border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-400/40 dark:bg-indigo-400/10 dark:text-indigo-100"
            : "text-muted-foreground"
        )}
        aria-expanded={open}
      >
        <span className="truncate">
          {picked.length ? picked.join(" + ") : `${label}…`}
        </span>
        <ChevronDown className="ml-auto size-3.5 shrink-0" />
      </button>
      {open ? (
        <div className="absolute top-9 left-0 z-30 max-h-64 min-w-[12rem] overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
          {all.map((option) => {
            const on = picked.includes(option)
            return (
              <button
                key={option}
                type="button"
                onClick={() =>
                  onChange(
                    on
                      ? picked.filter((p) => p !== option)
                      : [...picked, option]
                  )
                }
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs",
                  on
                    ? "bg-indigo-50 font-semibold text-indigo-800 dark:bg-indigo-400/10 dark:text-indigo-100"
                    : "hover:bg-muted"
                )}
              >
                <span
                  className={cn(
                    "grid size-4 place-items-center rounded border",
                    on
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-input"
                  )}
                >
                  {on ? <Check className="size-3" /> : null}
                </span>
                {option}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

/** The Excel cell, one line: written from the rows, and open to typing. */
function CellLine({
  id,
  value,
  readable,
  disabled,
  parts,
  onTyped,
}: {
  id: string
  value: string
  readable: boolean
  disabled?: boolean
  parts: ComposePart[]
  onTyped: (cell: string, parsed: ComposeValue[][] | null) => void
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="flex items-center gap-1.5 rounded-lg border border-emerald-300/70 bg-emerald-50/60 pl-2 dark:border-emerald-400/30 dark:bg-emerald-400/5"
      >
        <FileSpreadsheet
          className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-300"
          aria-hidden
        />
        <span className="shrink-0 text-[10px] font-bold tracking-wide text-emerald-800 uppercase dark:text-emerald-200">
          Excel
        </span>
        <input
          id={id}
          type="text"
          value={value}
          disabled={disabled}
          onChange={(event) =>
            onTyped(event.target.value, readRows(parts, event.target.value))
          }
          placeholder="Written from the rows above, or type the cell"
          className="h-8 min-w-0 flex-1 rounded-r-lg border-0 bg-transparent px-2 font-mono text-xs font-semibold outline-none"
        />
      </label>
      {!readable && value.trim() !== "" ? (
        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
          Typed by hand, so kept exactly as written. Changing the rows writes it
          again.
        </p>
      ) : null}
    </div>
  )
}
