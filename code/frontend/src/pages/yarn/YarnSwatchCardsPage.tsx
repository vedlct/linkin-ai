import { Palette, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useDecideSwatchCardMutation,
  useGetMerchandiseOrdersQuery,
  useGetReferenceDataQuery,
  useGetSwatchCardsQuery,
  useGetYarnBatchesQuery,
  useSubmitSwatchCardMutation,
  type SwatchCard,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shadeTone, shortDate } from "./yarn-format"

/**
 * Shade approval — the thing that opens or shuts the knitting floor.
 *
 * A swatch is knitted from the delivered lot and sent to the buyer. Until it
 * comes back approved the yarn is in the store and must not go up: that is the
 * entire purpose of the card, and the issue screen enforces it.
 *
 * A rejection carries its reason, because "rejected" with nothing behind it
 * tells the supplier nothing and the next lot arrives the same. "Resubmit" is a
 * status of its own — it says the buyer asked again, which is not the same as
 * nobody having looked yet.
 */

type SwatchForm = {
  po_id: string
  batch_id: string
  colour_id: string
  submitted_at: string
  remarks: string
}

const emptySwatch: SwatchForm = {
  po_id: "",
  batch_id: "",
  colour_id: "",
  submitted_at: new Date().toISOString().slice(0, 10),
  remarks: "",
}

