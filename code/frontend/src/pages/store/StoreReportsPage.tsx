import { AlertTriangle, FileSearch, Truck } from "lucide-react"
import { useMemo, useState } from "react"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { cn } from "@/lib/utils"
import {
  useGetStoreInspectionsQuery,
  useGetStoreReceiptsQuery,
  type StoreInspectionRow,
  type StoreReceipt,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, qty, receiptTone, shortDate, verdictTone } from "./store-format"

/**
 * The store's two reports, which the client names separately.
 *
 * The receiving report is a list of deliveries. The inspection report is a list
 * of verdicts, which is not the same list: a line looked at twice appears twice,
 * because the first verdict is what the supplier was told and the record of a
 * supplier is the history of those.
 *
 * Both are shown on one screen with a switch, because they are read one after
 * the other — "what came in this month, and how much of it was any good".
 */

export function StoreReportsPage() {
  const [which, setWhich] = useState("Inspections")
  const [search, setSearch] = useState("")

  const inspections = useGetStoreInspectionsQuery(undefined)
  const receipts = useGetStoreReceiptsQuery(undefined)

  const inspecting = which === "Inspections" || which === "Rejections only"

  const inspectionRows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return (inspections.data ?? []).filter((row) => {
      if (which === "Rejections only" && row.rejected_qty <= 0) return false
      if (!query) return true

      return [row.receipt_no, row.challan_no, row.po_number, row.supplier, row.material]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [inspections.data, search, which])

  const receiptRows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return (receipts.data ?? []).filter((row) => {
      if (!query) return true

      return [row.receipt_no, row.challan_no, row.batch_number, row.po_number, row.supplier]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [receipts.data, search])

  const totals = useMemo(() => {
    const accepted = inspectionRows.reduce((sum, row) => sum + row.accepted_qty, 0)
    const rejected = inspectionRows.reduce((sum, row) => sum + row.rejected_qty, 0)
    const decided = accepted + rejected

    return {
      verdicts: inspectionRows.length,
      deliveries: receiptRows.length,
      accepted,
      rejected,
      rejectPct: decided > 0 ? (rejected / decided) * 100 : 0,
    }
  }, [inspectionRows, receiptRows])

  const inspectionColumns: DataTableColumn<StoreInspectionRow>[] = [
    {
      key: "inspected_at",
      header: "Checked",
      value: (row) => row.inspected_at ?? "",
      render: (row) => (
        <div>
          <p>{shortDate(row.inspected_at)}</p>
          <p className="text-xs text-muted-foreground">{row.inspected_by ?? ""}</p>
        </div>
      ),
    },
    {
      key: "receipt_no",
      header: "Delivery",
      value: (row) => row.receipt_no ?? "",
      render: (row) => (
        <div>
          <p className="font-medium">{row.receipt_no ?? dash}</p>
          <p className="text-xs text-muted-foreground">
            {[row.challan_no, row.po_number].filter(Boolean).join(" · ") || dash}
          </p>
        </div>
      ),
    },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    {
      key: "material",
      header: "Item",
      render: (row) => (
        <div>
          <p>{row.material ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.material_code ?? ""}</p>
        </div>
      ),
    },
    {
      key: "attempt_no",
      header: "Look",
      className: "text-right",
      value: (row) => row.attempt_no,
      render: (row) =>
        row.attempt_no > 1 ? (
          <span className="font-semibold text-amber-600">#{row.attempt_no}</span>
        ) : (
          <span className="text-muted-foreground">#1</span>
        ),
    },
    {
      key: "received_qty",
      header: "Arrived",
      className: "text-right",
      value: (row) => row.received_qty,
      render: (row) => <span className="tabular-nums">{qty(row.received_qty, row.uom)}</span>,
    },
    {
      key: "accepted_qty",
      header: "Accepted",
      className: "text-right",
      value: (row) => row.accepted_qty,
      render: (row) => (
        <span className="tabular-nums text-emerald-600">{qty(row.accepted_qty)}</span>
      ),
    },
    {
      key: "rejected_qty",
      header: "Rejected",
      className: "text-right",
      value: (row) => row.rejected_qty,
      render: (row) =>
        row.rejected_qty > 0 ? (
          <span className="font-semibold tabular-nums text-rose-600">
            {qty(row.rejected_qty)}
          </span>
        ) : (
          <span className="text-muted-foreground">{dash}</span>
        ),
    },
    {
      key: "inspection_status",
      header: "Verdict",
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
          {row.rejection_reason ? (
            <p className="max-w-[16rem] text-[11px] text-rose-600">{row.rejection_reason}</p>
          ) : null}
        </div>
      ),
    },
  ]

  const receiptColumns: DataTableColumn<StoreReceipt>[] = [
    {
      key: "receive_date",
      header: "Arrived",
      value: (row) => row.receive_date ?? "",
      render: (row) => shortDate(row.receive_date),
    },
    {
      key: "receipt_no",
      header: "Delivery",
      value: (row) => row.receipt_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.receipt_no}</p>
          <p className="text-xs text-muted-foreground">
            {[row.challan_no, row.batch_number].filter(Boolean).join(" · ") || dash}
          </p>
        </div>
      ),
    },
    { key: "po_number", header: "Order", render: (row) => row.po_number ?? dash },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    {
      key: "lines",
      header: "Items",
      className: "text-right",
      sortable: false,
      value: (row) => row.lines.length,
      render: (row) => String(row.lines.length),
    },
    {
      key: "received_qty",
      header: "Arrived",
      className: "text-right",
      value: (row) => row.received_qty,
      render: (row) => <span className="tabular-nums">{qty(row.received_qty)}</span>,
    },
    {
      key: "accepted_qty",
      header: "Accepted",
      className: "text-right",
      value: (row) => row.accepted_qty,
      render: (row) => (
        <span className="tabular-nums text-emerald-600">{qty(row.accepted_qty)}</span>
      ),
    },
    {
      key: "status",
      header: "Standing",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            receiptTone[row.status]
          )}
        >
          {row.status}
        </span>
      ),
    },
  ]

  if (inspections.isLoading || receipts.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Store reports" />
        <LoadingState />
      </div>
    )
  }

  const error = inspections.error ?? receipts.error

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store reports"
        description="What came in, and how much of it was any good."
        actions={
          <ReportExportButtons
            reportTitle={inspecting ? "Accessories Inspection Report" : "Accessories Receiving Report"}
            tables={
              inspecting
                ? [
                    {
                      title: "Accessories Inspection Report",
                      columns: [
                        "Checked",
                        "By",
                        "Delivery",
                        "Challan",
                        "Order",
                        "Supplier",
                        "Item",
                        "Code",
                        "Look",
                        "Arrived",
                        "Accepted",
                        "Rejected",
                        "Verdict",
                        "Reason",
                      ],
                      rows: inspectionRows.map((row) => [
                        row.inspected_at,
                        row.inspected_by,
                        row.receipt_no,
                        row.challan_no,
                        row.po_number,
                        row.supplier,
                        row.material,
                        row.material_code,
                        row.attempt_no,
                        row.received_qty,
                        row.accepted_qty,
                        row.rejected_qty,
                        row.inspection_status,
                        row.rejection_reason,
                      ]),
                    },
                  ]
                : [
                    {
                      title: "Accessories Receiving Report",
                      columns: [
                        "Arrived",
                        "Delivery",
                        "Challan",
                        "Lot",
                        "Order",
                        "Supplier",
                        "Items",
                        "Received",
                        "Accepted",
                        "Rejected",
                        "Standing",
                      ],
                      rows: receiptRows.map((row) => [
                        row.receive_date,
                        row.receipt_no,
                        row.challan_no,
                        row.batch_number,
                        row.po_number,
                        row.supplier,
                        row.lines.length,
                        row.received_qty,
                        row.accepted_qty,
                        row.rejected_qty,
                        row.status,
                      ]),
                    },
                  ]
            }
          />
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Deliveries" value={String(totals.deliveries)} icon={Truck} />
        <MetricCard label="Verdicts" value={String(totals.verdicts)} icon={FileSearch} />
        <MetricCard label="Accepted" value={qty(totals.accepted)} tone="success" />
        <MetricCard
          label="Rejected"
          value={`${qty(totals.rejected)} · ${totals.rejectPct.toFixed(1)}%`}
          icon={AlertTriangle}
          tone={totals.rejectPct >= 5 ? "danger" : totals.rejectPct >= 2 ? "warning" : "default"}
        />
      </div>

      <SearchFilterBar
        filters={["Inspections", "Rejections only", "Deliveries"]}
        activeFilter={which}
        onFilterChange={setWhich}
        searchPlaceholder="Search by delivery, challan, order, supplier or item"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {error ? (
        <EmptyState
          title="The reports could not be read"
          description={messageOf(error, "The server did not answer.")}
        />
      ) : inspecting ? (
        inspectionRows.length === 0 ? (
          <EmptyState
            title={which === "Rejections only" ? "Nothing has been rejected" : "Nothing has been checked"}
            description="A verdict appears here as each delivery line is settled."
          />
        ) : (
          <DataTable columns={inspectionColumns} data={inspectionRows} searchable={false} />
        )
      ) : receiptRows.length === 0 ? (
        <EmptyState
          title="No delivery has been recorded"
          description="Deliveries appear here as they are entered from the challan."
        />
      ) : (
        <DataTable columns={receiptColumns} data={receiptRows} searchable={false} />
      )}
    </div>
  )
}
