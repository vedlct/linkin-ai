import type {
  DataTableColumn,
  DataTableHeaderCell,
  DataTableHeaderRow,
} from "@/components/shared/data-table"
import { ENTRY_SECTIONS, type EntryField, type EntryTone } from "@/lib/po-entry-layout"
import {
  getOrderDisplayGauge,
  getOrderDisplayQty,
  getTextValue,
} from "@/lib/purchase-order-table-columns"
import { getPurchaseOrderDisplayPpStatus } from "@/lib/purchase-orders"
import type { PurchaseOrder } from "@/types/modules"

/**
 * The PO list's columns, named and grouped as the order form names them.
 *
 * Each form section is a group over its columns, in the form's own order, and
 * each column is headed by the field sheet's number and heading — the same
 * words the merchandiser filled in — with what it stands for on hover.
 */

/** The row-colour section is shown as the chip under SL, not as columns. */
const LISTED_SECTIONS = ENTRY_SECTIONS.filter((section) => section.id !== "row")

type ListedField = EntryField & { section: string; tone: EntryTone }

const LISTED: ListedField[] = LISTED_SECTIONS.flatMap((section) =>
  [...section.fields, ...(section.pairs?.local ?? []), ...(section.pairs?.imported ?? [])].map(
    (field) => ({ ...field, section: section.id, tone: section.tone })
  )
)

/** Section colours for the header, written out whole so Tailwind keeps them. */
const HEAD_TONES: Record<EntryTone, { group: string; cell: string }> = {
  indigo: { group: "bg-indigo-100 dark:bg-indigo-500/20", cell: "bg-indigo-50 dark:bg-indigo-500/15" },
  sky: { group: "bg-sky-100 dark:bg-sky-500/20", cell: "bg-sky-50 dark:bg-sky-500/15" },
  emerald: { group: "bg-emerald-100 dark:bg-emerald-500/20", cell: "bg-emerald-50 dark:bg-emerald-500/15" },
  amber: { group: "bg-amber-100 dark:bg-amber-500/20", cell: "bg-amber-50 dark:bg-amber-500/15" },
  violet: { group: "bg-violet-100 dark:bg-violet-500/20", cell: "bg-violet-50 dark:bg-violet-500/15" },
  teal: { group: "bg-teal-100 dark:bg-teal-500/20", cell: "bg-teal-50 dark:bg-teal-500/15" },
  slate: { group: "bg-slate-100 dark:bg-slate-500/20", cell: "bg-slate-50 dark:bg-slate-500/15" },
}

const LABEL = "text-slate-900 dark:text-slate-100"

function day(value: string | null | undefined) {
  if (!value) return "-"
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
}

function month(value: string | null | undefined) {
  if (!value) return "-"
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00`)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", { month: "long", year: "numeric" })
}

/** What the order holds for one field of the form. */
function valueOf(order: PurchaseOrder, key: string): string {
  const s = order.schedule

  switch (key) {
    case "style_no":
      return getTextValue(order.styleNo)
    case "order_date":
      return day(order.createdAt)
    case "delivery_date":
      return day(order.deliveryDate)
    case "schedule_month":
      return month(s?.month)
    case "schedule_buyer_label":
      return getTextValue(s?.buyer_label ?? order.buyer)
    case "gauge":
      return getTextValue(getOrderDisplayGauge(order))
    case "order_qty":
      return getOrderDisplayQty(order).toLocaleString()
    case "inspection_date":
      return day(s?.inspection_date)
    case "composition":
      return getTextValue(s?.yarn_composition)
    case "projected_local_start":
    case "projected_import_start":
      return day(s?.[key])
    case "pp_status":
      return getTextValue(getPurchaseOrderDisplayPpStatus(order))
    case "costing_minutes":
      return getTextValue(order.costingMinutes)
    case "total_minutes":
      return s?.total_minutes == null ? "-" : s.total_minutes.toLocaleString("en-US")
    case "remarks":
      return getTextValue(order.remarks)
    default: {
      const value = s?.[key as keyof NonNullable<PurchaseOrder["schedule"]>]
      return typeof value === "string" || typeof value === "number" ? getTextValue(value) : "-"
    }
  }
}

function headOf(field: EntryField) {
  // The form's long name for the month is too wide for a column heading.
  if (field.key === "schedule_month") return "Month sheet"
  return field.head ?? field.full ?? field.key
}

/** One column per field of the form. */
export function getPoListFormColumns(): DataTableColumn<PurchaseOrder>[] {
  return LISTED.map((field) => ({
    key: `form-${field.key}`,
    header: headOf(field),
    className: field.wide ? "min-w-[11rem] max-w-[16rem] whitespace-normal" : "whitespace-nowrap",
    render: (row: PurchaseOrder) => valueOf(row, field.key),
  }))
}

/**
 * The list's columns and header with the form's fields in place of the old
 * Merchandiser and Master Schedule groups; Design, Yarn, Store, Status and
 * Action stay as they were.
 */
export function withFormColumns(
  columns: DataTableColumn<PurchaseOrder>[],
  headerRows: DataTableHeaderRow[],
  replacedKeys: readonly string[]
): { columns: DataTableColumn<PurchaseOrder>[]; headerRows: DataTableHeaderRow[] } {
  const replaced = new Set(replacedKeys)
  const [sl, ...rest] = columns
  const kept = rest.filter((column) => !replaced.has(String(column.key)))

  const groups: DataTableHeaderCell[] = LISTED_SECTIONS.map((section, index) => {
    const count = LISTED.filter((field) => field.section === section.id).length
    return {
      key: `form-group-${section.id}`,
      label: section.title,
      colSpan: count,
      className: `text-center ${HEAD_TONES[section.tone].group} ${index === LISTED_SECTIONS.length - 1 ? "border-r-2 border-border/90" : ""}`,
      labelClassName: LABEL,
    }
  })

  const cells: DataTableHeaderCell[] = LISTED.map((field, index) => ({
    key: `form-${field.key}`,
    label: field.sl !== undefined ? `${field.sl}. ${headOf(field)}` : headOf(field),
    className: `${HEAD_TONES[field.tone].cell} ${index === LISTED.length - 1 ? "border-r-2 border-border/90" : ""}`,
    labelClassName: LABEL,
  }))

  const [top, fieldRow] = headerRows
  const header: DataTableHeaderRow[] = [
    {
      ...top,
      cells: [
        top.cells[0],
        ...groups,
        ...top.cells.slice(1).filter((cell) => cell.key !== "merchandiser" && cell.key !== "master-schedule"),
      ],
    },
    {
      ...fieldRow,
      cells: [...cells, ...fieldRow.cells.filter((cell) => !replaced.has(cell.key))],
    },
  ]

  return { columns: [sl, ...getPoListFormColumns(), ...kept], headerRows: header }
}
