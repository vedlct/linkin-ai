import { Plus } from "lucide-react"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import {
  useCreateFxRateMutation,
  useGetFxRatesQuery,
  type FxRateRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, shortDate } from "./budget-format"

/**
 * The rates a foreign invoice is read at.
 *
 * On the budget module rather than in settings, because the rate is part of the
 * decision: the person approving a BDT invoice against a ceiling kept in USD is
 * the person who should see what it is being converted at.
 *
 * A rate is never edited. Entering a new one closes the old one the day before
 * and leaves it on the record, so an approval made under it can still be
 * reproduced — and the rate that was actually applied is frozen onto the
 * approval itself, where even this screen cannot reach it.
 */

type RateForm = {
  currency_code: string
  rate_to_usd: string
  effective_from: string
  rate_source: string
}

const emptyRate: RateForm = {
  currency_code: "",
  rate_to_usd: "",
  effective_from: new Date().toISOString().slice(0, 10),
  rate_source: "",
}

const fields: ModalFormField[] = [
  {
    name: "currency_code",
    label: "Currency",
    required: true,
    placeholder: "BDT",
    hint: "Three letters, as the supplier invoices in.",
  },
  {
    name: "rate_to_usd",
    label: "One unit in USD",
    type: "number",
    required: true,
    hint: "Multiply an amount in this currency by this to get USD.",
  },
  { name: "effective_from", label: "In force from", type: "date", required: true },
  {
    name: "rate_source",
    label: "Where it came from",
    placeholder: "Bank rate, 12 Sep",
  },
]

const columns: DataTableColumn<FxRateRow>[] = [
  { key: "currency_code", header: "Currency" },
  {
    key: "rate_to_usd",
    header: "One unit in USD",
    className: "text-right",
    value: (row) => row.rate_to_usd,
    render: (row) => <span className="tabular-nums">{row.rate_to_usd}</span>,
  },
  {
    key: "effective_from",
    header: "From",
    value: (row) => row.effective_from ?? "",
    render: (row) => shortDate(row.effective_from),
  },
  {
    key: "effective_to",
    header: "Until",
    value: (row) => row.effective_to ?? "",
    render: (row) =>
      row.effective_to ? (
        shortDate(row.effective_to)
      ) : (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
          )}
        >
          in force
        </span>
      ),
  },
  { key: "source", header: "Source", render: (row) => row.source ?? dash },
  { key: "entered_by", header: "Entered by", render: (row) => row.entered_by ?? dash },
]

export function ExchangeRatesPage() {
  /**
   * Management holds budget read-only — it is looked at, not set.
   * Offering a button the server refuses teaches that from an error message
   * rather than from the screen.
   *
   * This decides what to draw, never what is allowed. The server decides that
   * on every request, from the same grant.
   */
  const { canWrite } = useAuth()

  const rates = useGetFxRatesQuery(undefined)
  const [create, creating] = useCreateFxRateMutation()
  const [open, setOpen] = useState(false)

  const form = useForm<RateForm>({ defaultValues: emptyRate })

  if (rates.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Exchange Rates" />
        <LoadingState />
      </div>
    )
  }

  const rows = rates.data ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Exchange Rates"
        actions={
          !canWrite("budget") ? null : (
            <Button
              type="button"
              onClick={() => {
                form.reset(emptyRate)
                setOpen(true)
              }}
            >
              <Plus />
              Enter a rate
            </Button>
          )
        }
      />

      {rates.error ? (
        <EmptyState
          title="The rates could not be read"
          description={messageOf(rates.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No rate is on file"
          description="An invoice in a currency with no rate cannot be converted, and the approval will be refused rather than guessed at."
        />
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search by currency or source"
          emptyMessage="No rate matches that."
        />
      )}

      <RecordFormModal
        open={open}
        title="Enter a rate"
        description="The rate in force is replaced rather than edited — the one it succeeds stays on the record, closed the day before."
        fields={fields}
        register={form.register}
        busy={creating.isLoading}
        submitLabel="Enter"
        maxWidthClassName="max-w-xl"
        onClose={() => setOpen(false)}
        onReset={() => form.reset(emptyRate)}
        onSubmit={form.handleSubmit(async (values) => {
          const result = await create({
            currency_code: values.currency_code.trim().toUpperCase(),
            rate_to_usd: Number(values.rate_to_usd),
            effective_from: values.effective_from,
            ...(values.rate_source ? { rate_source: values.rate_source } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The rate was not entered."))
            return
          }

          toast.success("Rate entered. Waiting invoices now convert at it.")
          setOpen(false)
          form.reset(emptyRate)
        })}
      />
    </div>
  )
}
