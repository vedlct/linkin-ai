import { ArrowUpFromLine, CheckCircle2, ClipboardList, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useApproveStoreRequisitionMutation,
  useCreateStoreIssueMutation,
  useGetReferenceDataQuery,
  useGetStoreInventoryQuery,
  useGetStoreIssuesQuery,
  useGetStoreRequisitionsQuery,
  type StoreRequisitionRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, qty, requisitionTone, shortDate } from "./store-format"

/**
 * What the floors are waiting for, and handing it over.
 *
 * The store's queue rather than the floor's: a requisition is read here to
 * decide whether to serve it, so each line shows what has already gone out
 * against it and what is still owed.
 *
 * Agreeing and issuing are separate steps because they are separate decisions,
 * made by different people on different days. What they are not is separate
 * screens — the person deciding is standing at the shelf.
 *
 * Naming the requisition line on an issue is what makes the request fill up.
 * Without it the store hands over every button a floor asked for, the
 * requisition still reads as fully pending, and the store sends them again.
 */

type IssueDraft = {
  stock_item_id: number
  lot_no: string | null
  material_name: string | null
  qty_available: number
  requisition_line_id: number | null
  issued_qty: string
}

export function StoreRequisitionQueuePage() {
  const [filter, setFilter] = useState("Open")
  const [search, setSearch] = useState("")

  const requisitions = useGetStoreRequisitionsQuery(undefined)
  const issues = useGetStoreIssuesQuery(undefined)
  const inventory = useGetStoreInventoryQuery({ inStockOnly: true })
  const reference = useGetReferenceDataQuery("floor_locations")

  const [approve] = useApproveStoreRequisitionMutation()
  const [issue, issuing] = useCreateStoreIssueMutation()

  const [issueFor, setIssueFor] = useState<StoreRequisitionRow | null>(null)
  const [drafts, setDrafts] = useState<IssueDraft[]>([])

  const header = useForm<{ to_location_id: string; received_by_name: string; remarks: string }>()

  const all = useMemo(() => requisitions.data ?? [], [requisitions.data])
  const lots = useMemo(() => inventory.data ?? [], [inventory.data])
  const floors = useMemo(() => reference.data?.floor_locations ?? [], [reference.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((requisition) => {
      const open = ["Pending", "Approved", "Partially Issued"].includes(requisition.status)

      if (filter === "Open" && !open) return false
      if (filter === "Waiting on us" && requisition.status !== "Pending") return false
      if (filter === "Done" && requisition.status !== "Issued") return false

      if (!query) return true

      return [requisition.requisition_no, requisition.po_number, requisition.buyer, requisition.requesting_stage]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const totals = useMemo(
    () => ({
      pending: all.filter((requisition) => requisition.status === "Pending").length,
      partial: all.filter((requisition) => requisition.status === "Partially Issued").length,
      owed: all.reduce(
        (sum, requisition) =>
          sum + requisition.lines.reduce((lineSum, line) => lineSum + line.pending_qty, 0),
        0
      ),
      issuedNotes: issues.data?.length ?? 0,
    }),
    [all, issues.data]
  )

  const columns: DataTableColumn<StoreRequisitionRow>[] = [
    {
      key: "requisition_no",
      header: "Request",
      value: (row) => row.requisition_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.requisition_no}</p>
          <p className="text-xs text-muted-foreground">{row.po_number ?? dash}</p>
        </div>
      ),
    },
    { key: "requesting_stage", header: "From", render: (row) => row.requesting_stage },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
    {
      key: "required_by_date",
      header: "Needed by",
      value: (row) => row.required_by_date ?? "",
      render: (row) => {
        const overdue =
          row.required_by_date !== null &&
          row.status !== "Issued" &&
          row.required_by_date < new Date().toISOString().slice(0, 10)

        return (
          <span className={cn(overdue && "font-semibold text-rose-600")}>
            {shortDate(row.required_by_date)}
          </span>
        )
      },
    },
    {
      key: "lines",
      header: "Items",
      sortable: false,
      render: (row) => (
        <div className="space-y-0.5">
          {row.lines.map((line) => (
            <p key={line.id} className="text-xs">
              <span className="font-medium">{line.material ?? dash}</span>{" "}
              <span className="tabular-nums text-muted-foreground">
                {qty(line.issued_qty)} of {qty(line.requested_qty, line.uom)}
              </span>
              {line.pending_qty > 0.001 ? (
                <span className="tabular-nums text-amber-600"> · {qty(line.pending_qty)} owed</span>
              ) : (
                <CheckCircle2 className="ml-1 inline size-3 text-emerald-600" />
              )}
            </p>
          ))}
        </div>
      ),
    },
    {
      key: "status",
      header: "Standing",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            requisitionTone[row.status]
          )}
        >
          {row.status}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-1">
          {row.status === "Pending" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const result = await approve(row.id)

                if ("error" in result && result.error) {
                  toast.error(messageOf(result.error, "It was not agreed to."))
                  return
                }

                toast.success("Agreed. It can be served.")
              }}
            >
              Agree
            </Button>
          ) : null}
          {["Pending", "Approved", "Partially Issued"].includes(row.status) ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                header.reset({
                  to_location_id: floors[0] ? String(floors[0].id) : "",
                  received_by_name: "",
                  remarks: "",
                })
                // Each owed line offered with a lot of the same item, so the
                // usual case — send what was asked for — is one click.
                setDrafts(
                  row.lines
                    .filter((line) => line.pending_qty > 0.001)
                    .map((line) => {
                      const lot = lots.find(
                        (candidate) =>
                          candidate.material_id === line.material_id && candidate.qty_available > 0
                      )

                      return {
                        stock_item_id: lot?.stock_item_id ?? 0,
                        lot_no: lot?.lot_no ?? null,
                        material_name: line.material,
                        qty_available: lot?.qty_available ?? 0,
                        requisition_line_id: line.id,
                        issued_qty: String(Math.min(line.pending_qty, lot?.qty_available ?? 0)),
                      }
                    })
                )
                setIssueFor(row)
              }}
            >
              <ArrowUpFromLine />
              Issue
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  if (requisitions.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Floor requests" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Floor requests"
        description="What the floors have asked the store for, and what is still owed against each line."
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Waiting on us"
          value={String(totals.pending)}
          icon={ClipboardList}
          tone={totals.pending > 0 ? "warning" : "success"}
        />
        <MetricCard label="Part sent" value={String(totals.partial)} />
        <MetricCard label="Still owed" value={qty(totals.owed)} />
        <MetricCard label="Issue notes" value={String(totals.issuedNotes)} />
      </div>

      <SearchFilterBar
        filters={["Open", "Waiting on us", "Done", "All requests"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, request, buyer or floor"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {requisitions.error ? (
        <EmptyState
          title="The requests could not be read"
          description={messageOf(requisitions.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "Open" ? "Nothing is outstanding" : "No request matches that"}
          description="A floor raises a requisition against an order, and the store serves it from the shelf."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      {issues.data && issues.data.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            What has gone out
          </h2>
          <div className="overflow-x-auto rounded-[2rem] border border-border/70 bg-card">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border/60">
                  <th className="p-3">Note</th>
                  <th className="p-3">Against</th>
                  <th className="p-3">To</th>
                  <th className="p-3">Issued</th>
                  <th className="p-3 text-right">Total</th>
                  <th className="p-3">Taken by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {issues.data.slice(0, 25).map((note) => (
                  <tr key={note.id}>
                    <td className="p-3">
                      <p className="font-medium">{note.issue_no}</p>
                      <p className="text-xs text-muted-foreground">{note.po_number ?? dash}</p>
                    </td>
                    <td className="p-3">{note.requisition_no ?? dash}</td>
                    <td className="p-3">{note.to_stage}</td>
                    <td className="p-3">{shortDate(note.issue_date)}</td>
                    <td className="p-3 text-right tabular-nums">{qty(note.total_qty)}</td>
                    <td className="p-3">{note.received_by_name ?? dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {issueFor ? (
        <IssueForm
          requisition={issueFor}
          drafts={drafts}
          onDraftsChange={setDrafts}
          floors={floors}
          form={header}
          busy={issuing.isLoading}
          onClose={() => setIssueFor(null)}
          onSubmit={header.handleSubmit(async (values) => {
            const lines = drafts
              .filter((draft) => draft.stock_item_id > 0 && Number(draft.issued_qty) > 0)
              .map((draft) => ({
                stock_item_id: draft.stock_item_id,
                issued_qty: Number(draft.issued_qty),
                ...(draft.requisition_line_id
                  ? { requisition_line_id: draft.requisition_line_id }
                  : {}),
              }))

            if (lines.length === 0) {
              toast.error("Name at least one lot — a note with no lines has issued nothing.")
              return
            }

            const result = await issue({
              requisition_id: issueFor.id,
              to_location_id: Number(values.to_location_id),
              lines,
              ...(values.received_by_name ? { received_by_name: values.received_by_name } : {}),
              ...(values.remarks ? { remarks: values.remarks } : {}),
            })

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "Nothing was issued."))
              return
            }

            toast.success("Issued. The request has moved with it.")
            setIssueFor(null)
          })}
        />
      ) : null}
    </div>
  )
}

function IssueForm({
  requisition,
  drafts,
  onDraftsChange,
  floors,
  form,
  busy,
  onClose,
  onSubmit,
}: {
  requisition: StoreRequisitionRow
  drafts: IssueDraft[]
  onDraftsChange: (lines: IssueDraft[]) => void
  floors: Array<{ id: string | number; code?: string | null; name?: string | null }>
  form: ReturnType<typeof useForm<{ to_location_id: string; received_by_name: string; remarks: string }>>
  busy: boolean
  onClose: () => void
  onSubmit: () => void
}) {
  const fieldClass =
    "w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"

  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/45 px-4 py-10">
      <form
        className="w-full max-w-3xl space-y-5 rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl"
        onSubmit={onSubmit}
      >
        <div>
          <h2 className="text-lg font-semibold">
            Issue against {requisition.requisition_no}
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {requisition.requesting_stage} asked for these on {shortDate(requisition.required_by_date)}.
            What goes out is taken off the shelf and off the request at the same time.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="to_location_id" className="text-sm font-medium">
              Going to
            </label>
            <select
              id="to_location_id"
              className={fieldClass}
              {...form.register("to_location_id", { required: true })}
              required
            >
              {floors.map((floor) => (
                <option key={floor.id} value={floor.id}>
                  {floor.name ?? floor.code}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="received_by_name" className="text-sm font-medium">
              Taken by
            </label>
            <input
              id="received_by_name"
              className={fieldClass}
              placeholder="Name on the floor"
              {...form.register("received_by_name")}
            />
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            What is going out
          </h3>

          {drafts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing is owed on this request.</p>
          ) : (
            drafts.map((draft, index) => (
              <div
                key={index}
                className="grid items-center gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[1.8fr_1fr_1fr_auto]"
              >
                <div>
                  <p className="text-sm font-medium">{draft.material_name ?? dash}</p>
                  <p className="text-xs text-muted-foreground">
                    {draft.stock_item_id > 0
                      ? `Lot ${draft.lot_no ?? dash}`
                      : "No lot of this item is on the shelf"}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">{qty(draft.qty_available)} free</p>
                <input
                  aria-label="Quantity issued"
                  type="number"
                  step="any"
                  className={fieldClass}
                  value={draft.issued_qty}
                  onChange={(event) =>
                    onDraftsChange(
                      drafts.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, issued_qty: event.target.value } : row
                      )
                    )
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Take this item off the note"
                  onClick={() => onDraftsChange(drafts.filter((_, rowIndex) => rowIndex !== index))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="remarks" className="text-sm font-medium">
            Note
          </label>
          <input id="remarks" className={fieldClass} {...form.register("remarks")} />
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Issuing…" : "Issue it"}
          </Button>
        </div>
      </form>
    </div>
  )
}
