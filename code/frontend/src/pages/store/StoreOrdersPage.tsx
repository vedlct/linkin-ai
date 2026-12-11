import { Boxes, CalendarClock, ClipboardList } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { DepartmentOrderBoard } from "@/components/shared/department-progress"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetStoreOrdersQuery,
  useUpdateStoreOrderMutation,
  type StoreOrderSnapshot,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, qty, shortDate, verdictTone } from "./store-format"

/**
 * Every order, as the store sees it.
 *
 * One row per order, kept by trigger rather than assembled here — which is why
 * opening this does not read the whole receipt and issue history. received and
 * issued are the triggers'; the balance between them is generated.
 *
 * What the store owns on this screen is the annotations: when the trims are
 * expected, and a note. Those are the store's own knowledge and belong nowhere
 * else.
 */

export function StoreOrdersPage() {
  const [filter, setFilter] = useState("All orders")
  const [search, setSearch] = useState("")

  const orders = useGetStoreOrdersQuery(undefined)
  const [update, updating] = useUpdateStoreOrderMutation()
  const [editFor, setEditFor] = useState<StoreOrderSnapshot | null>(null)

  const form = useForm<{ eta: string; remarks: string }>()

  const all = useMemo(() => orders.data ?? [], [orders.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()
    const today = new Date().toISOString().slice(0, 10)

    return all.filter((row) => {
      if (filter === "In stock" && row.stock_balance <= 0) return false
      if (filter === "Nothing arrived" && row.received_qty > 0) return false
      if (filter === "Overdue" && !(row.eta !== null && row.eta < today && row.received_qty <= 0)) {
        return false
      }

      if (!query) return true

      return [row.po_number, row.buyer, row.style_no, row.supplier]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const totals = useMemo(
    () => ({
      orders: rows.length,
      received: rows.reduce((sum, row) => sum + row.received_qty, 0),
      issued: rows.reduce((sum, row) => sum + row.issued_qty, 0),
      balance: rows.reduce((sum, row) => sum + row.stock_balance, 0),
    }),
    [rows]
  )

  const columns: DataTableColumn<StoreOrderSnapshot>[] = [
    {
      key: "po_number",
      header: "Order",
      value: (row) => row.po_number ?? "",
      render: (row) => (
        <div>
          <p className="font-medium">{row.po_number ?? dash}</p>
          <p className="text-xs text-muted-foreground">
            {[row.buyer, row.style_no].filter(Boolean).join(" · ") || dash}
          </p>
        </div>
      ),
    },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    {
      key: "eta",
      header: "Expected",
      value: (row) => row.eta ?? "",
      render: (row) => {
        const late =
          row.eta !== null && row.received_qty <= 0 && row.eta < new Date().toISOString().slice(0, 10)

        return (
          <span className={cn(late && "font-semibold text-rose-600")}>{shortDate(row.eta)}</span>
        )
      },
    },
    {
      key: "delivery_date",
      header: "Ship by",
      value: (row) => row.delivery_date ?? "",
      render: (row) => shortDate(row.delivery_date),
    },
    {
      key: "received_qty",
      header: "Received",
      className: "text-right",
      value: (row) => row.received_qty,
      render: (row) => <span className="tabular-nums">{qty(row.received_qty)}</span>,
    },
    {
      key: "issued_qty",
      header: "Issued",
      className: "text-right",
      value: (row) => row.issued_qty,
      render: (row) => (
        <span className="tabular-nums text-muted-foreground">{qty(row.issued_qty)}</span>
      ),
    },
    {
      key: "stock_balance",
      header: "On the shelf",
      className: "text-right",
      value: (row) => row.stock_balance,
      render: (row) => (
        <span className="font-semibold tabular-nums">{qty(row.stock_balance)}</span>
      ),
    },
    {
      key: "inspection_status",
      header: "Checking",
      render: (row) => (
        <div className="space-y-1">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              verdictTone[row.inspection_status] ?? verdictTone.Pending
            )}
          >
            {row.inspection_status}
          </span>
          {row.inspection_date ? (
            <p className="text-[11px] text-muted-foreground">{shortDate(row.inspection_date)}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            form.reset({ eta: row.eta ?? "", remarks: row.remarks ?? "" })
            setEditFor(row)
          }}
        >
          <CalendarClock />
          Expected
        </Button>
      ),
    },
  ]

  if (orders.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Store PO list" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store PO list"
        description="Every order's trims: what has arrived, what has gone to the floors, and what is left."
      />

      <DepartmentOrderBoard block="store" />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Orders" value={String(totals.orders)} icon={ClipboardList} />
        <MetricCard label="Received" value={qty(totals.received)} />
        <MetricCard label="Issued" value={qty(totals.issued)} />
        <MetricCard label="On the shelf" value={qty(totals.balance)} icon={Boxes} tone="success" />
      </div>

      <SearchFilterBar
        filters={["All orders", "In stock", "Nothing arrived", "Overdue"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, buyer, style or supplier"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {orders.error ? (
        <EmptyState
          title="The orders could not be read"
          description={messageOf(orders.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No order matches that"
          description="An order appears here once trims have been expected, received or issued against it."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      <RecordFormModal
        open={editFor !== null}
        title={`When the trims are expected on ${editFor?.po_number ?? "this order"}`}
        description="The store's own knowledge. The quantities beside it belong to the deliveries and issues that produced them."
        fields={[
          { name: "eta", label: "Expected", type: "date" },
          { name: "remarks", label: "Note", type: "textarea" },
        ]}
        register={form.register}
        busy={updating.isLoading}
        submitLabel="Save"
        maxWidthClassName="max-w-xl"
        onClose={() => setEditFor(null)}
        onReset={() => form.reset()}
        onSubmit={form.handleSubmit(async (values) => {
          if (!editFor) return

          const result = await update({
            poId: editFor.po_id,
            ...(values.eta ? { eta: values.eta } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "It was not saved."))
            return
          }

          toast.success("Saved.")
          setEditFor(null)
        })}
      />
    </div>
  )
}
