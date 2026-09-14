import { Banknote, Send, Wallet } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCancelPaymentMutation,
  useGetLettersOfCreditQuery,
  useGetPaymentPipelineQuery,
  useGetPaymentsQuery,
  useGetReferenceDataQuery,
  usePayInstalmentMutation,
  usePlanPaymentMutation,
  type PaymentPipelineRow,
  type SupplierPaymentRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate } from "../budget/budget-format"
import { paymentTone } from "./commercial-format"

/**
 * Paying suppliers.
 *
 * Two lists, because a commercial user asks two different questions. The
 * pipeline answers "what do we still owe, and on what?" — one row per approved
 * invoice, with what is planned and what has gone. The instalments below answer
 * "what has actually moved?"
 *
 * Planning and releasing are separate, and only the release spends the budget:
 * committed money becomes spent money in the database the moment an instalment
 * is marked paid. That is why the button asks for the bank reference first —
 * afterwards it is the only thing the transfer can be traced by, and a payment
 * made in error is corrected by a new record rather than by turning this one
 * back.
 */

type PlanForm = {
  pi_id: string
  amount: string
  payment_method: string
  payment_type: string
  lc_id: string
  account_id: string
  payment_date: string
  remarks: string
}

const emptyPlan: PlanForm = {
  pi_id: "",
  amount: "",
  payment_method: "",
  payment_type: "Full",
  lc_id: "",
  account_id: "",
  payment_date: "",
  remarks: "",
}

type ReleaseForm = {
  bank_ref_no: string
  payment_date: string
  bank_charge: string
}

