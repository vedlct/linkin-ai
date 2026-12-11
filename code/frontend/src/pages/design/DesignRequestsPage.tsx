import {
  ArrowUpFromLine,
  CheckCircle2,
  ClipboardList,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { OrdersWaitingForMe } from "@/components/shared/orders-waiting-for-me"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import {
  useApproveDesignRequestMutation,
  useCreateDesignRequestMutation,
  useGetDesignQueueSummaryQuery,
  useGetDesignRequestQuery,
  useGetDesignRequestsQuery,
  useGetReferenceDataQuery,
  useRejectDesignRequestMutation,
  useReplaceDesignLinesMutation,
  useReviseDesignRequestMutation,
  useSubmitDesignRequestMutation,
  type DesignRequest,
  type DesignRequestState,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * What one garment takes.
 *
 * Merchandising asks, Design fills the sheet in and hands it over, and
 * merchandising approves it or sends it back. One screen for both sides,
 * because they are looking at the same document from opposite ends — and the
 * filter says whose turn it is rather than hiding the other half.
 *
 * An approved sheet is not edited here. Sourcing buys against these figures, so
 * correcting one means a revision, and the approved revision stays exactly as it
 * was: "we ordered 4,200 kilos because the sheet said 1.4" is an answer only
 * while the sheet that said 1.4 still exists.
 *
 * The gross figure and the order total are the server's, generated from the net
 * consumption and the wastage allowance. Nothing on this screen recomputes them.
 */

const fieldClass =
  "w-full rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none transition focus:border-ring"

const stateTone: Record<DesignRequestState, string> = {
  "With Design": "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "Awaiting approval": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Approved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Sent back": "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}

type LineDraft = {
  material_id: string
  uom_id: string
  colour_id: string
  size_id: string
  yarn_count: string
  consumption_per_unit: string
  wastage_pct: string
}

/**
 * queue: "design" — what Design owes; "merchandising" — what waits for an
 * approval; "merchandise" — the merchandiser's own view, every sheet they asked
 * for, including the ones still with Design; "all" — the Design dashboard.
 */
export function DesignRequestsPage({ queue = "all" }: { queue?: "design" | "merchandising" | "merchandise" | "all" }) {
  const { user } = useAuth()
  const isDesign = user?.role === "design_user" || user?.role === "super_admin"
  const isMerchandising =
    user?.role === "merchandising_user" || user?.role === "super_admin"

  const [filter, setFilter] = useState(queue === "design" ? "With Design" : "Everything")
  const [search, setSearch] = useState("")
  const [openId, setOpenId] = useState<number | null>(null)

  const requests = useGetDesignRequestsQuery(queue === "all" || queue === "merchandise" ? undefined : { queue })
  const summary = useGetDesignQueueSummaryQuery(undefined)
  const detail = useGetDesignRequestQuery(openId as number, { skip: openId === null })
  const reference = useGetReferenceDataQuery("materials,units,colours,sizes,styles")

  const [raise, raising] = useCreateDesignRequestMutation()
  const [saveLines, savingLines] = useReplaceDesignLinesMutation()
  const [submit] = useSubmitDesignRequestMutation()
  const [approve] = useApproveDesignRequestMutation()
  const [reject, rejecting] = useRejectDesignRequestMutation()
  const [revise, revising] = useReviseDesignRequestMutation()

  const [raiseShown, setRaiseShown] = useState(false)
  const [rejectFor, setRejectFor] = useState<DesignRequest | null>(null)
  const [reviseFor, setReviseFor] = useState<DesignRequest | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<LineDraft[]>([])

  const raiseForm = useForm<{ style_id: string; remarks: string }>()
  const reasonForm = useForm<{ reason: string }>()

  const all = useMemo(() => requests.data ?? [], [requests.data])
  const materials = useMemo(() => reference.data?.materials ?? [], [reference.data])
  const units = useMemo(() => reference.data?.units ?? [], [reference.data])
  const colours = useMemo(() => reference.data?.colours ?? [], [reference.data])
  const sizes = useMemo(() => reference.data?.sizes ?? [], [reference.data])
  const styles = useMemo(() => reference.data?.styles ?? [], [reference.data])

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return all.filter((row) => {
      if (filter !== "Everything" && row.state !== filter) return false
      if (!query) return true

      return [row.po_number, row.buyer, row.style_no, row.style_name]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [all, filter, search])

  const figures = summary.data

  const startEditing = (row: DesignRequest) => {
    setOpenId(row.id)
    setEditing(row.id)
    setDrafts(
      row.lines.length > 0
        ? row.lines.map((line) => ({
            material_id: String(line.material_id),
            uom_id: String(line.uom_id),
            colour_id: line.colour_id ? String(line.colour_id) : "",
            size_id: line.size_id ? String(line.size_id) : "",
            yarn_count: line.yarn_count ?? "",
            consumption_per_unit: String(line.consumption_per_unit),
            wastage_pct: String(line.wastage_pct),
          }))
        : [
            {
              material_id: "",
              uom_id: "",
              colour_id: "",
              size_id: "",
              yarn_count: "",
              consumption_per_unit: "",
              wastage_pct: "0",
            },
          ]
    )
  }

  const columns: DataTableColumn<DesignRequest>[] = [
    {
      key: "po_number",
      header: "Order",
      value: (row) => row.po_number ?? "",
      render: (row) => (
        <button
          type="button"
          onClick={() => setOpenId(openId === row.id ? null : row.id)}
          className={cn(
            "text-left font-medium hover:underline",
            row.id === openId && "text-primary underline"
          )}
        >
          {row.for === "style" ? "Style sheet" : row.po_number ?? `#${row.po_id}`}
          <span className="block text-xs font-normal text-muted-foreground">
            {row.for === "style" ? "All orders of this style" : row.buyer ?? dash}
          </span>
        </button>
      ),
    },
    {
      key: "style_no",
      header: "Style",
      render: (row) => (
        <div>
          <p>{row.style_no ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.style_name ?? ""}</p>
        </div>
      ),
    },
    {
      key: "order_qty",
      header: "Order",
      className: "text-right",
      value: (row) => row.order_qty,
      render: (row) =>
        row.for === "style" ? dash : <span className="tabular-nums">{qty(row.order_qty)}</span>,
    },
    {
      key: "delivery_date",
      header: "Ship by",
      value: (row) => row.delivery_date ?? "",
      render: (row) => shortDate(row.delivery_date),
    },
    {
      key: "lines",
      header: "Materials",
      className: "text-right",
      sortable: false,
      value: (row) => row.lines.length,
      render: (row) => (row.lines.length > 0 ? String(row.lines.length) : dash),
    },
    {
      key: "revision_no",
      header: "Rev",
      className: "text-right",
      value: (row) => row.revision_no,
      render: (row) =>
        row.revision_no > 1 ? (
          <span className="font-semibold text-amber-600">#{row.revision_no}</span>
        ) : (
          <span className="text-muted-foreground">#1</span>
        ),
    },
    {
      key: "state",
      header: "Whose turn",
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
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-1">
          {isDesign && (row.status === "Draft" || row.status === "Rejected") ? (
            <Button type="button" variant="outline" size="sm" onClick={() => startEditing(row)}>
              <Pencil />
              Fill in
            </Button>
          ) : null}
          {isDesign && row.status === "Draft" && row.lines.length > 0 ? (
            <Button
              type="button"
              size="sm"
              onClick={async () => {
                const result = await submit(row.id)

                if ("error" in result && result.error) {
                  toast.error(messageOf(result.error, "It was not handed over."))
                  return
                }

                toast.success("Handed over for approval.")
              }}
            >
              <ArrowUpFromLine />
              Hand over
            </Button>
          ) : null}
          {isMerchandising && row.status === "Submitted" ? (
            <>
              <Button
                type="button"
                size="sm"
                onClick={async () => {
                  const result = await approve(row.id)

                  if ("error" in result && result.error) {
                    toast.error(messageOf(result.error, "It was not approved."))
                    return
                  }

                  toast.success("Approved. Sourcing can calculate from it.")
                }}
              >
                <CheckCircle2 />
                Approve
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  reasonForm.reset({ reason: "" })
                  setRejectFor(row)
                }}
              >
                <Undo2 />
                Send back
              </Button>
            </>
          ) : null}
          {isMerchandising && row.status === "Approved" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                reasonForm.reset({ reason: "" })
                setReviseFor(row)
              }}
            >
              <RotateCcw />
              Revise
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  if (requests.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Consumption sheets" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Consumption sheets"
        description="What one garment takes — asked for by merchandising, worked out by Design, and bought against by sourcing."
        actions={
          isMerchandising ? (
            <Button
              type="button"
              onClick={() => {
                raiseForm.reset({ style_id: "", remarks: "" })
                setRaiseShown(true)
              }}
            >
              <Plus />
              Ask for a sheet
            </Button>
          ) : null
        }
      />

      {queue === "design" || queue === "all" ? <OrdersWaitingForMe /> : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="With Design"
          value={String(figures?.with_design ?? 0)}
          icon={ClipboardList}
          tone={(figures?.with_design ?? 0) > 0 ? "warning" : "success"}
        />
        <MetricCard
          label="Sent back"
          value={String(figures?.sent_back ?? 0)}
          tone={(figures?.sent_back ?? 0) > 0 ? "danger" : "default"}
        />
        <MetricCard
          label="Awaiting approval"
          value={String(figures?.awaiting_approval ?? 0)}
          tone={(figures?.awaiting_approval ?? 0) > 0 ? "warning" : "success"}
        />
        <MetricCard label="Approved" value={String(figures?.approved ?? 0)} tone="success" />
      </div>

      <SearchFilterBar
        filters={["Everything", "With Design", "Awaiting approval", "Sent back", "Approved"]}
        activeFilter={filter}
        onFilterChange={setFilter}
        searchPlaceholder="Search by PO, buyer or style"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {requests.error ? (
        <EmptyState
          title="The sheets could not be read"
          description={messageOf(requests.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing is waiting"
          description="Merchandising asks for a style's consumption; Design works out what one garment takes."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchable={false} />
      )}

      {openId !== null && detail.data ? (
        <SheetPanel
          request={detail.data}
          editing={editing === openId}
          drafts={drafts}
          onDraftsChange={setDrafts}
          materials={materials}
          units={units}
          colours={colours}
          sizes={sizes}
          busy={savingLines.isLoading}
          onClose={() => {
            setOpenId(null)
            setEditing(null)
          }}
          onCancelEditing={() => setEditing(null)}
          onSave={async () => {
            const lines = drafts
              .filter((draft) => draft.material_id && draft.consumption_per_unit)
              .map((draft) => ({
                material_id: Number(draft.material_id),
                uom_id: Number(
                  draft.uom_id ||
                    materials.find((m) => String(m.id) === draft.material_id)?.uom_id ||
                    0
                ),
                consumption_per_unit: Number(draft.consumption_per_unit),
                ...(draft.colour_id ? { colour_id: Number(draft.colour_id) } : {}),
                ...(draft.size_id ? { size_id: Number(draft.size_id) } : {}),
                ...(draft.yarn_count.trim() ? { yarn_count: draft.yarn_count.trim() } : {}),
                ...(draft.wastage_pct ? { wastage_pct: Number(draft.wastage_pct) } : {}),
              }))

            if (lines.length === 0) {
              toast.error("A sheet with no lines says a garment takes nothing.")
              return
            }

            const result = await saveLines({ id: openId, lines })

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "The sheet was not saved."))
              return
            }

            toast.success("Saved.")
            setEditing(null)
          }}
        />
      ) : null}

      <RecordFormModal
        open={raiseShown}
        title="Ask Design for consumption"
        description="Ask as soon as the style is confirmed — before the PO, with it or after it. Every order of the style uses this sheet."
        fields={[
          {
            name: "style_id",
            label: "Style",
            type: "select",
            required: true,
            options: styles.map((style) => ({
              label: [style.code, style.name].filter(Boolean).join(" · "),
              value: String(style.id),
            })),
          },
          {
            name: "remarks",
            label: "Anything Design should know",
            type: "textarea",
          },
        ]}
        register={raiseForm.register}
        busy={raising.isLoading}
        submitLabel="Ask for it"
        maxWidthClassName="max-w-xl"
        onClose={() => setRaiseShown(false)}
        onReset={() => raiseForm.reset()}
        onSubmit={raiseForm.handleSubmit(async (values) => {
          const result = await raise({
            style_id: Number(values.style_id),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The request was not raised."))
            return
          }

          toast.success("Asked. It is with Design.")
          setRaiseShown(false)
        })}
      />

      <RecordFormModal
        open={rejectFor !== null}
        title={`Send ${rejectFor?.po_number ?? "the sheet"} back`}
        description="Say what is wrong with it. “Rejected” on its own tells Design to guess, and the next version comes back wrong in a different way."
        fields={[{ name: "reason", label: "What is wrong", type: "textarea", required: true }]}
        register={reasonForm.register}
        busy={rejecting.isLoading}
        submitLabel="Send it back"
        maxWidthClassName="max-w-xl"
        onClose={() => setRejectFor(null)}
        onReset={() => reasonForm.reset()}
        onSubmit={reasonForm.handleSubmit(async (values) => {
          if (!rejectFor) return

          const result = await reject({ id: rejectFor.id, reason: values.reason })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "It was not sent back."))
            return
          }

          toast.success("Sent back to Design.")
          setRejectFor(null)
        })}
      />

      <RecordFormModal
        open={reviseFor !== null}
        title={`Revise ${reviseFor?.po_number ?? "the sheet"}`}
        description="The approved figures stay exactly as they are — sourcing may already have bought against them. A new revision starts from them."
        fields={[
          { name: "reason", label: "Why it is being replaced", type: "textarea", required: true },
        ]}
        register={reasonForm.register}
        busy={revising.isLoading}
        submitLabel="Start a revision"
        maxWidthClassName="max-w-xl"
        onClose={() => setReviseFor(null)}
        onReset={() => reasonForm.reset()}
        onSubmit={reasonForm.handleSubmit(async (values) => {
          if (!reviseFor) return

          const result = await revise({ id: reviseFor.id, reason: values.reason })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The revision was not started."))
            return
          }

          toast.success("Revision started. The approved one is still on the record.")
          setReviseFor(null)
        })}
      />
    </div>
  )
}

