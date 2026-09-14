import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import {
  useGetFloorIssuesQuery,
  type ProductionStage,
  type FloorIssueRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../../budget/budget-format"
import { floorLabel } from "./floor-format"

/**
 * What the store actually gave the floor.
 *
 * Read-only, and deliberately: the store issues, the floor receives. A screen
 * that let the floor record what it thinks it was given would produce two
 * counts of one trolley, and the store's is the one the stock ledger follows.
 *
 * The name signed for is a name rather than a user, because the person who
 * takes a trolley of trims is usually not somebody with a login.
 */
export function FloorIssueLogPage({ stage }: { stage: ProductionStage }) {
  const issues = useGetFloorIssuesQuery({ stage })

  const columns: DataTableColumn<FloorIssueRow>[] = [
    { key: "issue_no", header: "Issue" },
    {
      key: "requisition_no",
      header: "Against",
      render: (row) => row.requisition_no ?? dash,
    },
    { key: "po_number", header: "Order", render: (row) => row.po_number ?? `#${row.po_id}` },
    {
      key: "line_count",
      header: "Lines",
      className: "text-right",
      value: (row) => row.line_count ?? 0,
      render: (row) =>
        row.line_count ? row.line_count : <span className="text-muted-foreground">{dash}</span>,
    },
    {
      key: "issue_date",
      header: "Issued",
      value: (row) => row.issue_date ?? "",
      render: (row) => shortDate(row.issue_date),
    },
    {
      key: "received_by_name",
      header: "Signed for by",
      render: (row) => row.received_by_name ?? dash,
    },
    { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
    {
      key: "remarks",
      header: "Note",
      sortable: false,
      render: (row) => <span className="text-muted-foreground">{row.remarks ?? dash}</span>,
    },
  ]

  if (issues.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={`${floorLabel[stage]} Store Issuance Log`} />
        <LoadingState />
      </div>
    )
  }

  const rows = issues.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader title={`${floorLabel[stage]} Store Issuance Log`} />

      {issues.error ? (
        <EmptyState
          title="The log could not be read"
          description={messageOf(issues.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="The store has issued nothing to this floor"
          description="Once store control issues materials against a requisition from here, they appear on this log."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by issue, requisition or order"
          emptyMessage="No issue matches that."
        />
      )}
    </div>
  )
}