export function PaymentsPage() {
  const pipeline = useGetPaymentPipelineQuery(undefined)
  const payments = useGetPaymentsQuery(undefined)
  const credits = useGetLettersOfCreditQuery({ openOnly: true })
  const reference = useGetReferenceDataQuery("bank_accounts")

  const [plan, planning] = usePlanPaymentMutation()
  const [release, releasing] = usePayInstalmentMutation()
  const [cancel] = useCancelPaymentMutation()

  const [planOpen, setPlanOpen] = useState(false)
  const [releasingId, setReleasingId] = useState<number | null>(null)

  const planForm = useForm<PlanForm>({ defaultValues: emptyPlan })
  const releaseForm = useForm<ReleaseForm>({
    defaultValues: { bank_ref_no: "", payment_date: "", bank_charge: "" },
  })

  const owed = useMemo(
    () => (pipeline.data ?? []).filter((row) => row.outstanding > 0.001),
    [pipeline.data]
  )
  const accounts = useMemo(() => reference.data?.bank_accounts ?? [], [reference.data])
  const openCredits = useMemo(() => credits.data ?? [], [credits.data])

  const planFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "pi_id",
        label: "Invoice",
        type: "select",
        required: true,
        section: "What is being paid",
        options: owed.map((row) => ({
          label: `${row.pi_no} · ${row.supplier ?? ""} · ${row.outstanding.toLocaleString("en-US")} ${row.currency} left`,
          value: String(row.pi_id),
        })),
        hint: "Only invoices GM Boss has approved appear here.",
      },
      {
        name: "amount",
        label: "Amount",
        type: "number",
        required: true,
        section: "What is being paid",
        hint: "The instalments against one invoice cannot add up to more than the invoice.",
      },
      {
        name: "payment_type",
        label: "Instalment",
        type: "select",
        section: "What is being paid",
        options: [
          { label: "Full payment", value: "Full" },
          { label: "Advance", value: "Advance" },
          { label: "Partial", value: "Partial" },
          { label: "Balance", value: "Balance" },
        ],
      },
      {
        name: "payment_method",
        label: "How",
        type: "select",
        section: "How it goes",
        hint: "Left blank, this follows the supplier: a credit for a foreign one, a transfer for a local one.",
        options: [
          { label: "Follow the supplier", value: "" },
          { label: "Letter of credit", value: "LC" },
          { label: "Bank transfer (RTGS)", value: "RTGS" },
          { label: "Telegraphic transfer", value: "TT" },
          { label: "Cash", value: "Cash" },
        ],
      },
      {
        name: "lc_id",
        label: "Under which credit",
        type: "select",
        section: "How it goes",
        hint: "Required for a payment under a letter of credit, and refused if the credit has too little left.",
        options: [
          { label: "—", value: "" },
          ...openCredits.map((credit) => ({
            label: `${credit.lc_number} · ${credit.available.toLocaleString("en-US")} ${credit.currency} left`,
            value: String(credit.id),
          })),
        ],
      },
      {
        name: "account_id",
        label: "From which account",
        type: "select",
        section: "How it goes",
        options: [
          { label: "—", value: "" },
          ...accounts.map((account) => ({
            label: account.name ?? String(account.id),
            value: String(account.id),
          })),
        ],
      },
      { name: "payment_date", label: "Intended date", type: "date", section: "How it goes" },
      { name: "remarks", label: "Note", type: "textarea", section: "How it goes" },
    ],
    [accounts, openCredits, owed]
  )

  const pipelineColumns: DataTableColumn<PaymentPipelineRow>[] = [
    { key: "pi_no", header: "Invoice" },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    { key: "style_no", header: "Style", render: (row) => row.style_no ?? dash },
    {
      key: "method",
      header: "How",
      render: (row) => (
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {row.method}
        </span>
      ),
    },
    {
      key: "invoice_amount",
      header: "Invoice",
      className: "text-right",
      value: (row) => row.invoice_amount,
      render: (row) => <span className="tabular-nums">{money(row.invoice_amount, row.currency)}</span>,
    },
    {
      key: "paid",
      header: "Paid",
      className: "text-right",
      value: (row) => row.paid,
      render: (row) => (
        <span className={cn("tabular-nums", row.paid > 0 && "text-emerald-600")}>
          {money(row.paid, row.currency)}
        </span>
      ),
    },
    {
      key: "planned",
      header: "Planned",
      className: "text-right",
      value: (row) => row.planned,
      render: (row) => <span className="tabular-nums">{money(row.planned, row.currency)}</span>,
    },
    {
      key: "outstanding",
      header: "Outstanding",
      className: "text-right",
      value: (row) => row.outstanding,
      render: (row) => (
        <span
          className={cn("tabular-nums", row.outstanding > 0 ? "font-semibold" : "text-muted-foreground")}
        >
          {money(row.outstanding, row.currency)}
        </span>
      ),
    },
    {
      key: "expected_delivery",
      header: "Delivery",
      value: (row) => row.expected_delivery ?? "",
      render: (row) => shortDate(row.expected_delivery),
    },
  ]

  const paymentColumns: DataTableColumn<SupplierPaymentRow>[] = [
    { key: "payment_no", header: "Payment" },
    {
      key: "pi_no",
      header: "Invoice",
      render: (row) => (
        <span className="whitespace-nowrap">
          {row.pi_no ?? dash}
          {row.instalment_no > 1 ? (
            <span className="ml-1.5 text-[11px] text-muted-foreground">
              instalment {row.instalment_no}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    {
      key: "method",
      header: "How",
      render: (row) => (
        <span className="whitespace-nowrap">
          {row.method}
          {row.lc_number ? (
            <span className="ml-1.5 text-[11px] text-muted-foreground">{row.lc_number}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      className: "text-right",
      value: (row) => row.amount,
      render: (row) => <span className="tabular-nums">{money(row.amount, row.currency)}</span>,
    },
    {
      key: "amount_usd",
      header: "Charged to budget",
      className: "text-right",
      value: (row) => row.amount_usd ?? 0,
      render: (row) =>
        row.amount_usd === null ? (
          <span className="text-amber-600">no rate on file</span>
        ) : (
          <span className="tabular-nums">
            {money(row.amount_usd, "USD")}
          </span>
        ),
    },
    { key: "bank_ref_no", header: "Bank reference", render: (row) => row.bank_ref_no ?? dash },
    {
      key: "payment_date",
      header: "Paid",
      value: (row) => row.payment_date ?? "",
      render: (row) => shortDate(row.payment_date),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            paymentTone[row.status]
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
      render: (row) =>
        row.status === "Planned" || row.status === "Initiated" ? (
          <div className="flex justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={async () => {
                const result = await cancel({ id: row.id })

                if ("error" in result && result.error) {
                  toast.error(messageOf(result.error, "It was not cancelled."))
                  return
                }

                toast.success("Cancelled.")
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                releaseForm.reset({
                  bank_ref_no: row.bank_ref_no ?? "",
                  payment_date: "",
                  bank_charge: "",
                })
                setReleasingId(row.id)
              }}
            >
              <Send />
              Release
            </Button>
          </div>
        ) : null,
    },
  ]

  if (pipeline.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Payments" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        actions={
          <Button
            type="button"
            onClick={() => {
              planForm.reset(emptyPlan)
              setPlanOpen(true)
            }}
          >
            <Wallet />
            Plan a payment
          </Button>
        }
      />

      {pipeline.error ? (
        <EmptyState
          title="The payment pipeline could not be read"
          description={messageOf(pipeline.error, "The server did not answer.")}
        />
      ) : (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Banknote className="size-4" />
            What is owed
          </h2>

          {(pipeline.data ?? []).length === 0 ? (
            <EmptyState
              title="Nothing is owed"
              description="An invoice appears here once GM Boss has approved its price. Until then nothing can be paid against it."
            />
          ) : (
            <DataTable
              columns={pipelineColumns}
              data={pipeline.data ?? []}
              searchPlaceholder="Search by invoice or supplier"
              emptyMessage="No invoice matches that."
            />
          )}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Instalments
        </h2>

        {(payments.data ?? []).length === 0 ? (
          <EmptyState
            title="No payment has been recorded"
            description="Plan an instalment against an approved invoice, then release it when the money actually moves."
          />
        ) : (
          <DataTable
            columns={paymentColumns}
            data={payments.data ?? []}
            searchPlaceholder="Search by payment, invoice or bank reference"
            emptyMessage="No payment matches that."
          />
        )}
      </section>

      <RecordFormModal
        open={planOpen}
        title="Plan a payment"
        description="Recorded as intended, not made. Releasing it is a separate step, and that is the one that spends the budget."
        fields={planFields}
        register={planForm.register}
        busy={planning.isLoading}
        submitLabel="Plan it"
        onClose={() => setPlanOpen(false)}
        onReset={() => planForm.reset(emptyPlan)}
        onSubmit={planForm.handleSubmit(async (values) => {
          const result = await plan({
            pi_id: Number(values.pi_id),
            amount: Number(values.amount),
            ...(values.payment_method ? { payment_method: values.payment_method } : {}),
            ...(values.payment_type ? { payment_type: values.payment_type } : {}),
            ...(values.lc_id ? { lc_id: Number(values.lc_id) } : {}),
            ...(values.account_id ? { account_id: Number(values.account_id) } : {}),
            ...(values.payment_date ? { payment_date: values.payment_date } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The payment was not planned."))
            return
          }

          toast.success("Planned. Release it when the money moves.")
          setPlanOpen(false)
          planForm.reset(emptyPlan)
        })}
      />

      <RecordFormModal
        open={releasingId !== null}
        title="Release the payment"
        description="This spends the budget: the amount moves from committed to spent, and a credit is drawn down. It cannot be undone — a payment made in error is corrected by a new record."
        fields={[
          {
            name: "bank_ref_no",
            label: "Bank reference",
            required: true,
            hint: "The RTGS reference or the LC negotiation reference. It is what the transfer is traced by afterwards.",
          },
          { name: "payment_date", label: "Date it moved", type: "date" },
          { name: "bank_charge", label: "Bank charge", type: "number" },
        ]}
        register={releaseForm.register}
        busy={releasing.isLoading}
        submitLabel="Release"
        maxWidthClassName="max-w-xl"
        onClose={() => setReleasingId(null)}
        onReset={() => releaseForm.reset({ bank_ref_no: "", payment_date: "", bank_charge: "" })}
        onSubmit={releaseForm.handleSubmit(async (values) => {
          if (releasingId === null) return

          const result = await release({
            id: releasingId,
            ...(values.bank_ref_no ? { bank_ref_no: values.bank_ref_no } : {}),
            ...(values.payment_date ? { payment_date: values.payment_date } : {}),
            ...(values.bank_charge ? { bank_charge: Number(values.bank_charge) } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The payment was not released."))
            return
          }

          toast.success("Released. The budget now shows it as spent.")
          setReleasingId(null)
        })}
      />
    </div>
  )
}