type Option = { id: string | number; code?: string | null; name?: string | null; uom_id?: number }

function SheetPanel({
  request,
  editing,
  drafts,
  onDraftsChange,
  materials,
  units,
  colours,
  sizes,
  busy,
  onClose,
  onCancelEditing,
  onSave,
}: {
  request: DesignRequest
  editing: boolean
  drafts: LineDraft[]
  onDraftsChange: (lines: LineDraft[]) => void
  materials: Option[]
  units: Option[]
  colours: Option[]
  sizes: Option[]
  busy: boolean
  onClose: () => void
  onCancelEditing: () => void
  onSave: () => void
}) {
  return (
    <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {request.for === "style" ? "Style sheet" : request.po_number ?? `#${request.po_id}`} · {request.style_no ?? dash} · revision{" "}
            {request.revision_no}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {request.for === "style" ? "For every order of this style" : `${qty(request.order_qty)} garments`}
            {request.requested_by ? ` · asked by ${request.requested_by}` : ""}
            {request.approved_by ? ` · approved by ${request.approved_by}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          {editing ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={onCancelEditing}>
                Cancel
              </Button>
              <Button type="button" size="sm" disabled={busy} onClick={onSave}>
                {busy ? "Saving…" : "Save the sheet"}
              </Button>
            </>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </div>

      {request.remarks ? (
        <p className="rounded-2xl bg-secondary/60 px-4 py-3 text-sm">{request.remarks}</p>
      ) : null}

      {editing ? (
        <div className="space-y-2">
          {drafts.map((draft, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[1.8fr_0.9fr_0.9fr_0.8fr_0.7fr_0.7fr_auto]"
            >
              <select
                aria-label="Material"
                className={fieldClass}
                value={draft.material_id}
                onChange={(event) => {
                  const material = materials.find((m) => String(m.id) === event.target.value)

                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index
                        ? {
                            ...row,
                            material_id: event.target.value,
                            // The material knows what it is measured in.
                            uom_id: material?.uom_id ? String(material.uom_id) : row.uom_id,
                          }
                        : row
                    )
                  )
                }}
              >
                <option value="">Choose a material</option>
                {materials.map((material) => (
                  <option key={material.id} value={material.id}>
                    {[material.code, material.name].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>

              <select
                aria-label="Colour"
                className={fieldClass}
                value={draft.colour_id}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, colour_id: event.target.value } : row
                    )
                  )
                }
              >
                <option value="">Any colour</option>
                {colours.map((colour) => (
                  <option key={colour.id} value={colour.id}>
                    {colour.name ?? colour.id}
                  </option>
                ))}
              </select>

              <select
                aria-label="Size"
                className={fieldClass}
                value={draft.size_id}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, size_id: event.target.value } : row
                    )
                  )
                }
              >
                <option value="">Any size</option>
                {sizes.map((size) => (
                  <option key={size.id} value={size.id}>
                    {size.code ?? size.name ?? size.id}
                  </option>
                ))}
              </select>

              <input
                aria-label="Yarn count"
                placeholder="Count, e.g. 2/32 Nm"
                className={fieldClass}
                value={draft.yarn_count}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, yarn_count: event.target.value } : row
                    )
                  )
                }
              />

              <input
                aria-label="Per garment"
                type="number"
                step="any"
                placeholder="Per garment"
                className={fieldClass}
                value={draft.consumption_per_unit}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index
                        ? { ...row, consumption_per_unit: event.target.value }
                        : row
                    )
                  )
                }
              />

              <input
                aria-label="Wastage %"
                type="number"
                step="any"
                placeholder="Waste %"
                className={fieldClass}
                value={draft.wastage_pct}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, wastage_pct: event.target.value } : row
                    )
                  )
                }
              />

              <select
                aria-label="Unit"
                className={fieldClass}
                value={draft.uom_id}
                onChange={(event) =>
                  onDraftsChange(
                    drafts.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, uom_id: event.target.value } : row
                    )
                  )
                }
              >
                <option value="">Unit</option>
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.code ?? unit.id}
                  </option>
                ))}
              </select>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Take this material off the sheet"
                onClick={() =>
                  onDraftsChange(drafts.filter((_, rowIndex) => rowIndex !== index))
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onDraftsChange([
                ...drafts,
                {
                  material_id: "",
                  uom_id: "",
                  colour_id: "",
                  size_id: "",
                  yarn_count: "",
                  consumption_per_unit: "",
                  wastage_pct: "0",
                },
              ])
            }
          >
            <Plus />
            Add a material
          </Button>

          <p className="text-xs text-muted-foreground">
            The gross figure and the order total are worked out from what you enter — the net
            consumption and the allowance — so a sheet cannot state a total its own figures do not
            support.
          </p>
        </div>
      ) : request.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has been worked out yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr className="border-b border-border/60">
                <th className="p-2">Material</th>
                <th className="p-2">Colour</th>
                <th className="p-2">Size</th>
                <th className="p-2">Count</th>
                <th className="p-2 text-right">Per garment</th>
                <th className="p-2 text-right">Waste</th>
                <th className="p-2 text-right">Gross</th>
                <th className="p-2 text-right">Whole order</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {request.lines.map((line) => (
                <tr key={line.id}>
                  <td className="p-2">
                    <p className="font-medium">{line.material ?? dash}</p>
                    <p className="text-xs text-muted-foreground">{line.material_code ?? ""}</p>
                  </td>
                  <td className="p-2 text-xs">{line.colour ?? "any"}</td>
                  <td className="p-2 text-xs">{line.size ?? "any"}</td>
                  <td className="p-2 text-xs">{line.yarn_count ?? dash}</td>
                  <td className="p-2 text-right tabular-nums">
                    {line.consumption_per_unit} {line.uom}
                  </td>
                  <td className="p-2 text-right tabular-nums text-muted-foreground">
                    {line.wastage_pct}%
                  </td>
                  <td className="p-2 text-right font-medium tabular-nums">
                    {line.gross_per_unit}
                  </td>
                  <td className="p-2 text-right font-semibold tabular-nums">
                    {qty(line.order_total, line.uom)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {request.history && request.history.length > 0 ? (
        <div className="space-y-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Earlier revisions
          </h3>
          {request.history.map((old) => (
            <p key={old.id} className="text-xs text-muted-foreground">
              Revision {old.revision_no} · {old.status}
              {old.approved_at ? ` · approved ${shortDate(old.approved_at)}` : ""}
              {old.remarks ? ` — ${old.remarks}` : ""}
            </p>
          ))}
          <p className="text-xs text-muted-foreground">
            Kept because sourcing may have bought against them.
          </p>
        </div>
      ) : null}
    </section>
  )
}
