import { ArrowRight, Banknote, FileSignature, Truck } from "lucide-react"
import { useMemo } from "react"
import { Link } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetGoodsReceiptsQuery,
  useGetLettersOfCreditQuery,
  useGetPaymentPipelineQuery,
  useGetPaymentsQuery,
  type GoodsReceiptRow,
  type LetterOfCreditRow,
  type PaymentPipelineRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, money, shortDate } from "../budget/budget-format"
import { expiryTone } from "./commercial-format"

/**
 * Commercial, at a glance.
 *
 * Three questions, in the order a commercial user asks them: what do we owe,
 * which credits are running out of time, and what has arrived.
 *
 * The outstanding figure is deliberately not totalled into one number. Invoices
 * are in different currencies, and one sum across them would be a figure that
 * looks authoritative and means nothing — so what is counted is invoices, and
 * the amounts stay in the currency each was agreed in.
 */

const pipelineColumns: DataTableColumn<PaymentPipelineRow>[] = [
  {
    key: "pi_no",
    header: "Invoice",
    render: (row) => (
      <Link to="/commercial/payments" className="font-medium hover:underline">
        {row.pi_no}
      </Link>
    ),
  },
  { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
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
    key: "outstanding",
    header: "Outstanding",
    className: "text-right",
    value: (row) => row.outstanding,
    render: (row) => (
      <span className="font-semibold tabular-nums">{money(row.outstanding, row.currency)}</span>
    ),
  },
  {
    key: "expected_delivery",
    header: "Delivery",
    value: (row) => row.expected_delivery ?? "",
    render: (row) => shortDate(row.expected_delivery),
  },
]

const creditColumns: DataTableColumn<LetterOfCreditRow>[] = [
  {
    key: "lc_number",
    header: "Credit",
    render: (row) => (
      <Link to={`/commercial/letters-of-credit?lc=${row.id}`} className="font-medium hover:underline">
        {row.lc_number}
      </Link>
    ),
  },
  { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
  {
    key: "available",
    header: "Left",
    className: "text-right",
    value: (row) => row.available,
    render: (row) => <span className="tabular-nums">{money(row.available, row.currency)}</span>,
  },
  {
    key: "expiry_date",
    header: "Expires",
    value: (row) => row.expiry_date ?? "",
    render: (row) => shortDate(row.expiry_date),
  },
  {
    key: "expiry_flag",
    header: "",
    sortable: false,
    render: (row) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
          expiryTone[row.expiry_flag]
        )}
      >
        {row.expiry_flag}
      </span>
    ),
  },
]

const receiptColumns: DataTableColumn<GoodsReceiptRow>[] = [
  {
    key: "receipt_no",
    header: "Receipt",
    render: (row) => (
      <Link to={`/commercial/goods-receipts?receipt=${row.id}`} className="font-medium hover:underline">
        {row.receipt_no}
      </Link>
    ),
  },
  { key: "pi_no", header: "Invoice", render: (row) => row.pi_no ?? dash },
  { key: "supplier", header: "Supplier", render: (row) => row.supplier ?? dash },
  { key: "location", header: "Into", render: (row) => row.location ?? dash },
  {
    key: "receive_date",
    header: "Received",
    value: (row) => row.receive_date ?? "",
    render: (row) => shortDate(row.receive_date),
  },
  { key: "status", header: "Status", render: (row) => <StatusBadge value={row.status} /> },
]

export function CommercialDashboardPage() {
  const pipeline = useGetPaymentPipelineQuery(undefined)
  const credits = useGetLettersOfCreditQuery(undefined)
  const payments = useGetPaymentsQuery({ outstandingOnly: true })
  const receipts = useGetGoodsReceiptsQuery(undefined)

  const owed = useMemo(
    () => (pipeline.data ?? []).filter((row) => row.outstanding > 0.001),
    [pipeline.data]
  )

  const expiring = useMemo(
    () =>
      (credits.data ?? []).filter((credit) =>
        ["Expiring Soon", "Expired"].includes(credit.expiry_flag)
      ),
    [credits.data]
  )

  if (pipeline.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Commercial" />
        <LoadingState />
      </div>
    )
  }

  if (pipeline.error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Commercial" />
        <EmptyState
          title="Commercial could not be read"
          description={messageOf(pipeline.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const openCredits = (credits.data ?? []).filter((credit) =>
    ["Issued", "Amended", "Partially Utilised"].includes(credit.status)
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Commercial"
        actions={
          <Button asChild variant="outline">
            <Link to="/commercial/payments">
              Payments
              <ArrowRight />
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Invoices still owed"
          value={String(owed.length)}
          tone={owed.length > 0 ? "warning" : "default"}
          icon={Banknote}
        />
        <MetricCard
          label="Instalments waiting to be released"
          value={String((payments.data ?? []).length)}
          icon={Banknote}
        />
        <MetricCard
          label="Credits open"
          value={String(openCredits.length)}
          icon={FileSignature}
        />
        <MetricCard
          label="Credits expiring or expired"
          value={String(expiring.length)}
          tone={expiring.length > 0 ? "danger" : "success"}
          icon={FileSignature}
        />
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Banknote className="size-4" />
            What is owed
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/commercial/payments">All payments</Link>
          </Button>
        </div>

        {owed.length === 0 ? (
          <EmptyState
            title="Nothing is owed"
            description="Every approved invoice has been paid in full, or has an instalment planned for the rest."
          />
        ) : (
          <DataTable
            columns={pipelineColumns}
            data={owed.slice(0, 8)}
            emptyMessage="Nothing is owed."
          />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <FileSignature className="size-4" />
            Credits running out of time
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/commercial/letters-of-credit">All credits</Link>
          </Button>
        </div>

        {expiring.length === 0 ? (
          <EmptyState
            title="No credit is close to expiry"
            description="A credit appears here three weeks before it expires. Shipping after the latest shipment date is a discrepancy the bank can refuse to pay on."
          />
        ) : (
          <DataTable
            columns={creditColumns}
            data={expiring}
            emptyMessage="No credit is close to expiry."
          />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Truck className="size-4" />
            Lately arrived
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/commercial/goods-receipts">All receipts</Link>
          </Button>
        </div>

        {(receipts.data ?? []).length === 0 ? (
          <EmptyState
            title="Nothing has been received"
            description="A delivery against an approved invoice is booked here, and its accepted quantity becomes stock."
          />
        ) : (
          <DataTable
            columns={receiptColumns}
            data={(receipts.data ?? []).slice(0, 8)}
            emptyMessage="Nothing has been received."
          />
        )}
      </section>
    </div>
  )
}
