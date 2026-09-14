import { AlertTriangle, Gavel, Plus, RotateCcw, ShieldCheck, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useSearchParams } from "react-router"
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
  useConcedeInspectionMutation,
  useDecideInspectionMutation,
  useGetInspectionQuery,
  useGetInspectionsQuery,
  useGetQualityReferenceQuery,
  useGetQualityTotalsQuery,
  useOpenInspectionMutation,
  useRecordInspectionDefectsMutation,
  useReinspectMutation,
  type InspectionDefectPayload,
  type InspectionDetail,
  type InspectionRow,
  type QualityReference,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"
import { inspectionStages, rateTone, severityTone, subjectLabel, verdictTone } from "./quality-format"

/**
 * The inspection register.
 *
 * One list across incoming material, the floors and pre-shipment, because that
 * is the only way the defect trend can be read across the factory rather than
 * per department.
 *
 * **There is no verdict field on this screen.** An inspector types what was
 * looked at and what was found; the Decide button asks the server, and the
 * database works the verdict out from those figures against the checkpoint's
 * limits — one critical defect failing the lot whatever the limits say. That is
 * also what makes the shipment gate mean something: a lot cannot be passed
 * because somebody needed it passed.
 *
 * A failure is not the end of it. It can be inspected again, which supersedes
 * it, or released on concession, which records who decided the goods would go
 * anyway and why.
 */

type OpenForm = {
  inspection_stage: string
  subject_type: string
  progress_id: string
  yarn_batch_id: string
  store_receipt_id: string
  shipment_id: string
  lot_qty: string
  inspected_qty: string
  passed_qty: string
  rejected_qty: string
  rework_qty: string
  remarks: string
}

const emptyOpen: OpenForm = {
  inspection_stage: "End-Line",
  subject_type: "production_output",
  progress_id: "",
  yarn_batch_id: "",
  store_receipt_id: "",
  shipment_id: "",
  lot_qty: "",
  inspected_qty: "",
  passed_qty: "",
  rejected_qty: "",
  rework_qty: "",
  remarks: "",
}

type DefectDraft = {
  defect_type_id: string
  defect_qty: string
  location: string
  responsible_stage_id: string
}

const emptyDefect: DefectDraft = {
  defect_type_id: "",
  defect_qty: "",
  location: "",
  responsible_stage_id: "",
}

