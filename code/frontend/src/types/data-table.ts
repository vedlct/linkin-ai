import type { ReactNode } from "react"

export type DataTableColumn<T> = {
  key: keyof T | string
  header: string
  className?: string
  stickyClassName?: string
  stickyShadowClassName?: string
  render?: (row: T, rowIndex: number) => ReactNode

  /**
   * The plain value behind the cell, for searching, filtering and sorting.
   *
   * Rarely needed. A column with no render() is read from the row by its key,
   * and a column with one has its output read as text — which is right for the
   * great majority, because a cell that shows "SHAZAL / MAHFUZ" is a cell a
   * merchandiser will search for by typing "mahfuz".
   *
   * Give it where the visible text is not what the reader would search or sort
   * by: a date shown as "03-Jul-26" that should sort as a date, a status shown
   * only as a coloured dot, a number shown with a unit.
   */
  value?: (row: T) => string | number | null | undefined

  /**
   * Force a dropdown of this column's own values on or off.
   *
   * Left alone, a column offers one when its values are few enough and short
   * enough to read as a list — buyer, status, priority — and does not when they
   * are all different, which is most of them.
   */
  filterable?: boolean

  /** Off for a column whose order means nothing — actions, thumbnails. */
  sortable?: boolean
}

export type DataTableHeaderCell = {
  key: string
  label: string
  colSpan?: number
  rowSpan?: number
  className?: string
  labelClassName?: string
  stickyClassName?: string
  stickyShadowClassName?: string
}

export type DataTableHeaderRow = {
  key: string
  cells: DataTableHeaderCell[]
  className?: string
}

export type DataTableProps<T extends object> = {
  columns: DataTableColumn<T>[]
  data: T[]
  headerRows?: DataTableHeaderRow[]
  compact?: boolean

  /**
   * The search box and the column dropdowns above the table.
   *
   * On by default, and on every table at once — a list nobody can search is a
   * list somebody reads with their finger on the screen. It takes itself away
   * on short tables, where the whole thing is already on screen.
   *
   * Turn it off where the page carries its own search box, so one screen does
   * not offer two that mean different things. The dropdowns stay.
   */
  searchable?: boolean

  /**
   * A sideways scrollbar that floats at the foot of the screen.
   *
   * For a table wider than the page: its own scrollbar sits under the last
   * row, a long way down. This one stays at the bottom of the screen while the
   * table is on it, and moves the table with it. The page scrolls as usual.
   */
  fitToScreen?: boolean

  /** The per-column dropdowns. On by default, independently of the search box. */
  columnFilters?: boolean

  /** What the search box says before anything is typed. */
  searchPlaceholder?: string

  /** Shown in place of the rows when a search or filter matches nothing. */
  emptyMessage?: string

  /** Anything the page wants to sit alongside the search box — an export button. */
  toolbar?: ReactNode
}
