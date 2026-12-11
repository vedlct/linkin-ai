import { Search, X } from "lucide-react"
import * as React from "react"

import { poNumbersOf } from "@/lib/po-search"
import { cn } from "@/lib/utils"
import type {
  DataTableColumn,
  DataTableHeaderCell,
  DataTableHeaderRow,
  DataTableProps,
} from "@/types/data-table"

export type { DataTableColumn, DataTableHeaderCell, DataTableHeaderRow } from "@/types/data-table"

/**
 * Searching, filtering and sorting live here rather than on the pages.
 *
 * Every list in the system is this table, so putting the toolbar in it gives
 * all of them the same one — the same box in the same place, behaving the same
 * way, whether the reader is on a yarn delivery log or a sample status board.
 * Written page by page it would have been forty variations, most of them
 * missing, and the reader would have had to learn which pages could be searched.
 *
 * It works off what the cells already show. A column with no render() is read
 * by its key; a column with one has its output read as text, so a cell built
 * out of a style number and a round count is found by typing either. Nothing on
 * the calling pages had to change for that to be true.
 */

/** Tables shorter than this are read whole; a search box would only be furniture. */
const TOOLBAR_MIN_ROWS = 6

/** Enough values to be worth a dropdown, few enough to read as a list. */
const FILTER_MIN_VALUES = 2
const FILTER_MAX_VALUES = 15

/** Past this the value is a sentence, not a category. */
const FILTER_MAX_LENGTH = 40

/** More than this and the toolbar is a wall of selects. */
const FILTER_MAX_COLUMNS = 4

function getCellValue<T extends object>(row: T, key: DataTableColumn<T>["key"]) {
  if (typeof key === "string" && key in row) {
    return (row as Record<string, unknown>)[key]
  }

  return ""
}

/**
 * The words a rendered cell puts on the screen.
 *
 * Walks the element tree for its strings and numbers. A cell built from another
 * component gives nothing back — the component has not run yet — which is why
 * the raw value is searched alongside this rather than instead of it.
 */
function nodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join(" ")

  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode }

    return nodeText(props.children)
  }

  return ""
}

function textOf<T extends object>(column: DataTableColumn<T>, row: T, index: number): string {
  if (column.value) {
    const value = column.value(row)

    return value === null || value === undefined ? "" : String(value)
  }

  const raw = getCellValue(row, column.key)
  const rendered = column.render ? nodeText(column.render(row, index)) : ""

  // Both, deliberately. The rendered text is what the reader sees; the raw
  // value is what survives a cell drawn by another component.
  return [rendered, raw === null || raw === undefined ? "" : String(raw)]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
}

/** Numbers and dates sort as themselves; everything else sorts as words. */
function compare(a: string, b: string) {
  if (a === "" && b === "") return 0
  if (a === "") return 1
  if (b === "") return -1

  const numeric = Number(a.replace(/[, ]/g, ""))
  const other = Number(b.replace(/[, ]/g, ""))

  if (!Number.isNaN(numeric) && !Number.isNaN(other)) {
    return numeric - other
  }

  const first = Date.parse(a)
  const second = Date.parse(b)

  if (!Number.isNaN(first) && !Number.isNaN(second)) {
    return first - second
  }

  return a.localeCompare(b, undefined, { sensitivity: "base" })
}