export function InspectionRegisterPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("inspection") ? Number(params.get("inspection")) : null
  const onlyStanding = params.get("standing") === "1"

  const inspections = useGetInspectionsQuery(
    onlyStanding ? { standingFailures: true } : undefined
  )
  const totals = useGetQualityTotalsQuery(undefined)
  const reference = useGetQualityReferenceQuery(undefined)
  const detail = useGetInspectionQuery(selectedId as number, { skip: selectedId === null })

  const [open, opening] = useOpenInspectionMutation()
  const [decide, deciding] = useDecideInspectionMutation()
  const [concede, conceding] = useConcedeInspectionMutation()
  const [reinspect, reinspecting] = useReinspectMutation()

  const [openFormShown, setOpenFormShown] = useState(false)
  const [concedeFor, setConcedeFor] = useState<InspectionDetail | null>(null)
  const [reinspectFor, setReinspectFor] = useState<InspectionDetail | null>(null)

  const openForm = useForm<OpenForm>({ defaultValues: emptyOpen })
  const concedeForm = useForm<{ reason: string }>({ defaultValues: { reason: "" } })
  const reinspectForm = useForm<{ inspected_qty: string; passed_qty: string; rejected_qty: string }>()

  const figures = totals.data
  const rows = inspections.data ?? []

  const openFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "inspection_stage",
        label: "Where",
        type: "select",
        required: true,
        section: "What is being looked at",
        options: inspectionStages.map((stage) => ({ label: stage, value: stage })),
      },
      {
        name: "subject_type",
        label: "Of what",
        type: "select",
        required: true,
        section: "What is being looked at",
        options: Object.entries(subjectLabel).map(([value, label]) => ({ label, value })),
      },
      {
        name: "progress_id",
        label: "Shift sheet id",
        type: "number",
        section: "What is being looked at",
        hint: "For a day's output. Fill in the one that matches the subject above.",
      },
      { name: "yarn_batch_id", label: "Yarn batch id", type: "number", section: "What is being looked at" },
      { name: "store_receipt_id", label: "Accessories receipt id", type: "number", section: "What is being looked at" },
      { name: "shipment_id", label: "Shipment id", type: "number", section: "What is being looked at" },
      {
        name: "lot_qty",
        label: "Lot presented",
        type: "number",
        required: true,
        section: "The counts",
      },
      {
        name: "inspected_qty",
        label: "Actually inspected",
        type: "number",
        required: true,
        section: "The counts",
        hint: "The defect rate is worked out against this, not against the lot.",
      },
      { name: "passed_qty", label: "Passed", type: "number", section: "The counts" },
      { name: "rejected_qty", label: "Rejected", type: "number", section: "The counts" },
      { name: "rework_qty", label: "For rework", type: "number", section: "The counts" },
      { name: "remarks", label: "Note", type: "textarea", section: "The counts" },
    ],
    []
  )

  const columns: DataTableColumn<InspectionRow>[] = [
    {
      key: "inspection_no",
      header: "Inspection",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ inspection: String(row.id) })}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.inspection_no}
          {row.attempt_no > 1 ? (
            <span className="ml-1.5 text-[11px] text-muted-foreground">
              attempt {row.attempt_no}
            </span>
          ) : null}
        </button>
      ),
    },
    { key: "stage", header: "Where" },
    {
      key: "subject_type",
      header: "Of",
      render: (row) => subjectLabel[row.subject_type] ?? row.subject_type,
    },
    { key: "po_number", header: "Order", render: (row) => row.po_number ?? dash },
    {
      key: "inspected_qty",
      header: "Inspected",
      className: "text-right",
      value: (row) => row.inspected_qty,
      render: (row) => <span className="tabular-nums">{qty(row.inspected_qty)}</span>,
    },
    {
      key: "defect_rate_pct",
      header: "Defect rate",
      className: "text-right",
      value: (row) => row.defect_rate_pct,
      render: (row) => (
        <span className={cn("tabular-nums", rateTone(row.defect_rate_pct, null))}>
          {row.defect_rate_pct.toFixed(2)}%
        </span>
      ),
    },
    {
      key: "critical_count",
      header: "C / M / m",
      className: "text-right",
      sortable: false,
      render: (row) => (
        <span className="tabular-nums">
          <span className={cn(row.critical_count > 0 && "font-semibold text-rose-600")}>
            {row.critical_count}
          </span>
          {" / "}
          {row.major_count} / {row.minor_count}
        </span>
      ),
    },
    {
      key: "verdict",
      header: "Verdict",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            verdictTone[row.verdict]
          )}
        >
          {row.verdict}
        </span>
      ),
    },
    {
      key: "conceded_by",
      header: "",
      sortable: false,
      render: (row) =>
        row.conceded_by ? (
          <span className="inline-flex rounded-full bg-sky-100 px-2.5 py-1 text-[11px] font-semibold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
            conceded
          </span>
        ) : null,
    },
    {
      key: "inspected_at",
      header: "When",
      value: (row) => row.inspected_at ?? "",
      render: (row) => shortDate(row.inspected_at),
    },
  ]

  if (inspections.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Inspections" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inspections"
        actions={
          <Button
            type="button"
            onClick={() => {
              openForm.reset(emptyOpen)
              setOpenFormShown(true)
            }}
          >
            <Plus />
            Open an inspection
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Inspections" value={String(figures?.inspections ?? 0)} icon={ShieldCheck} />
        <MetricCard
          label="Defect rate"
          value={`${(figures?.defect_rate_pct ?? 0).toFixed(2)}%`}
          tone={(figures?.defect_rate_pct ?? 0) > 2.5 ? "danger" : "success"}
        />
        <MetricCard
          label="Critical defects"
          value={String(figures?.critical_defects ?? 0)}
          tone={(figures?.critical_defects ?? 0) > 0 ? "danger" : "default"}
          icon={AlertTriangle}
        />
        <MetricCard
          label="Failures blocking a shipment"
          value={String(figures?.standing_failures ?? 0)}
          tone={(figures?.standing_failures ?? 0) > 0 ? "warning" : "success"}
        />
      </div>

      {(figures?.standing_failures ?? 0) > 0 ? (
        <p className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-100 px-4 py-3 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          <span>
            {figures?.standing_failures} failed{" "}
            {figures?.standing_failures === 1 ? "inspection stands" : "inspections stand"} with no
            re-inspection and no concession. A shipment behind one of these cannot be released.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setParams(onlyStanding ? {} : { standing: "1" })}
          >
            {onlyStanding ? "Show all" : "Show them"}
          </Button>
        </p>
      ) : null}

      {inspections.error ? (
        <EmptyState
          title="The register could not be read"
          description={messageOf(inspections.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been inspected"
          description="Open an inspection against a yarn lot, an accessories receipt, a day's output or a shipment. What is found decides the verdict — nobody types it."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by inspection or order"
          emptyMessage="No inspection matches that."
        />
      )}

      {selectedId !== null && detail.data ? (
        <InspectionPanel
          inspection={detail.data}
          reference={reference.data}
          busy={deciding.isLoading}
          onClose={() => {
            params.delete("inspection")
            setParams(params)
          }}
          onDecide={async () => {
            const result = await decide(selectedId)

            if ("error" in result && result.error) {
              toast.error(messageOf(result.error, "The verdict could not be reached."))
              return
            }

            const verdict = "data" in result ? result.data?.verdict : undefined

            if (verdict === "Failed") {
              toast.error(`Failed. ${"data" in result ? (result.data?.rejection_reason ?? "") : ""}`)
            } else {
              toast.success(verdict ?? "Decided.")
            }
          }}
          onConcede={() => {
            concedeForm.reset({ reason: "" })
            setConcedeFor(detail.data ?? null)
          }}
          onReinspect={() => {
            reinspectForm.reset({
              inspected_qty: String(detail.data?.inspected_qty ?? ""),
              passed_qty: "",
              rejected_qty: "",
            })
            setReinspectFor(detail.data ?? null)
          }}
        />
      ) : null}

      <RecordFormModal
        open={openFormShown}
        title="Open an inspection"
        description="Record what was presented and what was looked at. The verdict follows from what you find, and is reached by the system rather than chosen."
        fields={openFields}
        register={openForm.register}
        busy={opening.isLoading}
        submitLabel="Open it"
        onClose={() => setOpenFormShown(false)}
        onReset={() => openForm.reset(emptyOpen)}
        onSubmit={openForm.handleSubmit(async (values) => {
          const result = await open({
            inspection_stage: values.inspection_stage as never,
            subject_type: values.subject_type as never,
            lot_qty: Number(values.lot_qty),
            inspected_qty: Number(values.inspected_qty),
            ...(values.progress_id ? { progress_id: Number(values.progress_id) } : {}),
            ...(values.yarn_batch_id ? { yarn_batch_id: Number(values.yarn_batch_id) } : {}),
            ...(values.store_receipt_id ? { store_receipt_id: Number(values.store_receipt_id) } : {}),
            ...(values.shipment_id ? { shipment_id: Number(values.shipment_id) } : {}),
            ...(values.passed_qty ? { passed_qty: Number(values.passed_qty) } : {}),
            ...(values.rejected_qty ? { rejected_qty: Number(values.rejected_qty) } : {}),
            ...(values.rework_qty ? { rework_qty: Number(values.rework_qty) } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The inspection was not opened."))
            return
          }

          toast.success("Opened. Record what was found, then decide.")
          setOpenFormShown(false)

          if ("data" in result && result.data) {
            setParams({ inspection: String(result.data.id) })
          }
        })}
      />

      <RecordFormModal
        open={concedeFor !== null}
        title="Ship it against the failure"
        description="Allowed, and recorded as a concession rather than a rule skipped. The reason is what the decision will be read by if the buyer complains."
        fields={[
          { name: "reason", label: "Why the goods are going out", type: "textarea", required: true },
        ]}
        register={concedeForm.register}
        busy={conceding.isLoading}
        submitLabel="Record the concession"
        maxWidthClassName="max-w-xl"
        onClose={() => setConcedeFor(null)}
        onReset={() => concedeForm.reset({ reason: "" })}
        onSubmit={concedeForm.handleSubmit(async (values) => {
          if (!concedeFor) return

          const result = await concede({ id: concedeFor.id, reason: values.reason })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The concession was not recorded."))
            return
          }

          toast.success("Recorded. The shipment is no longer blocked by this.")
          setConcedeFor(null)
        })}
      />

      <RecordFormModal
        open={reinspectFor !== null}
        title="Inspect it again"
        description="A new inspection that supersedes the failed one. If it passes, the failure no longer stands against the shipment."
        fields={[
          { name: "inspected_qty", label: "Inspected", type: "number", required: true },
          { name: "passed_qty", label: "Passed", type: "number" },
          { name: "rejected_qty", label: "Rejected", type: "number" },
        ]}
        register={reinspectForm.register}
        busy={reinspecting.isLoading}
        submitLabel="Open the re-inspection"
        maxWidthClassName="max-w-xl"
        onClose={() => setReinspectFor(null)}
        onReset={() => reinspectForm.reset()}
        onSubmit={reinspectForm.handleSubmit(async (values) => {
          if (!reinspectFor) return

          const result = await reinspect({
            id: reinspectFor.id,
            inspected_qty: Number(values.inspected_qty),
            ...(values.passed_qty ? { passed_qty: Number(values.passed_qty) } : {}),
            ...(values.rejected_qty ? { rejected_qty: Number(values.rejected_qty) } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The re-inspection was not opened."))
            return
          }

          toast.success("Opened. Record what was found, then decide.")
          setReinspectFor(null)

          if ("data" in result && result.data) {
            setParams({ inspection: String(result.data.id) })
          }
        })}
      />
    </div>
  )
}

/**
 * One inspection: the counts, the findings, and what the system made of them.
 */
function InspectionPanel({
  inspection,
  reference,
  busy,
  onClose,
  onDecide,
  onConcede,
  onReinspect,
}: {
  inspection: InspectionDetail
  reference: QualityReference | undefined
  busy: boolean
  onClose: () => void
  onDecide: () => void
  onConcede: () => void
  onReinspect: () => void
}) {
  const [record, recording] = useRecordInspectionDefectsMutation()
  const [drafts, setDrafts] = useState<DefectDraft[]>(() =>
    inspection.defects.length > 0
      ? inspection.defects.map((defect) => ({
          defect_type_id: String(defect.defect_type_id),
          defect_qty: String(defect.quantity),
          location: defect.location ?? "",
          responsible_stage_id: "",
        }))
      : [emptyDefect]
  )

  const decided = !["Pending", "On Hold"].includes(inspection.verdict)
  const defectTypes = reference?.defect_types ?? []

  const save = async () => {
    const defects: InspectionDefectPayload[] = drafts
      .filter((draft) => draft.defect_type_id && draft.defect_qty)
      .map((draft) => ({
        defect_type_id: Number(draft.defect_type_id),
        defect_qty: Number(draft.defect_qty),
        ...(draft.location ? { location: draft.location } : {}),
        ...(draft.responsible_stage_id
          ? { responsible_stage_id: Number(draft.responsible_stage_id) }
          : {}),
      }))

    const result = await record({ id: inspection.id, defects })

    if ("error" in result && result.error) {
      toast.error(messageOf(result.error, "The findings were not saved."))
      return
    }

    toast.success("Findings saved.")
  }

  return (
    <section className="space-y-5 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <ShieldCheck className="size-4" />
          {inspection.inspection_no}
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              verdictTone[inspection.verdict]
            )}
          >
            {inspection.verdict}
          </span>
        </h2>
        <div className="flex flex-wrap gap-2">
          {!decided ? (
            <Button type="button" size="sm" disabled={busy} onClick={onDecide}>
              <Gavel />
              Decide
            </Button>
          ) : null}
          {inspection.verdict === "Failed" ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={onReinspect}>
                <RotateCcw />
                Inspect again
              </Button>
              {!inspection.conceded_by ? (
                <Button type="button" variant="outline" size="sm" onClick={onConcede}>
                  Ship anyway
                </Button>
              ) : null}
            </>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Where" value={`${inspection.stage} · ${subjectLabel[inspection.subject_type]}`} />
        <Fact label="Checkpoint" value={inspection.checkpoint ?? "system default limits"} />
        <Fact label="Lot / inspected" value={`${qty(inspection.lot_qty)} / ${qty(inspection.inspected_qty)}`} />
        <Fact
          label="Defect rate"
          value={`${inspection.defect_rate_pct.toFixed(2)}%`}
          tone={rateTone(inspection.defect_rate_pct, inspection.aql_major_pct)}
        />
        <Fact label="Passed" value={qty(inspection.passed_qty)} />
        <Fact label="Rejected" value={qty(inspection.rejected_qty)} />
        <Fact label="For rework" value={qty(inspection.rework_qty)} />
        <Fact
          label="Limits applied"
          value={
            inspection.aql_major_pct === null
              ? "2.5% major / 4% minor (default)"
              : `${inspection.aql_major_pct}% major / ${inspection.aql_minor_pct ?? "—"}% minor`
          }
        />
      </dl>

      {inspection.rejection_reason ? (
        <p className="rounded-2xl bg-rose-100 px-4 py-3 text-sm text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
          {inspection.rejection_reason}
        </p>
      ) : null}

      {inspection.supersedes ? (
        <p className="rounded-2xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
          Supersedes {inspection.supersedes.inspection_no}, which was{" "}
          {inspection.supersedes.verdict.toLowerCase()}.
        </p>
      ) : null}

      {inspection.conceded_by ? (
        <p className="rounded-2xl bg-sky-100 px-4 py-3 text-sm text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
          Released on concession by {inspection.conceded_by} on {shortDate(inspection.conceded_at)}.
        </p>
      ) : null}

      <div className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          What was found
        </h3>

        {decided ? (
          inspection.defects.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing was recorded against this lot.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="pb-2">Fault</th>
                    <th className="pb-2">Severity</th>
                    <th className="pb-2 text-right">Quantity</th>
                    <th className="pb-2">Where on the garment</th>
                    <th className="pb-2">Attributed to</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {inspection.defects.map((defect) => (
                    <tr key={defect.id}>
                      <td className="py-2">
                        {defect.name ?? dash}
                        <span className="ml-1.5 text-[11px] text-muted-foreground">
                          {defect.code}
                        </span>
                      </td>
                      <td className="py-2">
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            severityTone[defect.severity]
                          )}
                        >
                          {defect.severity}
                        </span>
                      </td>
                      <td className="py-2 text-right tabular-nums">{qty(defect.quantity)}</td>
                      <td className="py-2">{defect.location ?? dash}</td>
                      <td className="py-2">{defect.responsible_stage ?? dash}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <>
            {drafts.map((draft, index) => (
              <div key={index} className="flex flex-wrap items-end gap-2">
                <label className="min-w-[14rem] flex-1 space-y-1">
                  <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    Fault
                  </span>
                  <select
                    value={draft.defect_type_id}
                    onChange={(event) =>
                      setDrafts((current) =>
                        current.map((row, position) =>
                          position === index
                            ? { ...row, defect_type_id: event.target.value }
                            : row
                        )
                      )
                    }
                    className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus-visible:border-ring"
                  >
                    <option value="">Choose…</option>
                    {defectTypes.map((type) => (
                      <option key={type.id} value={type.id}>
                        {type.name} · {type.severity}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="w-28 space-y-1">
                  <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    How many
                  </span>
                  <input
                    type="number"
                    step="any"
                    value={draft.defect_qty}
                    onChange={(event) =>
                      setDrafts((current) =>
                        current.map((row, position) =>
                          position === index ? { ...row, defect_qty: event.target.value } : row
                        )
                      )
                    }
                    className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-right text-sm tabular-nums outline-none focus-visible:border-ring"
                  />
                </label>

                <label className="w-40 space-y-1">
                  <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    Where
                  </span>
                  <input
                    value={draft.location}
                    placeholder="front panel"
                    onChange={(event) =>
                      setDrafts((current) =>
                        current.map((row, position) =>
                          position === index ? { ...row, location: event.target.value } : row
                        )
                      )
                    }
                    className="h-9 w-full rounded-xl border border-border/70 bg-background px-3 text-sm outline-none focus-visible:border-ring"
                  />
                </label>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove this finding"
                  onClick={() =>
                    setDrafts((current) =>
                      current.length === 1
                        ? [emptyDefect]
                        : current.filter((_, position) => position !== index)
                    )
                  }
                >
                  <Trash2 />
                </Button>
              </div>
            ))}

            <div className="flex flex-wrap justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDrafts((current) => [...current, emptyDefect])}
              >
                <Plus />
                Another fault
              </Button>
              <Button type="button" variant="outline" disabled={recording.isLoading} onClick={save}>
                Save findings
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

function Fact({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={cn("text-sm font-medium tabular-nums", tone)}>{value}</dd>
    </div>
  )
}
