import { AlertTriangle, ArrowRightLeft, ClipboardCheck, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import {
  useCreateTransferMutation,
  useGetMerchandiseOrdersQuery,
  useGetProductionStagesQuery,
  useGetTransferSummaryQuery,
  useGetTransfersQuery,
  useReceiveTransferMutation,
  useSettleTransferMutation,
  type ProductionTransferRow,
  type TransferState,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * Garments moving from one floor to the next.
 *
 * Two counts, taken by two people, and the gap between them. Knitting says it
 * sent 4,000 and linking says it received 3,940 — the sixty pieces become a
 * question somebody has to answer, which is the entire reason both sides are
 * recorded rather than one.
 *
 * The receiving floor's count is what gets written, and the discrepancy is the
 * database's: no floor can declare that nothing is missing. Closing a dispute
 * means explaining it, never correcting a count — rewriting one number to make
 * the two agree is how a floor's losses stop being visible.
 */

const stateTone: Record<TransferState, string> = {
  "Awaiting count": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Received: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Short: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  Disputed: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}

export function TransfersPage() {
  /**
   * Three roles hold production read-only — management, GM Boss and
   * merchandising all watch the floors without moving anything. Offering them
   * a button the server refuses teaches them that from an error message
   * instead of from the screen.
   *
   * This decides what to draw, never what is allowed. The server decides that
   * on every request, from the same grant.
   */
  const { canWrite } = useAuth()

  const [filter, setFilter] = useState("Open")
  const [search, setSearch] = useState("")

  const transfers = useGetTransfersQuery(undefined)
  const summary = useGetTransferSummaryQuery(undefined)
  const stages = useGetProductionStagesQuery(undefined)
  const orders = useGetMerchandiseOrdersQuery(undefined)

  const [send, sending] = useCreateTransferMutation()
  const [receive, receiving] = useReceiveTransferMutation()
  const [settle, settling] = useSettleTransferMutation()

  const [sendShown, setSendShown] = useState(false)
  const [receiveFor, setReceiveFor] = useState<ProductionTransferRow | null>(null)
  const [settleFor, setSettleFor] = useState<ProductionTransferRow | null>(null)

  const sendForm = useForm<{
    po_id: string
    from_stage_id: string
    to_stage_id: string
    transferred_qty: string
    transfer_date: string
    remarks: string
  }>()
  const receiveForm = useForm<{ received_qty: string; remarks: string }>()
  const settleForm = useForm<{ explanation: string }>()

  const all = useMemo(() => transfers.data ?? [], [transfers.data])
  const stageOptions = useMemo(() => stages.data ?? [], [stages.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((transfer) => {
      if (filter === "Open" && transfer.status === "Received") return false
      if (filter === "Awaiting count" && transfer.status !== "Sent") return false
      if (filter === "Disputed" && transfer.status !== "Disputed") return false

      if (!query) return true

      return [transfer.transfer_no, transfer.po_number, transfer.style_no, transfer.to_stage]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const sendFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "po_id",
        label: "Order",
        type: "select",
        required: true,
        options: (orders.data ?? []).map((order) => ({
          label: [order.poNumber, order.style].filter(Boolean).join(" · "),
          value: order.id,
        })),
      },
      {
        name: "from_stage_id",
        label: "From",
        type: "select",
        hint: "Left empty where goods enter the first floor — nothing is upstream of knitting.",
        options: [
          { label: "Goods in", value: "" },
          ...stageOptions.map((stage) => ({
            label: stage.name,
            value: String(stage.id),
          })),
        ],
      },
      {
        name: "to_stage_id",
        label: "To",
        type: "select",
        required: true,
        options: stageOptions.map((stage) => ({
          label: stage.name,
          value: String(stage.id),
        })),
      },
      {
        name: "transferred_qty",
        label: "Counted out",
        type: "number",
        required: true,
        hint: "What the sending floor counted. The receiving floor counts it in separately.",
      },
      { name: "transfer_date", label: "Handed over", type: "date" },
      { name: "remarks", label: "Note", type: "textarea" },
    ],
    [orders.data, stageOptions]
  )

  const columns: DataTableColumn<ProductionTransferRow>[] = [
    {
      key: "transfer_no",
      header: "Hand-over",
      value: (row) => row.transfer_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.transfer_no}</p>
          <p className="text-xs text-muted-foreground">
            {[row.po_number, row.style_no].filter(Boolean).join(" · ") || dash}
          </p>
        </div>
      ),
    },
    {
      key: "to_stage",
      header: "Route",
      value: (row) => `${row.from_stage} ${row.to_stage}`,
      render: (row) => (
        <span className="inline-flex items-center gap-1.5 text-xs">
          {row.from_stage}
          <ArrowRightLeft className="size-3 text-muted-foreground" />
          <span className="font-medium">{row.to_stage ?? dash}</span>
        </span>
      ),
    },
    {
      key: "transfer_date",
      header: "Handed over",
      value: (row) => row.transfer_date ?? "",
      render: (row) => (
        <div>
          <p>{shortDate(row.transfer_date)}</p>
          <p className="text-xs text-muted-foreground">{row.transferred_by ?? ""}</p>
        </div>
      ),
    },
    {
      key: "transferred_qty",
      header: "Sent",
      className: "text-right",
      value: (row) => row.transferred_qty,
      render: (row) => <span className="tabular-nums">{qty(row.transferred_qty)}</span>,
    },
    {
      key: "received_qty",
      header: "Counted in",
      className: "text-right",
      value: (row) => row.received_qty ?? -1,
      render: (row) =>
        row.received_qty === null ? (
          <span className="text-xs text-muted-foreground">not yet</span>
        ) : (
          <div>
            <span className="font-medium tabular-nums">{qty(row.received_qty)}</span>
            <p className="text-xs text-muted-foreground">{row.received_by ?? ""}</p>
          </div>
        ),
    },
    {
      key: "discrepancy_qty",
      header: "Gap",
      className: "text-right",
      value: (row) => Math.abs(row.discrepancy_qty),
      render: (row) =>
        Math.abs(row.discrepancy_qty) < 0.001 ? (
          <span className="text-muted-foreground">{dash}</span>
        ) : (
          <span className="font-semibold tabular-nums text-rose-600">
            {qty(row.discrepancy_qty)}
          </span>
        ),
    },
    {
      key: "state",
      header: "Standing",
      render: (row) => (
        <div className="space-y-1">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              stateTone[row.state]
            )}
          >
            {row.state}
          </span>
          {row.remarks ? (
            <p className="max-w-[16rem] text-[11px] text-muted-foreground">{row.remarks}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <div className="flex justify-end gap-1">
          {canWrite("production") && row.status === "Sent" ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                receiveForm.reset({ received_qty: String(row.transferred_qty), remarks: "" })
                setReceiveFor(row)
              }}
            >
              <ClipboardCheck />
              Count in
            </Button>
          ) : null}
          {canWrite("production") && row.status === "Disputed" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                settleForm.reset({ explanation: "" })
                setSettleFor(row)
              }}
            >
              Explain
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  if (transfers.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Floor hand-overs" />
        <LoadingState />
      </div>
    )
  }

  const figures = summary.data

  return (
    <div className="space-y-6">
      <PageHeader
        title="Floor hand-overs"
        description="What each floor sent, what the next floor counted in, and the difference between them."
        actions={
          !canWrite("production") ? null : (
          <Button
            type="button"
            onClick={() => {
              sendForm.reset({
                po_id: "",
                from_stage_id: "",
                to_stage_id: "",
                transferred_qty: "",
                transfer_date: new Date().toISOString().slice(0, 10),
                remarks: "",
              })
              setSendShown(true)
            }}
          >
            <Plus />
            Hand work over
          </Button>
          )
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Waiting to be counted in"
          value={String(figures?.awaiting_count ?? 0)}
          icon={ClipboardCheck}
          tone={(figures?.awaiting_count ?? 0) > 0 ? "warning" : "success"}
        />
        <MetricCard label="In flight" value={qty(figures?.qty_in_flight ?? 0)} />
        <MetricCard
          label="Counts that disagree"
          value={String(figures?.disputed ?? 0)}
          icon={AlertTriangle}
          tone={(figures?.disputed ?? 0) > 0 ? "danger" : "success"}
        />
        <MetricCard
          label="Pieces unaccounted for"
          value={qty(figures?.qty_disputed ?? 0)}
          tone={(figures?.qty_disputed ?? 0) > 0 ? "danger" : "default"}
        />
      </div>

      <SearchFilterBar
        filters={["Open", "Awaiting count", "Disputed", "Everything"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by hand-over, order or floor"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {transfers.error ? (
        <EmptyState
          title="The hand-overs could not be read"
          description={messageOf(transfers.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={filter === "Open" ? "Nothing is in flight" : "No hand-over matches that"}
          description="Recording both sides is what lets work in progress be located rather than inferred."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      <RecordFormModal
        open={sendShown}
        title="Hand work over"
        description="The sending floor's count. Nothing is confirmed until the receiving floor counts it in — which is what makes the work locatable in between."
        fields={sendFields}
        register={sendForm.register}
        busy={sending.isLoading}
        submitLabel="Hand it over"
        onClose={() => setSendShown(false)}
        onReset={() => sendForm.reset()}
        onSubmit={sendForm.handleSubmit(async (values) => {
          const result = await send({
            po_id: Number(values.po_id),
            to_stage_id: Number(values.to_stage_id),
            transferred_qty: Number(values.transferred_qty),
            ...(values.from_stage_id ? { from_stage_id: Number(values.from_stage_id) } : {}),
            ...(values.transfer_date ? { transfer_date: values.transfer_date } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The hand-over was not recorded."))
            return
          }

          toast.success("Handed over. The receiving floor counts it in.")
          setSendShown(false)
        })}
      />

      <RecordFormModal
        open={receiveFor !== null}
        title={`Count in ${receiveFor?.transfer_no ?? "the hand-over"}`}
        description={
          receiveFor
            ? `${receiveFor.from_stage} counted ${qty(receiveFor.transferred_qty)} out. Put in what you actually counted — it is your number that gets recorded.`
            : ""
        }
        fields={[
          { name: "received_qty", label: "Counted in", type: "number", required: true },
          {
            name: "remarks",
            label: "Note",
            type: "textarea",
            hint: "Required whenever the two counts differ.",
          },
        ]}
        register={receiveForm.register}
        busy={receiving.isLoading}
        submitLabel="Record my count"
        maxWidthClassName="max-w-xl"
        onClose={() => setReceiveFor(null)}
        onReset={() => receiveForm.reset()}
        onSubmit={receiveForm.handleSubmit(async (values) => {
          if (!receiveFor) return

          const result = await receive({
            id: receiveFor.id,
            received_qty: Number(values.received_qty),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The count was not recorded."))
            return
          }

          const short = Number(values.received_qty) !== receiveFor.transferred_qty

          toast.success(
            short
              ? "Recorded. The counts disagree, so it is now a dispute."
              : "Recorded. The hand-over is closed."
          )
          setReceiveFor(null)
        })}
      />

      <RecordFormModal
        open={settleFor !== null}
        title={`Explain the difference on ${settleFor?.transfer_no ?? ""}`}
        description={
          settleFor
            ? `${qty(settleFor.transferred_qty)} sent, ${qty(settleFor.received_qty)} counted in. Both counts stay exactly as they were taken — what closes this is the explanation.`
            : ""
        }
        fields={[
          { name: "explanation", label: "What happened", type: "textarea", required: true },
        ]}
        register={settleForm.register}
        busy={settling.isLoading}
        submitLabel="Close it"
        maxWidthClassName="max-w-xl"
        onClose={() => setSettleFor(null)}
        onReset={() => settleForm.reset()}
        onSubmit={settleForm.handleSubmit(async (values) => {
          if (!settleFor) return

          const result = await settle({
            id: settleFor.id,
            explanation: values.explanation,
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "It was not closed."))
            return
          }

          toast.success("Closed. The counts are still on the record.")
          setSettleFor(null)
        })}
      />
    </div>
  )
}