export function YarnSwatchCardsPage() {
  const swatches = useGetSwatchCardsQuery(undefined)
  const batches = useGetYarnBatchesQuery(undefined)
  const orders = useGetMerchandiseOrdersQuery(undefined)
  const reference = useGetReferenceDataQuery("colours")

  const [submit, submitting] = useSubmitSwatchCardMutation()
  const [decide, deciding] = useDecideSwatchCardMutation()

  const [submitShown, setSubmitShown] = useState(false)
  const [decideFor, setDecideFor] = useState<SwatchCard | null>(null)

  const swatchForm = useForm<SwatchForm>({ defaultValues: emptySwatch })
  const decisionForm = useForm<{ approval_status: string; reason: string }>()

  const rows = useMemo(() => swatches.data ?? [], [swatches.data])
  const colours = useMemo(() => reference.data?.colours ?? [], [reference.data])

  const totals = useMemo(
    () => ({
      pending: rows.filter(
        (row) => row.approval_status === "Pending" || row.approval_status === "Resubmit"
      ).length,
      approved: rows.filter((row) => row.approval_status === "Approved").length,
      rejected: rows.filter((row) => row.approval_status === "Rejected").length,
    }),
    [rows]
  )

  const swatchFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "batch_id",
        label: "Lot",
        type: "select",
        hint: "The lot the swatch was knitted from. Its order is taken from the lot.",
        options: [
          { label: dash, value: "" },
          ...(batches.data ?? [])
            .filter((batch) => batch.accepted_qty > 0)
            .map((batch) => ({
              label: `${batch.batch_number} · ${batch.item_name ?? ""}`.trim(),
              value: String(batch.id),
            })),
        ],
      },
      {
        name: "po_id",
        label: "Order",
        type: "select",
        hint: "Needed only when no lot is named — shade is approved for a buyer's garment.",
        options: [
          { label: dash, value: "" },
          ...(orders.data ?? []).map((order) => ({
            label: [order.poNumber, order.style].filter(Boolean).join(" · "),
            value: order.id,
          })),
        ],
      },
      {
        name: "colour_id",
        label: "Colour",
        type: "select",
        options: [
          { label: dash, value: "" },
          ...colours.map((colour) => ({
            label: colour.name ?? String(colour.id),
            value: String(colour.id),
          })),
        ],
      },
      { name: "submitted_at", label: "Sent on", type: "date" },
      { name: "remarks", label: "Note", type: "textarea" },
    ],
    [batches.data, colours, orders.data]
  )

  const columns: DataTableColumn<SwatchCard>[] = [
    {
      key: "swatch_no",
      header: "Card",
      value: (row) => row.swatch_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.swatch_no}</p>
          <p className="text-xs text-muted-foreground">{row.po_number ?? dash}</p>
        </div>
      ),
    },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
    {
      key: "batch_number",
      header: "Lot",
      render: (row) => (
        <div>
          <p>{row.batch_number ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.order_no ?? dash}</p>
        </div>
      ),
    },
    { key: "colour", header: "Colour", render: (row) => row.colour ?? dash },
    {
      key: "submitted_at",
      header: "Sent",
      value: (row) => row.submitted_at ?? "",
      render: (row) => shortDate(row.submitted_at),
    },
    {
      key: "approved_at",
      header: "Answered",
      value: (row) => row.approved_at ?? "",
      render: (row) => (
        <div>
          <p>{shortDate(row.approved_at)}</p>
          <p className="text-xs text-muted-foreground">{row.approved_by ?? ""}</p>
        </div>
      ),
    },
    {
      key: "approval_status",
      header: "Shade",
      render: (row) => (
        <div className="space-y-1">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              shadeTone[row.approval_status]
            )}
          >
            {row.approval_status}
          </span>
          {row.rejection_reason ? (
            <p className="max-w-[16rem] text-[11px] text-rose-600">{row.rejection_reason}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) =>
        row.approval_status === "Approved" ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              decisionForm.reset({ approval_status: "Approved", reason: "" })
              setDecideFor(row)
            }}
          >
            Record the answer
          </Button>
        ),
    },
  ]

  if (swatches.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Swatch cards" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Swatch cards"
        description="Shade approval. Until a card comes back approved, its yarn stays in the store."
        actions={
          <Button
            type="button"
            onClick={() => {
              swatchForm.reset(emptySwatch)
              setSubmitShown(true)
            }}
          >
            <Plus />
            Send a swatch
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <MetricCard
          label="With the buyer"
          value={String(totals.pending)}
          icon={Palette}
          tone={totals.pending > 0 ? "warning" : "success"}
        />
        <MetricCard label="Approved" value={String(totals.approved)} tone="success" />
        <MetricCard
          label="Rejected"
          value={String(totals.rejected)}
          tone={totals.rejected > 0 ? "danger" : "default"}
        />
      </div>

      {swatches.error ? (
        <EmptyState
          title="The cards could not be read"
          description={messageOf(swatches.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No swatch has been sent"
          description="A card records the shade question and the buyer's answer to it — and the answer is what lets bulk knitting start."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by card, order, lot or colour"
        />
      )}

      <RecordFormModal
        open={submitShown}
        title="Send a swatch for approval"
        description="Knitted from a delivered lot and sent to the buyer. Until it comes back approved, that lot does not go up to the machines."
        fields={swatchFields}
        register={swatchForm.register}
        busy={submitting.isLoading}
        submitLabel="Send it"
        onClose={() => setSubmitShown(false)}
        onReset={() => swatchForm.reset(emptySwatch)}
        onSubmit={swatchForm.handleSubmit(async (values) => {
          const result = await submit({
            ...(values.batch_id ? { batch_id: Number(values.batch_id) } : {}),
            ...(values.po_id ? { po_id: Number(values.po_id) } : {}),
            ...(values.colour_id ? { colour_id: Number(values.colour_id) } : {}),
            ...(values.submitted_at ? { submitted_at: values.submitted_at } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The swatch was not sent."))
            return
          }

          toast.success("Sent.")
          setSubmitShown(false)
        })}
      />

      <RecordFormModal
        open={decideFor !== null}
        title={`The buyer's answer on ${decideFor?.swatch_no ?? "the swatch"}`}
        description="Approving opens the floor for this lot. Rejecting needs its reason — without one the supplier has nothing to correct."
        fields={[
          {
            name: "approval_status",
            label: "Answer",
            type: "select",
            required: true,
            options: [
              { label: "Approved", value: "Approved" },
              { label: "Rejected", value: "Rejected" },
              { label: "Resubmit — the buyer asked again", value: "Resubmit" },
            ],
          },
          {
            name: "reason",
            label: "Reason",
            type: "textarea",
            hint: "Required on a rejection.",
          },
        ]}
        register={decisionForm.register}
        busy={deciding.isLoading}
        submitLabel="Record it"
        maxWidthClassName="max-w-xl"
        onClose={() => setDecideFor(null)}
        onReset={() => decisionForm.reset()}
        onSubmit={decisionForm.handleSubmit(async (values) => {
          if (!decideFor) return

          const result = await decide({
            id: decideFor.id,
            approval_status: values.approval_status as "Approved" | "Rejected" | "Resubmit",
            ...(values.reason ? { reason: values.reason } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "It was not recorded."))
            return
          }

          toast.success(
            values.approval_status === "Approved"
              ? "Approved. The lot can go up."
              : "Recorded."
          )
          setDecideFor(null)
        })}
      />
    </div>
  )
}
