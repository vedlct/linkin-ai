import { FileSignature, History, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useAmendLetterOfCreditMutation,
  useGetLetterOfCreditQuery,
  useGetLettersOfCreditQuery,
  useGetReferenceDataQuery,
  useGetSupplierPisQuery,
  useLinkInvoiceToCreditMutation,
  useOpenLetterOfCreditMutation,
  type LetterOfCreditRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate } from "../budget/budget-format"
import { expiryTone } from "./commercial-format"

/**
 * Letters of credit.
 *
 * Two things this screen has to make plain. What is left on a credit — which
 * follows from the payments drawn under it and cannot be typed — and how it got
 * to its current value, because a credit is amended rather than replaced and
 * the bank's file will have every amendment in it.
 *
 * So the face value is always shown against what was originally issued, and the
 * amendments are listed underneath with the figure before and after each one.
 * An amendment cannot be deleted; the database refuses.
 */

type CreditForm = {
  supplier_id: string
  currency_code: string
  lc_amount: string
  lc_number: string
  lc_type: string
  issuing_bank_id: string
  account_id: string
  issue_date: string
  expiry_date: string
  latest_shipment_date: string
  incoterm: string
  remarks: string
}

const emptyCredit: CreditForm = {
  supplier_id: "",
  currency_code: "USD",
  lc_amount: "",
  lc_number: "",
  lc_type: "Sight",
  issuing_bank_id: "",
  account_id: "",
  issue_date: "",
  expiry_date: "",
  latest_shipment_date: "",
  incoterm: "",
  remarks: "",
}

type AmendForm = {
  amendment_type: string
  new_amount: string
  new_expiry: string
  new_shipment_date: string
  bank_charge: string
  reason: string
  status: string
}

const emptyAmend: AmendForm = {
  amendment_type: "Amount",
  new_amount: "",
  new_expiry: "",
  new_shipment_date: "",
  bank_charge: "",
  reason: "",
  status: "Accepted",
}

