import {
  ArrowUpFromLine,
  CheckCircle2,
  ClipboardList,
  Eye,
  Pencil,
  Plus,
  RotateCcw,
  Table2,
  Undo2,
  X,
} from "lucide-react"
import { Dialog } from "radix-ui"
import { useMemo, useRef, useState } from "react"
import { useForm } from "react-hook-form"
import { Link } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { OrdersWaitingForMe } from "@/components/shared/orders-waiting-for-me"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { NEW_STYLE_PREFIX, StyleSelect2 } from "@/components/shared/style-select2"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import {
  useApproveDesignRequestMutation,
  useCreateStyleDesignRequestsMutation,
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
  type ReferenceOption,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"
import { makeDesignerDraft, type DesignerDraft } from "./designer-yarn-draft"
import { DesignerYarnSheet } from "./DesignerYarnSheet"
import { MerchandisingYarnBreakdown } from "./MerchandisingYarnBreakdown"
import "./yarn-sheets.css"
import { ConsumptionExportButtons, ConsumptionPdfButton } from "./ConsumptionExportButtons"
import { consumptionExport, requestExport } from "./consumption-export"
import { useGetSharedYarnInventoryQuery } from "./consumption-handover-api"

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
 */

const fieldClass =
  "w-full rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none transition focus:border-ring"

const stateTone: Record<DesignRequestState, string> = {
  "With Design": "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "Awaiting approval": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Approved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Sent back": "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
}

type SheetView = "designer" | "breakdown"

/**
 * queue: "design" — Design's requests and their outcomes; "merchandising" — what waits for an
 * approval; "merchandise" — the merchandiser's own view, every sheet they asked
 * for, including the ones still with Design; "all" — the Design dashboard.
 */
export function DesignRequestsPage({ queue = "all" }: { queue?: "design" | "merchandising" | "merchandise" | "all" }) {
  const { user } = useAuth()
  const isDesign = user?.role === "design_user" || user?.role === "super_admin"
  const isMerchandising =
    user?.role === "merchandising_user" || user?.role === "super_admin"

  const [filter, setFilter] = useState("Everything")
  const [search, setSearch] = useState("")
  const [openId, setOpenId] = useState<number | null>(null)
  const sheetTrigger = useRef<HTMLElement | null>(null)
  const [selectedSheets, setSelectedSheets] = useState<number[]>([])

  const requests = useGetDesignRequestsQuery(queue === "merchandising" ? { queue } : undefined)
  const summary = useGetDesignQueueSummaryQuery(undefined)
  const detail = useGetDesignRequestQuery(openId as number, { skip: openId === null })
  const reference = useGetReferenceDataQuery(isMerchandising ? "materials,units,colours,sizes,styles,buyers" : "materials,units,colours,sizes,styles")
  const sharedReports = useGetSharedYarnInventoryQuery(undefined, {
    skip: queue !== "merchandise" || !isMerchandising,
    pollingInterval: 15000,
    refetchOnFocus: true,
    refetchOnMountOrArgChange: true,
  })
  const returnedRequests = useMemo(
    () => new Set(sharedReports.data?.map((report) => report.request_id)),
    [sharedReports.data]
  )

  const [raise, raising] = useCreateStyleDesignRequestsMutation()
  const [saveLines, savingLines] = useReplaceDesignLinesMutation()
  const [submit, submitting] = useSubmitDesignRequestMutation()
  const [approve] = useApproveDesignRequestMutation()
  const [reject, rejecting] = useRejectDesignRequestMutation()
  const [revise, revising] = useReviseDesignRequestMutation()

  const [raiseShown, setRaiseShown] = useState(false)
  const [selectedStyles, setSelectedStyles] = useState<string[]>([])
  const [rejectFor, setRejectFor] = useState<DesignRequest | null>(null)
  const [reviseFor, setReviseFor] = useState<DesignRequest | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<Record<number, DesignerDraft>>({})
  const [view, setView] = useState<SheetView>("designer")

  const raiseForm = useForm({ defaultValues: { buyer_id: "", remarks: "" } })
  const reasonForm = useForm<{ reason: string }>()

  const all = useMemo(() => requests.data ?? [], [requests.data])
  const materials = useMemo(() => reference.data?.materials ?? [], [reference.data])
  const units = useMemo(() => reference.data?.units ?? [], [reference.data])
  const colours = useMemo(() => reference.data?.colours ?? [], [reference.data])
  const sizes = useMemo(() => reference.data?.sizes ?? [], [reference.data])
  const styles = useMemo(() => reference.data?.styles ?? [], [reference.data])
  const hasNewStyles = selectedStyles.some((style) => style.startsWith(NEW_STYLE_PREFIX))

  const resetRaiseForm = () => {
    setSelectedStyles([])
    raiseForm.reset()
  }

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
  const activeRequest = detail.currentData
  const canUseBreakdown = (row: DesignRequest) =>
    isMerchandising && (row.status === "Submitted" || row.status === "Approved")
  const canEdit = (row: DesignRequest) =>
    isDesign && (row.status === "Draft" || row.status === "Rejected")

  const startEditing = (row: DesignRequest) => {
    if (openId === null && document.activeElement instanceof HTMLElement) {
      sheetTrigger.current = document.activeElement
    }
    setOpenId(row.id)
    setEditing(row.id)
    setView("designer")
    setDrafts((previous) => previous[row.id] ? previous : { ...previous, [row.id]: makeDesignerDraft(row) })
  }

  const close = () => {
    setOpenId(null)
    setEditing(null)
  }
  const open = (row: DesignRequest, target: SheetView) => {
    if (openId === null && document.activeElement instanceof HTMLElement) {
      sheetTrigger.current = document.activeElement
    }
    if (openId !== row.id) setEditing(null)
    setView(target)
    setOpenId(row.id)
  }
  const forgetDraft = (id: number) => {
    setDrafts((previous) => {
      const next = { ...previous }
      delete next[id]
      return next
    })
    setEditing((current) => current === id ? null : current)
  }
  const handOver = async (id: number) => {
    try {
      await submit(id).unwrap()
      if (queue === "design") {
        setFilter((current) => current === "Everything" ? current : "Awaiting approval")
      }
      toast.success("Handed over for approval.")
    } catch (error) {
      toast.error(messageOf(error, "It was not handed over."))
    }
  }
  const saveDesignerSheet = async (id: number, send: boolean) => {
    const draft = drafts[id]
    if (!draft) return

    const editableRows = draft.lines.filter((line) =>
      line.material_id || line.uom_id || line.consumption_per_unit || line.yarn_count.trim() ||
      line.yarn_colour_name.trim() || line.yarn_colour_code.trim() || line.yarn_composition.trim() ||
      Number(line.wastage_pct) !== 0
    )
    if (!editableRows.length) {
      toast.error("Enter at least one yarn line.")
      return
    }
    if (editableRows.some((line) => !(Number(line.consumption_per_unit) > 0))) {
      toast.error("Enter a positive weight in Combo 01 for each yarn line.")
      return
    }
    if (editableRows.some((line) => !line.combo_name && (!line.material_id || !line.uom_id))) {
      toast.error("Choose a material and unit for existing colour or size lines.")
      return
    }
    const comboRows = editableRows.filter((line) => line.combo_name)
    if (comboRows.length && comboRows.length !== editableRows.length) {
      toast.error("Use combos for every line or keep the existing colour and size scopes.")
      return
    }
    if (editableRows.some((line) => Number(line.wastage_pct) < 0 || Number(line.wastage_pct) > 99.99)) {
      toast.error("Enter wastage between 0 and 99.99 percent.")
      return
    }

    try {
      await saveLines({
        id,
        sheet_details: {
          gauge_ply: draft.details.gauge_ply?.trim() || null,
          yarn_type: draft.details.yarn_type?.trim() || null,
          size_ratio: draft.details.size_ratio?.trim() || null,
          sheet_date: draft.details.sheet_date || null,
        },
        lines: editableRows.map((line) => ({
          source_item_id: line.sourceItemId,
          ...(line.material_id ? { material_id: Number(line.material_id) } : {}),
          ...(line.uom_id ? { uom_id: Number(line.uom_id) } : {}),
          consumption_per_unit: Number(line.consumption_per_unit),
          wastage_pct: Number(line.wastage_pct),
          ...(line.colour_id ? { colour_id: Number(line.colour_id) } : {}),
          ...(line.size_id ? { size_id: Number(line.size_id) } : {}),
          ...(line.yarn_count.trim() ? { yarn_count: line.yarn_count.trim() } : {}),
          ...(line.remarks ? { remarks: line.remarks } : {}),
          combo_name: line.combo_name.trim() || null,
          yarn_colour_name: line.yarn_colour_name.trim() || null,
          yarn_colour_code: line.yarn_colour_code.trim() || null,
          yarn_composition: line.yarn_composition.trim() || null,
        })),
      }).unwrap()
    } catch (error) {
      toast.error(messageOf(error, "The sheet was not saved."))
      return
    }

    forgetDraft(id)
    if (send) await handOver(id)
    else toast.success("Consumption sheet saved.")
  }

  const columns: DataTableColumn<DesignRequest>[] = [
    {
      key: "po_number",
      header: "Order",
      value: (row) => row.po_number ?? "",
      render: (row) => (
        <button
          type="button"
          onClick={() => {
            if (openId === row.id) close()
            else open(row, canUseBreakdown(row) && (queue === "merchandise" || queue === "merchandising") ? "breakdown" : "designer")
          }}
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
      header: queue === "merchandise" ? "Status" : "Whose turn",
      value: (row) => returnedRequests.has(row.id) ? "Returned by Yarn" : row.state,
      render: (row) => (
        <div className="space-y-1">
          {returnedRequests.has(row.id) ? (
            <Link
              to="/merchandise/inventory/yarn"
              className="inline-flex rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:underline dark:bg-emerald-500/15 dark:text-emerald-300"
            >
              Returned by Yarn
            </Link>
          ) : (
            <span
              className={cn(
                "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
                stateTone[row.state]
              )}
            >
              {row.state}
            </span>
          )}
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
          {queue !== "design" && queue !== "merchandise" && (
            <ConsumptionPdfButton label="Request PDF" build={() => [requestExport(row)]} />
          )}
          {queue === "design" && !canEdit(row) ? (
            <Button type="button" variant="outline" size="sm" onClick={() => open(row, "designer")}>
              <Eye />
              View sheet
            </Button>
          ) : null}
          {canEdit(row) ? (
            <Button type="button" variant="outline" size="sm" onClick={() => startEditing(row)}>
              <Pencil />
              Fill in
            </Button>
          ) : null}
          {isDesign && row.status === "Draft" && row.lines.length > 0 && !drafts[row.id] ? (
            <Button
              type="button"
              size="sm"
              disabled={submitting.isLoading}
              onClick={() => void handOver(row.id)}
            >
              <ArrowUpFromLine />
              Hand over
            </Button>
          ) : null}
          {canUseBreakdown(row) && (
            <Button type="button" variant="outline" size="sm" onClick={() => open(row, "breakdown")}>
              <Table2 /> Yarn breakdown
            </Button>
          )}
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
                resetRaiseForm()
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
        <>
          {isMerchandising && <div className="mb-3 flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" onClick={() => setSelectedSheets(rows.map((row) => row.id))}>Select visible sheets</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedSheets([])}>Clear selection</Button>
            <ConsumptionExportButtons ids={selectedSheets} />
          </div>}
          <DataTable columns={isMerchandising ? [{
            key: "selected", header: "Select", sortable: false, filterable: false,
            render: (row: DesignRequest) => <input type="checkbox" aria-label={`Select ${row.style_no ?? row.id}`} checked={selectedSheets.includes(row.id)} onChange={(e) => setSelectedSheets((ids) => e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))} />,
          }, ...columns] : columns} data={rows} searchable={false} />
        </>
      )}

      <Dialog.Root
        open={openId !== null}
        onOpenChange={(next) => {
          if (!next && !savingLines.isLoading && !submitting.isLoading) close()
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55" />
          <Dialog.Content
            className="fixed top-1/2 left-1/2 z-50 flex max-h-[94dvh] w-[calc(100%_-_1rem)] max-w-[90rem] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border bg-card shadow-2xl outline-none sm:w-[calc(100%_-_3rem)]"
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              sheetTrigger.current?.focus()
            }}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
              <div className="min-w-0">
                <Dialog.Title className="truncate text-base font-semibold">
                  {view === "breakdown" ? "Yarn breakdown" : "Yarn consumption"}
                </Dialog.Title>
                <Dialog.Description className="truncate text-xs text-muted-foreground">
                  {activeRequest?.style_name || activeRequest?.style_no || "Consumption sheet"}
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Close sheet" disabled={savingLines.isLoading || submitting.isLoading}>
                  <X />
                </Button>
              </Dialog.Close>
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain">
              {activeRequest ? (
                <SheetPanel
                  key={activeRequest.id}
                  request={activeRequest}
                  view={view}
                  onViewChange={setView}
                  canBreakDown={canUseBreakdown(activeRequest)}
                  canEdit={canEdit(activeRequest)}
                  canHandOver={isDesign && activeRequest.status === "Draft"}
                  draft={editing === activeRequest.id ? drafts[activeRequest.id] ?? null : null}
                  onDraftChange={(draft) => setDrafts((previous) => ({ ...previous, [activeRequest.id]: draft }))}
                  onEdit={() => startEditing(activeRequest)}
                  onCancelEditing={() => forgetDraft(activeRequest.id)}
                  onSave={(send) => void saveDesignerSheet(activeRequest.id, send)}
                  onHandOver={() => {
                    if (drafts[activeRequest.id]) startEditing(activeRequest)
                    else void handOver(activeRequest.id)
                  }}
                  materials={materials}
                  units={units}
                  colours={colours}
                  sizes={sizes}
                  busy={savingLines.isLoading || submitting.isLoading}
                />
              ) : detail.isError ? (
                <EmptyState title="This sheet could not be opened" description={messageOf(detail.error, "The server did not answer.")} />
              ) : <LoadingState />}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <RecordFormModal
        open={raiseShown}
        title="Ask Design for consumption"
        description="Select the styles you need. Design receives a separate request for each style."
        fields={[]}
        register={raiseForm.register}
        busy={raising.isLoading}
        submitLabel="Ask for it"
        maxWidthClassName="max-w-xl"
        onClose={() => {
          if (raising.isLoading) return
          resetRaiseForm()
          setRaiseShown(false)
        }}
        onReset={resetRaiseForm}
        onSubmit={raiseForm.handleSubmit(async (values) => {
          if (raising.isLoading) return
          if (!selectedStyles.length) {
            toast.error("Select or add at least one style.")
            return
          }
          if (hasNewStyles && !values.buyer_id) {
            toast.error("Choose a buyer for the new styles.")
            return
          }

          const existing = selectedStyles.filter((style) => !style.startsWith(NEW_STYLE_PREFIX)).map(Number)
          const added = selectedStyles.filter((style) => style.startsWith(NEW_STYLE_PREFIX)).map((style) => style.slice(NEW_STYLE_PREFIX.length))
          try {
            const result = await raise({
              ...(existing.length ? { style_ids: existing } : {}),
              ...(added.length ? { new_style_numbers: added, buyer_id: Number(values.buyer_id) } : {}),
              remarks: values.remarks.trim(),
            }).unwrap()
            if (!result) throw new Error("No result was returned for the style requests.")
            if (result.created.length) toast.success(`${result.created.length} ${result.created.length === 1 ? "request" : "requests"} sent to Design.`)
            if (result.already_requested.length) {
              toast.info("These styles already have sheets or requests.", { description: result.already_requested.join(", ") })
            }
            resetRaiseForm()
            setRaiseShown(false)
          } catch (error) {
            toast.error(messageOf(error, "The requests were not raised."))
          }
        })}
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="consumption-styles" className="text-sm font-medium">Style</label>
            <StyleSelect2 styles={styles} selected={selectedStyles} onChange={setSelectedStyles} disabled={raising.isLoading || reference.isLoading} />
          </div>
          {hasNewStyles ? (
            <div className="space-y-2">
              <label htmlFor="consumption-new-style-buyer" className="text-sm font-medium">Buyer for new styles</label>
              <select id="consumption-new-style-buyer" className={fieldClass} disabled={raising.isLoading} {...raiseForm.register("buyer_id")}>
                <option value="">Choose a buyer</option>
                {(reference.data?.buyers ?? []).map((buyer) => <option key={buyer.id} value={buyer.id}>{buyer.name ?? buyer.code ?? buyer.id}</option>)}
              </select>
            </div>
          ) : null}
          <div className="space-y-2">
            <label htmlFor="consumption-request-remarks" className="text-sm font-medium">Anything Design should know</label>
            <textarea id="consumption-request-remarks" className={fieldClass} rows={3} maxLength={500} disabled={raising.isLoading} {...raiseForm.register("remarks")} />
          </div>
        </div>
      </RecordFormModal>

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

function SheetPanel({
  request,
  view,
  onViewChange,
  canBreakDown,
  canEdit,
  canHandOver,
  draft,
  onDraftChange,
  onEdit,
  onCancelEditing,
  onSave,
  onHandOver,
  materials,
  units,
  colours,
  sizes,
  busy,
}: {
  request: DesignRequest
  view: SheetView
  onViewChange: (view: SheetView) => void
  canBreakDown: boolean
  canEdit: boolean
  canHandOver: boolean
  draft: DesignerDraft | null
  onDraftChange: (draft: DesignerDraft) => void
  onEdit: () => void
  onCancelEditing: () => void
  onSave: (send: boolean) => void
  onHandOver: () => void
  materials: ReferenceOption[]
  units: ReferenceOption[]
  colours: ReferenceOption[]
  sizes: ReferenceOption[]
  busy: boolean
}) {
  const [openedBreakdown, setOpenedBreakdown] = useState(view === "breakdown")
  const showingBreakdown = canBreakDown && view === "breakdown"

  return (
    <section className="space-y-4 p-4 sm:p-6">
      <p className="text-xs text-muted-foreground">
        Revision {request.revision_no} · {request.state}
        {request.approved_by ? ` · Approved by ${request.approved_by}` : ""}
      </p>

      {request.remarks && <p className="rounded-lg bg-secondary/60 px-3 py-2 text-sm">{request.remarks}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {canBreakDown && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Sheet view">
            <Button type="button" size="sm" variant={showingBreakdown ? "outline" : "secondary"} aria-pressed={!showingBreakdown} onClick={() => {
              if (showingBreakdown) setOpenedBreakdown(true)
              onViewChange("designer")
            }}>Consumption sheet</Button>
            <Button type="button" size="sm" variant={showingBreakdown ? "secondary" : "outline"} aria-pressed={showingBreakdown} onClick={() => {
              setOpenedBreakdown(true)
              onViewChange("breakdown")
            }}>Yarn breakdown</Button>
          </div>
        )}
        {!showingBreakdown && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {draft ? (
              <>
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancelEditing}>Cancel</Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onSave(false)}>Save draft</Button>
                <Button type="button" size="sm" disabled={busy} onClick={() => onSave(true)}><ArrowUpFromLine /> Save and hand over</Button>
              </>
            ) : (
              <>
                {canEdit && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onEdit}><Pencil /> Edit sheet</Button>}
                {canHandOver && request.lines.length > 0 && <Button type="button" size="sm" disabled={busy} onClick={onHandOver}><ArrowUpFromLine /> Hand over</Button>}
              </>
            )}
          </div>
        )}
      </div>

      {!showingBreakdown && (
        <>
          {request.lines.length > 0 && (
            <ConsumptionPdfButton label="Design Sheet PDF" build={() => [consumptionExport(request)]} />
          )}
          <DesignerYarnSheet request={request} draft={draft} onChange={onDraftChange} materials={materials} units={units} colours={colours} sizes={sizes} busy={busy} />
        </>
      )}
      {canBreakDown && (openedBreakdown || showingBreakdown) && (
        <div hidden={!showingBreakdown}>
          <MerchandisingYarnBreakdown request={request} />
        </div>
      )}

      {request.history && request.history.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Earlier revisions</h3>
          {request.history.map((old) => (
            <p key={old.id} className="text-xs text-muted-foreground">
              Revision {old.revision_no} · {old.status}
              {old.approved_at ? ` · Approved ${shortDate(old.approved_at)}` : ""}
              {old.remarks ? ` · ${old.remarks}` : ""}
            </p>
          ))}
        </div>
      )}
    </section>
  )
}
