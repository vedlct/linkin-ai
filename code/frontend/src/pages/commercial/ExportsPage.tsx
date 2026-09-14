import { Ship, Stamp } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useAdvanceExportFileMutation,
  useGetExportQuery,
  useGetExportsQuery,
  useGetReferenceDataQuery,
  useGetUndocumentedShipmentsQuery,
  useOpenExportFileMutation,
  type ExportDetail,
  type ExportRow,
  type ExportStatus,
  type UndocumentedShipment,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate } from "../budget/budget-format"

/**
 * Export documents, and the money they bring back.
 *
 * Between the goods leaving and the proceeds landing sits a set of documents,
 * and the thing this screen is for is the clock on them: every day a set is not
 * with the bank is a day the company has shipped and not been paid. So the list
 * is ordered by how long each has waited, and the shipments with no file at all
 * sit above it — an export nobody opened a file for is the one that goes
 * unnoticed longest.
 *
 * The file moves forwards. Where the bank sends a set back that is recorded as
 * a discrepancy with what it found, not as a quiet step backwards, because the
 * discrepancy is what the correction has to answer.
 */

const flow: ExportStatus[] = [
  "Draft",
  "Documents Prepared",
  "Submitted To Bank",
  "Negotiated",
  "Realised",
]

const statusTone: Record<ExportStatus, string> = {
  Draft: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  "Documents Prepared": "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  "Submitted To Bank": "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  Negotiated: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Realised: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Discrepant: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

/** What the next step is called, and what it needs before it will go. */
function nextStep(status: ExportStatus): ExportStatus | null {
  if (status === "Discrepant") return "Submitted To Bank"

  const at = flow.indexOf(status)

  return at === -1 || at === flow.length - 1 ? null : flow[at + 1]
}

type OpenForm = {
  shipment_id: string
  export_lc_no: string
  export_invoice_no: string
  packing_list_no: string
  exp_form_no: string
}

type StepForm = {
  packing_list_no: string
  bank_id: string
  realised_amount: string
  realisation_date: string
  remarks: string
}

const emptyStep: StepForm = {
  packing_list_no: "",
  bank_id: "",
  realised_amount: "",
  realisation_date: "",
  remarks: "",
}

export function ExportsPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("export") ? Number(params.get("export")) : null

  const exports = useGetExportsQuery(undefined)
  const waiting = useGetUndocumentedShipmentsQuery(undefined)
  const detail = useGetExportQuery(selectedId as number, { skip: selectedId === null })
  const reference = useGetReferenceDataQuery("banks")

  const [openFile, opening] = useOpenExportFileMutation()
  const [advance, advancing] = useAdvanceExportFileMutation()

  const [openFormFor, setOpenFormFor] = useState<UndocumentedShipment | null>(null)
  const [step, setStep] = useState<ExportStatus | null>(null)

  const openForm = useForm<OpenForm>({
    defaultValues: {
      shipment_id: "",
      export_lc_no: "",
      export_invoice_no: "",
      packing_list_no: "",
      exp_form_no: "",
    },
  })
  const stepForm = useForm<StepForm>({ defaultValues: emptyStep })

  const banks = useMemo(() => reference.data?.banks ?? [], [reference.data])

  const openFields: ModalFormField[] = [
    {
      name: "export_invoice_no",
      label: "Export invoice number",
      hint: "Carried from the shipment where it already has one.",
    },
    { name: "packing_list_no", label: "Packing list number" },
    {
      name: "export_lc_no",
      label: "Buyer's credit number",
      hint: "Only where the sale is on letter of credit terms.",
    },
    {
      name: "exp_form_no",
      label: "EXP form number",
      hint: "The Bangladesh Bank form the proceeds are reported against.",
    },
  ]

  const stepFields: ModalFormField[] = useMemo(() => {
    if (step === "Documents Prepared") {
      return [
        { name: "packing_list_no", label: "Packing list number" },
        { name: "remarks", label: "Note", type: "textarea" },
      ]
    }

    if (step === "Submitted To Bank") {
      return [
        {
          name: "bank_id",
          label: "Bank",
          type: "select",
          required: true,
          hint: "Who the proceeds will be chased from.",
          options: banks.map((bank) => ({
            label: bank.name ?? String(bank.id),
            value: String(bank.id),
          })),
        },
        { name: "remarks", label: "Note", type: "textarea" },
      ]
    }

    if (step === "Realised") {
      return [
        {
          name: "realised_amount",
          label: "Amount credited",
          type: "number",
          required: true,
          hint: "What the bank actually paid, which is rarely the invoice to the cent.",
        },
        { name: "realisation_date", label: "Date it landed", type: "date" },
        { name: "remarks", label: "Note", type: "textarea" },
      ]
    }

    if (step === "Discrepant") {
      return [
        {
          name: "remarks",
          label: "What the bank found",
          type: "textarea",
          required: true,
          hint: "The correction has to answer this, so it is kept with the file.",
        },
      ]
    }

    return [{ name: "remarks", label: "Note", type: "textarea" }]
  }, [banks, step])

  const columns: DataTableColumn<ExportRow>[] = [
    {
      key: "shipment_no",
      header: "Shipment",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ export: String(row.id) })}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.shipment_no ?? `#${row.shipment_id}`}
        </button>
      ),
    },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
    { key: "export_invoice_no", header: "Invoice", render: (row) => row.export_invoice_no ?? dash },
    {
      key: "invoice_value",
      header: "Invoiced",
      className: "text-right",
      value: (row) => row.invoice_value ?? 0,
      render: (row) => <span className="tabular-nums">{money(row.invoice_value, row.currency)}</span>,
    },
    {
      key: "realised_amount",
      header: "Realised",
      className: "text-right",
      value: (row) => row.realised_amount ?? 0,
      render: (row) =>
        row.realised_amount === null ? (
          <span className="text-muted-foreground">not yet</span>
        ) : (
          <span className="tabular-nums text-emerald-600">
            {money(row.realised_amount, row.currency)}
          </span>
        ),
    },
    { key: "bank", header: "Bank", render: (row) => row.bank ?? dash },
    {
      key: "doc_submission_date",
      header: "To bank",
      value: (row) => row.doc_submission_date ?? "",
      render: (row) => shortDate(row.doc_submission_date),
    },
    {
      key: "days_awaiting_proceeds",
      header: "Waiting",
      className: "text-right",
      value: (row) => row.days_awaiting_proceeds ?? 0,
      render: (row) =>
        row.days_awaiting_proceeds === null ? (
          dash
        ) : (
          <span
            className={cn(
              "tabular-nums",
              row.days_awaiting_proceeds >= 30 && "font-semibold text-rose-600"
            )}
          >
            {row.days_awaiting_proceeds}d
          </span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            statusTone[row.status]
          )}
        >
          {row.status}
        </span>
      ),
    },
  ]

  const waitingColumns: DataTableColumn<UndocumentedShipment>[] = [
    { key: "shipment_no", header: "Shipment" },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
    { key: "invoice_no", header: "Invoice", render: (row) => row.invoice_no ?? dash },
    {
      key: "invoice_value",
      header: "Value",
      className: "text-right",
      value: (row) => row.invoice_value ?? 0,
      render: (row) => <span className="tabular-nums">{money(row.invoice_value, row.currency)}</span>,
    },
    {
      key: "shipped_on",
      header: "Shipped",
      value: (row) => row.shipped_on ?? "",
      render: (row) => shortDate(row.shipped_on),
    },
    {
      key: "days_since_shipment",
      header: "Ago",
      className: "text-right",
      value: (row) => row.days_since_shipment ?? 0,
      render: (row) =>
        row.days_since_shipment === null ? (
          dash
        ) : (
          <span
            className={cn(
              "tabular-nums",
              row.days_since_shipment >= 14 && "font-semibold text-rose-600"
            )}
          >
            {row.days_since_shipment}d
          </span>
        ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <Button
          type="button"
          size="sm"
          onClick={() => {
            openForm.reset({
              shipment_id: String(row.shipment_id),
              export_lc_no: "",
              export_invoice_no: row.invoice_no ?? "",
              packing_list_no: "",
              exp_form_no: "",
            })
            setOpenFormFor(row)
          }}
        >
          Open a file
        </Button>
      ),
    },
  ]

  if (exports.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Exports" />
        <LoadingState />
      </div>
    )
  }

  const rows = exports.data ?? []
  const undocumented = waiting.data ?? []
  const current = detail.data
  const next = current ? nextStep(current.status) : null

  return (
    <div className="space-y-6">
      <PageHeader title="Exports" />

      {undocumented.length > 0 ? (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Ship className="size-4" />
            Shipped, with no file open
          </h2>
          <DataTable
            columns={waitingColumns}
            data={undocumented}
            emptyMessage="Every shipment has a file."
          />
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <Stamp className="size-4" />
          Export files
        </h2>

        {exports.error ? (
          <EmptyState
            title="The export files could not be read"
            description={messageOf(exports.error, "The server did not answer.")}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No export file has been opened"
            description="A file carries the documents a shipment goes out on and the proceeds that come back for them."
          />
        ) : (
          <DataTable
            columns={columns}
            data={rows}
            searchPlaceholder="Search by shipment, invoice, credit or EXP form"
            emptyMessage="No file matches that."
          />
        )}
      </section>

      {selectedId !== null && current ? (
        <ExportPanel
          file={current}
          next={next}
          busy={advancing.isLoading}
          onClose={() => {
            params.delete("export")
            setParams(params)
          }}
          onStep={(status) => {
            stepForm.reset(emptyStep)
            setStep(status)
          }}
        />
      ) : null}

      <RecordFormModal
        open={openFormFor !== null}
        title={`Open an export file${openFormFor ? ` for ${openFormFor.shipment_no}` : ""}`}
        description="The documents the shipment goes out on. Anything shipping already recorded is carried across rather than typed again."
        fields={openFields}
        register={openForm.register}
        busy={opening.isLoading}
        submitLabel="Open the file"
        maxWidthClassName="max-w-2xl"
        onClose={() => setOpenFormFor(null)}
        onReset={() => openForm.reset()}
        onSubmit={openForm.handleSubmit(async (values) => {
          const result = await openFile({
            shipment_id: Number(values.shipment_id),
            ...(values.export_invoice_no ? { export_invoice_no: values.export_invoice_no } : {}),
            ...(values.packing_list_no ? { packing_list_no: values.packing_list_no } : {}),
            ...(values.export_lc_no ? { export_lc_no: values.export_lc_no } : {}),
            ...(values.exp_form_no ? { exp_form_no: values.exp_form_no } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The file was not opened."))
            return
          }

          toast.success("File opened.")
          setOpenFormFor(null)

          if ("data" in result && result.data) {
            setParams({ export: String(result.data.id) })
          }
        })}
      />

      <RecordFormModal
        open={step !== null}
        title={step === "Discrepant" ? "Record a discrepancy" : `Mark it ${step}`}
        description={
          step === "Realised"
            ? "The file closes here: it becomes the record of what was presented to the bank and what came back."
            : step === "Discrepant"
              ? "The bank has refused the set. What it found is kept with the file, because the correction has to answer it."
              : "Documents typed here are kept with the file, not merely checked."
        }
        fields={stepFields}
        register={stepForm.register}
        busy={advancing.isLoading}
        submitLabel={step === "Discrepant" ? "Record it" : "Move it on"}
        maxWidthClassName="max-w-xl"
        onClose={() => setStep(null)}
        onReset={() => stepForm.reset(emptyStep)}
        onSubmit={stepForm.handleSubmit(async (values) => {
          if (selectedId === null || step === null) return

          const result = await advance({
            id: selectedId,
            status: step,
            ...(values.packing_list_no ? { packing_list_no: values.packing_list_no } : {}),
            ...(values.bank_id ? { bank_id: Number(values.bank_id) } : {}),
            ...(values.realised_amount ? { realised_amount: Number(values.realised_amount) } : {}),
            ...(values.realisation_date ? { realisation_date: values.realisation_date } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The file did not move."))
            return
          }

          toast.success(
            step === "Realised" ? "Proceeds recorded. The file is closed." : `Marked ${step}.`
          )
          setStep(null)
        })}
      />
    </div>
  )
}

function ExportPanel({
  file,
  next,
  busy,
  onClose,
  onStep,
}: {
  file: ExportDetail
  next: ExportStatus | null
  busy: boolean
  onClose: () => void
  onStep: (status: ExportStatus) => void
}) {
  return (
    <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <Stamp className="size-4" />
          {file.shipment_no ?? "Shipment"}
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
              statusTone[file.status]
            )}
          >
            {file.status}
          </span>
        </h2>
        <div className="flex flex-wrap gap-2">
          {next ? (
            <Button type="button" size="sm" disabled={busy} onClick={() => onStep(next)}>
              {file.status === "Discrepant" ? "Send the corrected set" : `Mark ${next}`}
            </Button>
          ) : null}
          {file.status !== "Realised" && file.status !== "Discrepant" && file.status !== "Draft" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onStep("Discrepant")}
            >
              Bank refused it
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Buyer" value={file.buyer ?? dash} />
        <Fact label="Shipped" value={shortDate(file.shipped_on)} />
        <Fact label="Invoiced" value={money(file.invoice_value, file.currency)} />
        <Fact
          label="Realised"
          value={
            file.realised_amount === null
              ? "not yet"
              : money(file.realised_amount, file.currency)
          }
        />
        <Fact label="Export invoice" value={file.export_invoice_no ?? dash} />
        <Fact label="Packing list" value={file.packing_list_no ?? dash} />
        <Fact label="Bill of lading / AWB" value={file.bl_awb_no ?? dash} />
        <Fact label="Buyer's credit" value={file.export_lc_no ?? dash} />
        <Fact label="Certificate of origin" value={file.coo_no ?? dash} />
        <Fact label="GSP" value={file.gsp_no ?? dash} />
        <Fact label="EXP form" value={file.exp_form_no ?? dash} />
        <Fact label="Customs reference" value={file.customs_ref ?? dash} />
      </dl>

      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
        <span>To the bank: {shortDate(file.doc_submission_date)}</span>
        <span>Negotiated: {shortDate(file.negotiation_date)}</span>
        <span>Realised: {shortDate(file.realisation_date)}</span>
        {file.bank ? <span>Through {file.bank}</span> : null}
      </div>

      {file.shortfall !== null && Math.abs(file.shortfall) > 0.009 ? (
        <p
          className={cn(
            "rounded-2xl px-4 py-3 text-sm",
            file.shortfall > 0
              ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
              : "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
          )}
        >
          {file.shortfall > 0
            ? `${money(file.shortfall, file.currency)} less than invoiced — bank charges, or a deduction worth asking about.`
            : `${money(Math.abs(file.shortfall), file.currency)} more than invoiced.`}
        </p>
      ) : null}

      {file.status === "Discrepant" && file.remarks ? (
        <p className="rounded-2xl bg-rose-100 px-4 py-3 text-sm text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
          The bank refused the set: {file.remarks}
        </p>
      ) : file.remarks ? (
        <p className="text-sm text-muted-foreground">{file.remarks}</p>
      ) : null}
    </section>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums">{value}</dd>
    </div>
  )
}