export function DataTable<T extends object>({
  columns,
  data,
  headerRows,
  compact = false,
  searchable = true,
  columnFilters = true,
  searchPlaceholder,
  emptyMessage,
  toolbar,
  fitToScreen = false,
}: DataTableProps<T>) {
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null)
  const floatingRef = React.useRef<HTMLDivElement | null>(null)
  const [showStickyShadow, setShowStickyShadow] = React.useState(true)
  // How wide the table is against its box, for the floating scrollbar.
  const [widths, setWidths] = React.useState({ scroll: 0, client: 0 })

  React.useEffect(() => {
    const container = scrollContainerRef.current
    if (!fitToScreen || !container) return
    const measure = () =>
      setWidths((now) =>
        now.scroll === container.scrollWidth && now.client === container.clientWidth
          ? now
          : { scroll: container.scrollWidth, client: container.clientWidth }
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    if (container.firstElementChild) observer.observe(container.firstElementChild)
    return () => observer.disconnect()
  }, [fitToScreen])

  const floating = fitToScreen && widths.scroll > widths.client + 1

  // A small copy of the headings, shown at the top of the screen once the
  // table's own have scrolled away. The table scrolls sideways inside its box,
  // which keeps its own headings from sticking, so the copy stands in.
  const headRef = React.useRef<HTMLDivElement | null>(null)
  const tableRef = React.useRef<HTMLTableElement | null>(null)
  const [cellWidths, setCellWidths] = React.useState<number[]>([])
  const [showHead, setShowHead] = React.useState(false)

  React.useEffect(() => {
    if (!fitToScreen) return
    // Below the app's own bar at the top of the page.
    const top = () => document.querySelector("header.sticky")?.getBoundingClientRect().bottom ?? 0
    const check = () => {
      const table = tableRef.current
      const head = table?.tHead
      if (!table || !head) return
      const line = top()
      const shown = head.getBoundingClientRect().bottom < line && table.getBoundingClientRect().bottom > line + 60
      setShowHead(shown)
      if (shown) {
        const first = table.tBodies[0]?.rows[0]
        if (first) {
          const next = Array.from(first.cells).map((cell) => cell.getBoundingClientRect().width)
          setCellWidths((now) => (now.length === next.length && now.every((w, i) => Math.abs(w - next[i]) < 0.5) ? now : next))
        }
        if (headRef.current && scrollContainerRef.current) headRef.current.scrollLeft = scrollContainerRef.current.scrollLeft
      }
    }
    check()
    window.addEventListener("scroll", check, true)
    window.addEventListener("resize", check)
    return () => {
      window.removeEventListener("scroll", check, true)
      window.removeEventListener("resize", check)
    }
  }, [fitToScreen])

  const [search, setSearch] = React.useState("")
  const [chosen, setChosen] = React.useState<Record<string, string>>({})
  const [sort, setSort] = React.useState<{ key: string; ascending: boolean } | null>(null)

  /**
   * Every cell as text, computed once for the data rather than once per render.
   *
   * Keyed on the columns' identity rather than on the array, because the pages
   * build their column list inline and hand over a new array every render. Held
   * against that array, a table of a thousand rows would re-read every cell on
   * each keystroke in the box above it.
   */
  const signature = columns.map((column) => String(column.key)).join("|")

  const cells = React.useMemo(
    () => data.map((row, index) => columns.map((column) => textOf(column, row, index))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above: the columns' identity, not the array itself
    [data, signature]
  )

  // A row is found by its PO number even where no column shows one.
  const orderNumbers = React.useMemo(
    () => data.map((row) => poNumbersOf(row).join(" ").toLowerCase()),
    [data]
  )

  // Short tables are read whole; a toolbar over four rows is furniture.
  const worthFiltering = data.length >= TOOLBAR_MIN_ROWS
  const showSearch = searchable && worthFiltering
  const showDropdowns = columnFilters && worthFiltering

  /**
   * Which columns are worth a dropdown.
   *
   * A column of buyers or statuses repeats itself and reads as a list. A column
   * of style numbers does not — every value is its own, and a dropdown of three
   * hundred of them helps nobody. That difference is visible in the data, so it
   * is read from the data rather than declared on forty pages.
   */
  const dropdowns = React.useMemo(() => {
    if (!showDropdowns) return []

    const found: Array<{ key: string; header: string; values: string[] }> = []

    columns.forEach((column, columnIndex) => {
      if (column.filterable === false) return

      const values = new Set<string>()
      let tooLong = false

      for (const row of cells) {
        const value = row[columnIndex]

        if (!value) continue
        if (value.length > FILTER_MAX_LENGTH) {
          tooLong = true
          break
        }

        values.add(value)

        if (values.size > FILTER_MAX_VALUES && !column.filterable) break
      }

      if (tooLong && !column.filterable) return

      const forced = column.filterable === true
      const suits = values.size >= FILTER_MIN_VALUES && values.size <= FILTER_MAX_VALUES

      if (!forced && !suits) return
      if (values.size === 0) return

      found.push({
        key: String(column.key),
        header: column.header,
        values: [...values].sort((a, b) => compare(a, b)),
      })
    })

    // The ones a reader reaches for are on the left, where the important
    // columns already are.
    return found.slice(0, FILTER_MAX_COLUMNS)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- columns via signature, as above
  }, [cells, signature, showDropdowns])

  const indexOfKey = React.useMemo(() => {
    const map: Record<string, number> = {}

    signature.split("|").forEach((key, index) => {
      map[key] = index
    })

    return map
  }, [signature])

  const rows = React.useMemo(() => {
    const term = search.trim().toLowerCase()
    const active = Object.entries(chosen).filter(([, value]) => value !== "")

    let kept = data.map((row, index) => ({ row, index }))

    if (term || active.length > 0) {
      kept = kept.filter(({ index }) => {
        const text = cells[index]

        if (
          term &&
          !text.some((cell) => cell.toLowerCase().includes(term)) &&
          !orderNumbers[index].includes(term)
        ) {
          return false
        }

        return active.every(([key, value]) => text[indexOfKey[key]] === value)
      })
    }

    if (sort) {
      const column = indexOfKey[sort.key]

      kept = [...kept].sort((a, b) => {
        const result = compare(cells[a.index][column], cells[b.index][column])

        return sort.ascending ? result : -result
      })
    }

    return kept
  }, [data, cells, orderNumbers, search, chosen, sort, indexOfKey])

  const isFiltered = search.trim() !== "" || Object.values(chosen).some((value) => value !== "")

  React.useEffect(() => {
    const container = scrollContainerRef.current

    if (!container) {
      return
    }

    const maxScrollLeft = container.scrollWidth - container.clientWidth
    setShowStickyShadow(container.scrollLeft < maxScrollLeft)
  }, [columns.length, rows.length, headerRows])

  const resolvedHeaderRows: DataTableHeaderRow[] =
    headerRows ??
    [
      {
        key: "default",
        cells: columns.map<DataTableHeaderCell>((column) => ({
          key: String(column.key),
          label: column.header,
        })),
      },
    ]

  // Sorting is offered only on a plain header. A banded header spans columns,
  // so a click on one has no single column to sort by.
  const sortable = !headerRows

  function toggleSort(key: string) {
    setSort((current) => {
      if (!current || current.key !== key) return { key, ascending: true }
      if (current.ascending) return { key, ascending: false }

      // Third click puts the rows back in the order the page sent them, which
      // is usually an order that means something — most urgent, most recent.
      return null
    })
  }

  function clear() {
    setSearch("")
    setChosen({})
  }

  return (
    <div className="space-y-3">
      {showSearch || dropdowns.length > 0 || toolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          {showSearch ? (
            <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={searchPlaceholder ?? "Search this list…"}
                aria-label="Search this list"
                className="w-full rounded-2xl border border-input bg-background py-2 pr-3 pl-9 text-sm outline-none transition focus:border-ring"
              />
            </div>
          ) : null}

          {dropdowns.map((dropdown) => (
            <select
              key={dropdown.key}
              value={chosen[dropdown.key] ?? ""}
              aria-label={dropdown.header}
              onChange={(event) =>
                setChosen((current) => ({ ...current, [dropdown.key]: event.target.value }))
              }
              className={cn(
                "rounded-2xl border bg-background px-3 py-2 text-sm outline-none transition focus:border-ring",
                chosen[dropdown.key] ? "border-primary/50 font-medium" : "border-input"
              )}
            >
              <option value="">{dropdown.header}: all</option>
              {dropdown.values.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          ))}

          {isFiltered ? (
            <button
              type="button"
              onClick={clear}
              className="inline-flex items-center gap-1 rounded-2xl border border-input px-3 py-2 text-xs text-muted-foreground transition hover:bg-accent"
            >
              <X className="size-3.5" />
              Clear
            </button>
          ) : null}

          {showSearch ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              {isFiltered ? `${rows.length} of ${data.length}` : `${data.length} rows`}
            </span>
          ) : null}

          {toolbar ? <div className="ml-auto flex items-center gap-2">{toolbar}</div> : null}
        </div>
      ) : null}

      {fitToScreen ? (
        <div className="sticky top-0 z-30 h-0" aria-hidden>
          <div
            ref={headRef}
            className={cn(
              "overflow-hidden rounded-lg border border-border/80 bg-slate-100/95 shadow-md backdrop-blur transition-opacity duration-150 dark:bg-slate-800/95",
              showHead && cellWidths.length === columns.length ? "opacity-100" : "pointer-events-none opacity-0"
            )}
          >
            <div className="flex" style={{ width: widths.scroll || undefined }}>
              {columns.map((column, index) => (
                <div
                  key={String(column.key)}
                  style={{ width: cellWidths[index], minWidth: cellWidths[index] }}
                  className={cn(
                    "shrink-0 truncate border-r border-border/70 px-2 py-1 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase last:border-r-0",
                    column.stickyClassName && "sticky right-0 border-l bg-slate-100 dark:bg-slate-800"
                  )}
                  title={column.header}
                >
                  {column.header}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
        <div
          ref={scrollContainerRef}
          className={cn(
            "overflow-x-auto",
            // The floating bar below does the sideways scrolling; this one's own
            // bar, under the last row, would only be a second one.
            floating && "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          )}
          onScroll={(event) => {
            const container = event.currentTarget
            const maxScrollLeft = container.scrollWidth - container.clientWidth
            setShowStickyShadow(container.scrollLeft < maxScrollLeft)
            if (floatingRef.current && floatingRef.current.scrollLeft !== container.scrollLeft) {
              floatingRef.current.scrollLeft = container.scrollLeft
            }
            if (headRef.current) headRef.current.scrollLeft = container.scrollLeft
          }}
        >
          <table
            ref={tableRef}
            className={cn(
              "min-w-full border-separate border-spacing-0 text-left",
              compact ? "text-xs" : "text-sm"
            )}
          >
            <thead className="text-muted-foreground">
              {resolvedHeaderRows.map((headerRow, rowIndex) => (
                <tr
                  key={headerRow.key}
                  className={cn(
                    rowIndex === 0 && resolvedHeaderRows.length > 1
                      ? "bg-slate-50 dark:bg-slate-900/80"
                      : "bg-slate-100 dark:bg-slate-800/90",
                    headerRow.className
                  )}
                >
                  {headerRow.cells.map((cell, cellIndex) => {
                    const column = sortable ? columns[cellIndex] : undefined
                    const canSort = Boolean(column) && column?.sortable !== false
                    const sorted = sort?.key === cell.key

                    return (
                      <th
                        key={cell.key}
                        colSpan={cell.colSpan}
                        rowSpan={cell.rowSpan}
                        aria-sort={
                          sorted ? (sort?.ascending ? "ascending" : "descending") : undefined
                        }
                        className={cn(
                          "sticky align-middle font-medium backdrop-blur",
                          rowIndex === 0
                            ? compact
                              ? "top-0 z-20 px-2 py-2.5"
                              : "top-0 z-20 px-4 py-3.5"
                            : compact
                              ? "top-[42px] z-10 px-2 py-2"
                              : "top-[52px] z-10 px-4 py-3",
                          "border-b border-r border-border/80",
                          cellIndex === headerRow.cells.length - 1 && "border-r-0",
                          cell.stickyClassName,
                          showStickyShadow && cell.stickyShadowClassName,
                          cell.className
                        )}
                      >
                        <span
                          role={canSort ? "button" : undefined}
                          tabIndex={canSort ? 0 : undefined}
                          onClick={canSort ? () => toggleSort(cell.key) : undefined}
                          onKeyDown={
                            canSort
                              ? (event) => {
                                  if (event.key === "Enter" || event.key === " ") {
                                    event.preventDefault()
                                    toggleSort(cell.key)
                                  }
                                }
                              : undefined
                          }
                          className={cn(
                            "inline-flex items-center gap-1 font-semibold tracking-wide",
                            compact
                              ? "max-w-[5.5rem] whitespace-normal px-2 py-0.5 text-center text-[11px] leading-4"
                              : "px-2.5 py-1 text-xs whitespace-nowrap",
                            canSort &&
                              "cursor-pointer rounded transition hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                            sorted && "text-foreground",
                            cell.labelClassName
                          )}
                        >
                          {cell.label}
                          {sorted ? (
                            <span aria-hidden className="text-[10px]">
                              {sort?.ascending ? "▲" : "▼"}
                            </span>
                          ) : null}
                        </span>
                      </th>
                    )
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {rows.length === 0 && data.length > 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-10 text-center text-sm text-muted-foreground"
                  >
                    {emptyMessage ?? "Nothing here matches what you typed."}
                    <button
                      type="button"
                      onClick={clear}
                      className="ml-2 underline underline-offset-2 hover:text-foreground"
                    >
                      Clear the filters
                    </button>
                  </td>
                </tr>
              ) : null}

              {rows.map(({ row, index }, position) => (
                <tr
                  key={index}
                  className={cn(position % 2 === 0 ? "bg-background/80" : "bg-card")}
                >
                  {columns.map((column, columnIndex) => (
                    <td
                      key={String(column.key)}
                      className={cn(
                        compact
                          ? "border-r border-b border-border/70 px-2 py-2 align-top"
                          : "border-r border-b border-border/70 px-4 py-3 align-top",
                        column.stickyClassName,
                        showStickyShadow && column.stickyShadowClassName,
                        column.stickyClassName &&
                          (position % 2 === 0 ? "z-10 bg-background/95" : "z-10 bg-card"),
                        columnIndex === columns.length - 1 && "border-r-0",
                        position === rows.length - 1 && "border-b-0",
                        column.className
                      )}
                    >
                      {column.render
                        ? column.render(row, index)
                        : String(getCellValue(row, column.key) ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* The sideways scrollbar, kept at the foot of the screen while the
          table is on it, so a wide table can be moved without going to its end. */}
      {floating ? (
        <div
          ref={floatingRef}
          onScroll={(event) => {
            const container = scrollContainerRef.current
            if (container && container.scrollLeft !== event.currentTarget.scrollLeft) {
              container.scrollLeft = event.currentTarget.scrollLeft
            }
          }}
          className="sticky bottom-0 z-30 -mt-2 overflow-x-auto rounded-b-xl border-t border-border/60 bg-card/95 backdrop-blur"
          aria-hidden
        >
          <div style={{ width: widths.scroll, height: 12 }} />
        </div>
      ) : null}
    </div>
  )
}
