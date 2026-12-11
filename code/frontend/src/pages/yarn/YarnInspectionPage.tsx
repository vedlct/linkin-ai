import { FileSearch, PackageCheck } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetReferenceDataQuery,
  useGetYarnBatchesQuery,
  useInspectYarnBatchMutation,
  type YarnDeliveryBatch,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import { poNumbersOf } from "@/lib/po-search"

import { batchTone, dash, kg, messageOf, shortDate } from "./yarn-format"

/**
 * The verdict on each lot — and the thing that actually puts it in stock.
 *
 * Arriving is not receiving. A lot sits here at the gate until somebody decides
 * how much of it is acceptable, and only the accepted part is posted to the
 * ledger. Unaccepted yarn on the shelf is yarn the floor eventually knits with.
 *
 * A lot can be inspected more than once: the supplier replaces what was
 * rejected and it is looked at again. The second verdict does not erase the
 * first — both are kept, numbered, because the supplier performance figures are
 * counted from them.
 */

export function YarnInspectionPage() {
  const [filter, setFilter] = useState("Waiting")
  const [search, setSearch] = useState("")

  const batches = useGetYarnBatchesQuery(undefined)
  const reference = useGetReferenceDataQuery("stock_locations")

  const [inspect, inspecting] = useInspectYarnBatchMutation()
  const [inspectFor, setInspectFor] = useState<YarnDeliveryBatch | null>(null)

  const form = useForm<{
    accepted_qty: string
    rejected_qty: string
    location_id: string
    remarks: string
  }>()

  const all = useMemo(() => batches.data ?? [], [batches.data])
  const locations = useMemo(() => reference.data?.stock_locations ?? [], [reference.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((batch) => {
      const waiting = batch.inspection_status === "Pending" || batch.inspection_status === "Received"

      if (filter === "Waiting" && !waiting) return false
      if (filter === "Rejected" && batch.rejected_qty <= 0) return false
      if (filter === "Accepted" && batch.accepted_qty <= 0) return false

      if (!query) return true

      return [batch.batch_number, batch.challan_no, batch.order_no, batch.supplier, batch.item_name, ...poNumbersOf(batch)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const totals = useMemo(
    () => ({
      waiting: all.filter(
        (batch) => batch.inspection_status === "Pending" || batch.inspection_status === "Received"
      ).length,
      arrived: all.reduce((sum, batch) => sum + batch.quantity, 0),
      accepted: all.reduce((sum, batch) => sum + batch.accepted_qty, 0),
      rejected: all.reduce((sum, batch) => sum + batch.rejected_qty, 0),
    }),
    [all]
  )

  const rejectPct = totals.arrived > 0 ? (totals.rejected / totals.arrived) * 100 : 0

  const columns: DataTableColumn<YarnDeliveryBatch>[] = [
    {
      key: "batch_number",
      header: "Lot",
      value: (row) => row.batch_number,
      render: (row) => (
        <div>
          <p className="font-medium">{row.batch_number}</p>
          <p className="text-xs text-muted-foreground">{row.challan_no ?? dash}</p>
        </div>
      ),
    },
    {
      key: "order_no",
      header: "Order",
      render: (row) => (
        <div>
          <p>{row.order_no ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.supplier ?? dash}</p>
        </div>
      ),
    },
    { key: "item_name", header: "Yarn", render: (row) => row.item_name ?? dash },
    {
      key: "delivery_date",
      header: "Delivered",
      value: (row) => row.delivery_date ?? "",
      render: (row) => shortDate(row.delivery_date),
    },
    {
      key: "quantity",
      header: "Arrived",
      className: "text-right",
      value: (row) => row.quantity,
      render: (row) => <span className="tabular-nums">{kg(row.quantity, row.uom)}</span>,
    },
    {
      key: "accepted_qty",
      header: "Accepted",
      className: "text-right",
      value: (row) => row.accepted_qty,
      render: (row) => (
        <span className="font-medium tabular-nums text-emerald-600">
          {row.accepted_qty > 0 ? kg(row.accepted_qty) : dash}
        </span>
      ),
    },
    {
      key: "rejected_qty",
      header: "Rejected",
      className: "text-right",
      value: (row) => row.rejected_qty,
      render: (row) => (
        <span className="tabular-nums text-rose-600">
          {row.rejected_qty > 0 ? kg(row.rejected_qty) : dash}
        </span>
      ),
    },
    {
      key: "inspection_status",
      header: "Standing",
      render: (row) => (
        <div className="space-y-1">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              batchTone[row.inspection_status]
            )}
          >
            {row.inspection_status}
          </span>
          {row.inspections && row.inspections.length > 1 ? (
            <p className="text-[11px] text-muted-foreground">
              {row.inspections.length} attempts
            </p>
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
            form.reset({
              accepted_qty: String(row.undecided_qty > 0 ? row.undecided_qty : row.quantity),
              rejected_qty: "0",
              location_id: locations[0] ? String(locations[0].id) : "",
              remarks: "",
            })
            setInspectFor(row)
          }}
        >
          <FileSearch />
          {row.inspections && row.inspections.length > 0 ? "Re-inspect" : "Inspect"}
        </Button>
      ),
    },
  ]

  if (batches.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Lot inspection" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lot inspection"
        description="What is acceptable out of each lot. Only the accepted part reaches the store."
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Waiting"
          value={String(totals.waiting)}
          icon={FileSearch}
          tone={totals.waiting > 0 ? "warning" : "success"}
        />
        <MetricCard label="Arrived" value={kg(totals.arrived)} />
        <MetricCard label="Accepted" value={kg(totals.accepted)} tone="success" icon={PackageCheck} />
        <MetricCard
          label="Rejected"
          value={`${kg(totals.rejected)} · ${rejectPct.toFixed(1)}%`}
          tone={rejectPct >= 5 ? "danger" : rejectPct >= 2 ? "warning" : "default"}
        />
      </div>

      <SearchFilterBar
        filters={["Waiting", "All lots", "Accepted", "Rejected"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, lot, challan, order or supplier"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {batches.error ? (
        <EmptyState
          title="The lots could not be read"
          description={messageOf(batches.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "Waiting" ? "Nothing is waiting" : "No lot matches that"}
          description={
            filter === "Waiting"
              ? "Every lot that has arrived has been looked at."
              : "Try another filter, or clear the search."
          }
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      {inspectFor?.inspections && inspectFor.inspections.length > 0 ? (
        <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {inspectFor.batch_number} — what was decided before
          </h2>
          <ul className="space-y-2 text-sm">
            {inspectFor.inspections.map((attempt) => (
              <li key={attempt.id} className="rounded-2xl bg-secondary/60 px-4 py-2">
                <span className="font-medium">Attempt {attempt.attempt_no}</span> ·{" "}
                {attempt.verdict} · {kg(attempt.accepted_qty)} accepted,{" "}
                {kg(attempt.rejected_qty)} rejected
                {attempt.rejection_reason ? ` — ${attempt.rejection_reason}` : ""}
                <span className="block text-xs text-muted-foreground">
                  {attempt.inspected_by ?? dash} · {shortDate(attempt.inspected_at)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <RecordFormModal
        open={inspectFor !== null}
        title={`Inspect ${inspectFor?.batch_number ?? "the lot"}`}
        description="The accepted quantity is posted to the stock ledger as this is saved, so there is no moment when the yarn is accepted and not on the shelf."
        fields={[
          { name: "accepted_qty", label: "Accepted", type: "number", required: true },
          { name: "rejected_qty", label: "Rejected", type: "number" },
          {
            name: "location_id",
            label: "Taken into",
            type: "select",
            options: locations.map((location) => ({
              label: location.name ?? location.code ?? String(location.id),
              value: String(location.id),
            })),
            hint: "Required whenever anything is accepted — stock that is nowhere is stock nobody can find.",
          },
          {
            name: "remarks",
            label: "Note",
            type: "textarea",
            hint: "Where something is rejected this becomes the reason the supplier is given.",
          },
        ]}
        register={form.register}
        busy={inspecting.isLoading}
        submitLabel="Record the verdict"
        maxWidthClassName="max-w-xl"
        onClose={() => setInspectFor(null)}
        onReset={() => form.reset()}
        onSubmit={form.handleSubmit(async (values) => {
          if (!inspectFor) return

          const result = await inspect({
            id: inspectFor.id,
            accepted_qty: Number(values.accepted_qty),
            rejected_qty: Number(values.rejected_qty || 0),
            ...(values.location_id ? { location_id: Number(values.location_id) } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The verdict was not recorded."))
            return
          }

          toast.success("Recorded. The accepted part is in the store.")
          setInspectFor(null)
        })}
      />
    </div>
  )
}