export function LettersOfCreditPage() {
  const [params, setParams] = useSearchParams()
  const selectedId = params.get("lc") ? Number(params.get("lc")) : null

  const credits = useGetLettersOfCreditQuery(undefined)
  const detail = useGetLetterOfCreditQuery(selectedId as number, { skip: selectedId === null })
  const reference = useGetReferenceDataQuery("suppliers,banks,bank_accounts")
  const invoices = useGetSupplierPisQuery({ status: "Approved" })

  const [open, opening] = useOpenLetterOfCreditMutation()
  const [amend, amending] = useAmendLetterOfCreditMutation()
  const [link, linking] = useLinkInvoiceToCreditMutation()

  const [creditOpen, setCreditOpen] = useState(false)
  const [amendOpen, setAmendOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)

  const creditForm = useForm<CreditForm>({ defaultValues: emptyCredit })
  const amendForm = useForm<AmendForm>({ defaultValues: emptyAmend })
  const linkForm = useForm<{ pi_id: string; covered_amount: string }>({
    defaultValues: { pi_id: "", covered_amount: "" },
  })

  const suppliers = useMemo(() => reference.data?.suppliers ?? [], [reference.data])
  const banks = useMemo(() => reference.data?.banks ?? [], [reference.data])
  const accounts = useMemo(() => reference.data?.bank_accounts ?? [], [reference.data])

  const creditFields: ModalFormField[] = useMemo(
    () => [
      {
        name: "supplier_id",
        label: "Supplier",
        type: "select",
        required: true,
        section: "Who and how much",
        options: suppliers.map((supplier) => ({
          label: supplier.name ?? String(supplier.id),
          value: String(supplier.id),
        })),
      },
      {
        name: "lc_amount",
        label: "Face value",
        type: "number",
        required: true,
        section: "Who and how much",
        hint: "The credit's own value, not an invoice total — one credit may cover several invoices.",
      },
      { name: "currency_code", label: "Currency", required: true, section: "Who and how much" },
      {
        name: "lc_type",
        label: "Type",
        type: "select",
        section: "Who and how much",
        options: [
          { label: "Sight", value: "Sight" },
          { label: "Usance", value: "Usance" },
          { label: "Deferred", value: "Deferred" },
          { label: "Revolving", value: "Revolving" },
        ],
      },
      {
        name: "lc_number",
        label: "Bank's own number",
        section: "The bank",
        hint: "Left blank, the company's own series provides one until the bank issues its reference.",
      },
      {
        name: "issuing_bank_id",
        label: "Issuing bank",
        type: "select",
        section: "The bank",
        options: [
          { label: "—", value: "" },
          ...banks.map((bank) => ({ label: bank.name ?? String(bank.id), value: String(bank.id) })),
        ],
      },
      {
        name: "account_id",
        label: "Account",
        type: "select",
        section: "The bank",
        options: [
          { label: "—", value: "" },
          ...accounts.map((account) => ({
            label: account.name ?? String(account.id),
            value: String(account.id),
          })),
        ],
      },
      { name: "issue_date", label: "Issued", type: "date", section: "Dates" },
      { name: "expiry_date", label: "Expires", type: "date", section: "Dates" },
      {
        name: "latest_shipment_date",
        label: "Latest shipment",
        type: "date",
        section: "Dates",
        hint: "A shipment after this date is a discrepancy the bank can refuse to pay on.",
      },
      { name: "incoterm", label: "Incoterm", section: "Terms", placeholder: "FOB" },
      { name: "remarks", label: "Note", type: "textarea", section: "Terms" },
    ],
    [accounts, banks, suppliers]
  )

  const columns: DataTableColumn<LetterOfCreditRow>[] = [
    {
      key: "lc_number",
      header: "Credit",
      render: (row) => (
        <button
          type="button"
          onClick={() => setParams({ lc: String(row.id) })}
          className={cn(
            "font-medium hover:underline",
            row.id === selectedId && "text-primary underline"
          )}
        >
          {row.lc_number}
        </button>
      ),
    },
    { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
    { key: "issuing_bank", header: "Bank", render: (row) => row.issuing_bank ?? dash },
    { key: "lc_type", header: "Type" },
    {
      key: "lc_amount",
      header: "Face value",
      className: "text-right",
      value: (row) => row.lc_amount,
      render: (row) => (
        <span className="tabular-nums">
          {money(row.lc_amount, row.currency)}
          {row.amendment_count > 0 ? (
            <span className="ml-1.5 text-[11px] text-muted-foreground">
              was {money(row.original_amount, row.currency)}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: "utilised",
      header: "Drawn",
      className: "text-right",
      value: (row) => row.utilised,
      render: (row) => <span className="tabular-nums">{money(row.utilised, row.currency)}</span>,
    },
    {
      key: "available",
      header: "Left",
      className: "text-right",
      value: (row) => row.available,
      render: (row) => (
        <span className={cn("tabular-nums", row.available <= 0 && "text-muted-foreground")}>
          {money(row.available, row.currency)}
        </span>
      ),
    },
    {
      key: "expiry_date",
      header: "Expires",
      value: (row) => row.expiry_date ?? "",
      render: (row) => (
        <span className="whitespace-nowrap">
          {shortDate(row.expiry_date)}
          <span
            className={cn(
              "ml-1.5 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
              expiryTone[row.expiry_flag]
            )}
          >
            {row.expiry_flag}
          </span>
        </span>
      ),
    },
    { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
  ]

  if (credits.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Letters of Credit" />
        <LoadingState />
      </div>
    )
  }

  const rows = credits.data ?? []
  const current = detail.data

  return (
    <div className="space-y-6">
      <PageHeader
        title="Letters of Credit"
        actions={
          <Button
            type="button"
            onClick={() => {
              creditForm.reset(emptyCredit)
              setCreditOpen(true)
            }}
          >
            <Plus />
            Open a credit
          </Button>
        }
      />

      {credits.error ? (
        <EmptyState
          title="The credits could not be read"
          description={messageOf(credits.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No credit has been opened"
          description="A foreign supplier is paid under a letter of credit once its price is approved. One credit may cover several invoices."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by credit number or supplier"
          emptyMessage="No credit matches that."
        />
      )}

      {selectedId !== null ? (
        <section className="space-y-4 rounded-[2rem] border border-border/70 bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              <FileSignature className="size-4" />
              {current?.lc_number ?? "Credit"}
              {current ? <StatusBadge value={current.status} /> : null}
            </h2>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  linkForm.reset({ pi_id: "", covered_amount: "" })
                  setLinkOpen(true)
                }}
              >
                Cover another invoice
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  amendForm.reset(emptyAmend)
                  setAmendOpen(true)
                }}
              >
                Amend
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  params.delete("lc")
                  setParams(params)
                }}
              >
                Close
              </Button>
            </div>
          </div>

          {detail.isLoading || !current ? (
            <p className="text-sm text-muted-foreground">Reading…</p>
          ) : (
            <>
              <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Fact label="Supplier" value={current.supplier ?? dash} />
                <Fact
                  label="Face value"
                  value={`${money(current.lc_amount, current.currency)}${
                    current.amendment_count > 0
                      ? ` (issued at ${money(current.original_amount, current.currency)})`
                      : ""
                  }`}
                />
                <Fact label="Drawn" value={money(current.utilised, current.currency)} />
                <Fact label="Left" value={money(current.available, current.currency)} />
                <Fact label="Issuing bank" value={current.issuing_bank ?? dash} />
                <Fact label="Account" value={current.account ?? dash} />
                <Fact label="Expires" value={shortDate(current.expiry_date)} />
                <Fact label="Latest shipment" value={shortDate(current.latest_shipment_date)} />
              </dl>

              {current.invoices.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Invoices under this credit
                  </h3>
                  {current.invoices.map((invoice) => (
                    <p key={invoice.pi_id} className="text-sm text-muted-foreground">
                      {invoice.pi_no} — {money(invoice.amount, invoice.currency)}, of which{" "}
                      {money(invoice.covered_amount, invoice.currency)} under this credit (
                      {invoice.status})
                    </p>
                  ))}
                </div>
              ) : null}

              {current.amendments.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <History className="size-3.5" />
                    Amendments
                  </h3>
                  <ol className="space-y-3">
                    {current.amendments.map((amendment) => (
                      <li
                        key={amendment.id}
                        className="rounded-2xl border border-border/60 p-4 text-sm"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="font-medium">
                            {amendment.amendment_no}. {amendment.type}
                            {amendment.new_amount !== null ? (
                              <span className="ml-2 tabular-nums">
                                {money(amendment.previous_amount, current.currency)} →{" "}
                                {money(amendment.new_amount, current.currency)}
                              </span>
                            ) : null}
                            {amendment.new_expiry ? (
                              <span className="ml-2">
                                expiry {shortDate(amendment.previous_expiry)} →{" "}
                                {shortDate(amendment.new_expiry)}
                              </span>
                            ) : null}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {amendment.status} · {amendment.requested_by ?? dash} ·{" "}
                            {shortDate(amendment.date)}
                          </p>
                        </div>
                        <p className="mt-2 leading-6 text-muted-foreground">{amendment.reason}</p>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}

              {current.payments.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Drawn under it
                  </h3>
                  {current.payments.map((payment) => (
                    <p key={payment.id} className="text-sm text-muted-foreground">
                      {payment.payment_no} — {money(payment.amount, payment.currency)} ·{" "}
                      {payment.status}
                      {payment.payment_date ? ` on ${shortDate(payment.payment_date)}` : ""}
                    </p>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      <RecordFormModal
        open={creditOpen}
        title="Open a letter of credit"
        description="For a foreign supplier whose price has been approved. The face value is the credit's own — link the invoices it covers afterwards."
        fields={creditFields}
        register={creditForm.register}
        busy={opening.isLoading}
        submitLabel="Open"
        onClose={() => setCreditOpen(false)}
        onReset={() => creditForm.reset(emptyCredit)}
        onSubmit={creditForm.handleSubmit(async (values) => {
          const result = await open({
            supplier_id: Number(values.supplier_id),
            currency_code: values.currency_code.trim().toUpperCase(),
            lc_amount: Number(values.lc_amount),
            ...(values.lc_number ? { lc_number: values.lc_number } : {}),
            ...(values.lc_type ? { lc_type: values.lc_type } : {}),
            ...(values.issuing_bank_id ? { issuing_bank_id: Number(values.issuing_bank_id) } : {}),
            ...(values.account_id ? { account_id: Number(values.account_id) } : {}),
            ...(values.issue_date ? { issue_date: values.issue_date } : {}),
            ...(values.expiry_date ? { expiry_date: values.expiry_date } : {}),
            ...(values.latest_shipment_date
              ? { latest_shipment_date: values.latest_shipment_date }
              : {}),
            ...(values.incoterm ? { incoterm: values.incoterm } : {}),
            ...(values.remarks ? { remarks: values.remarks } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The credit was not opened."))
            return
          }

          toast.success("Credit opened.")
          setCreditOpen(false)

          if ("data" in result && result.data) {
            setParams({ lc: String(result.data.id) })
          }
        })}
      />

      <RecordFormModal
        open={amendOpen}
        title="Amend the credit"
        description="Kept as history, as the bank keeps it. The figure before and after are recorded from the credit itself, and an amendment can never be deleted."
        fields={[
          {
            name: "amendment_type",
            label: "What is changing",
            type: "select",
            required: true,
            options: [
              { label: "Amount", value: "Amount" },
              { label: "Expiry", value: "Expiry" },
              { label: "Shipment date", value: "Shipment Date" },
              { label: "Terms", value: "Terms" },
              { label: "Quantity", value: "Quantity" },
              { label: "Other", value: "Other" },
            ],
          },
          { name: "new_amount", label: "New face value", type: "number" },
          { name: "new_expiry", label: "New expiry", type: "date" },
          { name: "new_shipment_date", label: "New latest shipment", type: "date" },
          { name: "bank_charge", label: "Bank charge", type: "number" },
          {
            name: "status",
            label: "Bank's answer",
            type: "select",
            options: [
              { label: "Accepted", value: "Accepted" },
              { label: "Applied for", value: "Applied" },
              { label: "Rejected", value: "Rejected" },
            ],
            hint: "Only an accepted amendment moves the credit.",
          },
          { name: "reason", label: "Why", type: "textarea", required: true },
        ]}
        register={amendForm.register}
        busy={amending.isLoading}
        submitLabel="Record the amendment"
        onClose={() => setAmendOpen(false)}
        onReset={() => amendForm.reset(emptyAmend)}
        onSubmit={amendForm.handleSubmit(async (values) => {
          if (selectedId === null) return

          const result = await amend({
            id: selectedId,
            amendment_type: values.amendment_type,
            reason: values.reason,
            ...(values.new_amount ? { new_amount: Number(values.new_amount) } : {}),
            ...(values.new_expiry ? { new_expiry: values.new_expiry } : {}),
            ...(values.new_shipment_date ? { new_shipment_date: values.new_shipment_date } : {}),
            ...(values.bank_charge ? { bank_charge: Number(values.bank_charge) } : {}),
            ...(values.status ? { status: values.status as "Applied" | "Accepted" | "Rejected" } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The amendment was not recorded."))
            return
          }

          toast.success("Amendment recorded.")
          setAmendOpen(false)
        })}
      />

      <RecordFormModal
        open={linkOpen}
        title="Cover another invoice"
        description="One credit may cover several invoices. What it covers of each is recorded separately, so nothing can be covered twice."
        fields={[
          {
            name: "pi_id",
            label: "Invoice",
            type: "select",
            required: true,
            options: (invoices.data ?? []).map((invoice) => ({
              label: `${invoice.pi_no} · ${invoice.supplier ?? ""} · ${invoice.amount.toLocaleString("en-US")} ${invoice.currency}`,
              value: String(invoice.id),
            })),
          },
          { name: "covered_amount", label: "Covered by this credit", type: "number", required: true },
        ]}
        register={linkForm.register}
        busy={linking.isLoading}
        submitLabel="Cover it"
        maxWidthClassName="max-w-xl"
        onClose={() => setLinkOpen(false)}
        onReset={() => linkForm.reset({ pi_id: "", covered_amount: "" })}
        onSubmit={linkForm.handleSubmit(async (values) => {
          if (selectedId === null) return

          const result = await link({
            id: selectedId,
            pi_id: Number(values.pi_id),
            covered_amount: Number(values.covered_amount),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The invoice was not covered."))
            return
          }

          toast.success("Covered.")
          setLinkOpen(false)
        })}
      />
    </div>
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
