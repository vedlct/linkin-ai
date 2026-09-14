import { FlaskConical, Plus, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { useFieldArray, useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCreateYarnTestReportMutation,
  useGetSupplierPerformanceQuery,
  useGetSwatchCardsQuery,
  useGetYarnBatchesQuery,
  useGetYarnTestReportsQuery,
  type YarnTestReport,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf, num, shortDate, testTone, text } from "./yarn-format"

/**
 * What the laboratory measured, and how each supplier has actually performed.
 *
 * A reading is a string, not a number: the lab reports "2/28" as readily as
 * "18.4" and "within shade band". Forcing every result into a decimal would
 * mean either losing half of them or inventing a column per test type.
 *
 * The overall verdict is the lab's judgement and is recorded rather than
 * derived. Every parameter can be inside tolerance and the lot still be held;
 * one can be marginally out and the lot passed with a note. Deriving the
 * verdict from the readings would throw that judgement away.
 */

type ParameterRow = {
  parameter_name: string
  measured_value: string
  tolerance_min: string
  tolerance_max: string
  result: "Pass" | "Fail"
}

type ReportForm = {
  batch_id: string
  swatch_id: string
  test_category: string
  overall_result: "Pass" | "Fail" | "Conditional Pass"
  tested_at: string
  remarks: string
  parameters: ParameterRow[]
}

const emptyParameter: ParameterRow = {
  parameter_name: "",
  measured_value: "",
  tolerance_min: "",
  tolerance_max: "",
  result: "Pass",
}

const emptyReport: ReportForm = {
  batch_id: "",
  swatch_id: "",
  test_category: "Yarn Physical",
  overall_result: "Pass",
  tested_at: new Date().toISOString().slice(0, 10),
  remarks: "",
  parameters: [{ ...emptyParameter }],
}

export function YarnTestReportsPage() {
  const reports = useGetYarnTestReportsQuery(undefined)
  const performance = useGetSupplierPerformanceQuery(undefined)
  const batches = useGetYarnBatchesQuery(undefined)
  const swatches = useGetSwatchCardsQuery(undefined)

  const [create, creating] = useCreateYarnTestReportMutation()
  const [formShown, setFormShown] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)

  const form = useForm<ReportForm>({ defaultValues: emptyReport })
  const parameters = useFieldArray({ control: form.control, name: "parameters" })

  const rows = useMemo(() => reports.data ?? [], [reports.data])
  const suppliers = useMemo(() => performance.data ?? [], [performance.data])

  const totals = useMemo(
    () => ({
      reports: rows.length,
      failed: rows.filter((row) => row.overall_result === "Fail").length,
      conditional: rows.filter((row) => row.overall_result === "Conditional Pass").length,
    }),
    [rows]
  )

  const columns: DataTableColumn<YarnTestReport>[] = [
    {
      key: "report_no",
      header: "Report",
      value: (row) => row.report_no ?? "",
      render: (row) => (
        <button
          type="button"
          className="text-left font-medium hover:underline"
          onClick={() => setExpanded(expanded === row.id ? null : row.id)}
        >
          {row.report_no ?? `#${row.id}`}
          <span className="block text-xs font-normal text-muted-foreground">
            {row.test_category}
          </span>
        </button>
      ),
    },
    {
      key: "batch_number",
      header: "Subject",
      render: (row) => (
        <div>
          <p>{row.batch_number ?? row.swatch_no ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.order_no ?? dash}</p>
        </div>
      ),
    },
    {
      key: "tested_at",
      header: "Tested",
      value: (row) => row.tested_at ?? "",
      render: (row) => (
        <div>
          <p>{shortDate(row.tested_at)}</p>
          <p className="text-xs text-muted-foreground">{row.tested_by ?? ""}</p>
        </div>
      ),
    },
    {
      key: "parameters",
      header: "Readings",
      className: "text-right",
      sortable: false,
      value: (row) => row.parameters?.length ?? 0,
      render: (row) => String(row.parameters?.length ?? 0),
    },
    {
      key: "overall_result",
      header: "Verdict",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            testTone[row.overall_result]
          )}
        >
          {row.overall_result}
        </span>
      ),
    },
  ]

  const expandedReport = rows.find((row) => row.id === expanded)

  if (reports.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Yarn test reports" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Yarn test reports"
        description="Laboratory readings against a lot or a swatch, and how each supplier has actually performed."
        actions={
          <div className="flex flex-wrap gap-2">
            <ReportExportButtons
              reportTitle="Supplier Performance"
              tables={[
                {
                  title: "Supplier Performance",
                  columns: [
                    "Supplier",
                    "Orders",
                    "Ordered",
                    "Received",
                    "On time",
                    "Late",
                    "Lots",
                    "Lots rejected",
                    "Reject %",
                    "Agreed lead time",
                    "Actual lead time",
                  ],
                  rows: suppliers.map((supplier) => [
                    text(supplier, "supplier_name"),
                    num(supplier, "total_orders"),
                    num(supplier, "total_ordered_qty"),
                    num(supplier, "total_received_qty"),
                    num(supplier, "on_time_orders"),
                    num(supplier, "late_orders"),
                    num(supplier, "total_batches"),
                    num(supplier, "rejected_batches"),
                    num(supplier, "batch_reject_pct"),
                    num(supplier, "agreed_lead_time_days"),
                    num(supplier, "actual_avg_lead_time_days"),
                  ]),
                },
              ]}
            />
            <Button
              type="button"
              onClick={() => {
                form.reset(emptyReport)
                setFormShown(true)
              }}
            >
              <Plus />
              Record a report
            </Button>
          </div>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <MetricCard label="Reports" value={String(totals.reports)} icon={FlaskConical} />
        <MetricCard
          label="Failed"
          value={String(totals.failed)}
          tone={totals.failed > 0 ? "danger" : "success"}
        />
        <MetricCard
          label="Passed with a note"
          value={String(totals.conditional)}
          tone={totals.conditional > 0 ? "warning" : "default"}
        />
      </div>

      {reports.error ? (
        <EmptyState
          title="The reports could not be read"
          description={messageOf(reports.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has been tested"
          description="A report records what the laboratory measured on a lot or a swatch, and the verdict the lab reached."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchPlaceholder="Search by report, lot or swatch" />
      )}

      {expandedReport?.parameters && expandedReport.parameters.length > 0 ? (
        <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {expandedReport.report_no ?? `#${expandedReport.id}`} — what was measured
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="pb-2">Parameter</th>
                  <th className="pb-2">Reading</th>
                  <th className="pb-2">Tolerance</th>
                  <th className="pb-2">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {expandedReport.parameters.map((parameter) => (
                  <tr key={parameter.id}>
                    <td className="py-2 font-medium">{parameter.parameter_name}</td>
                    <td className="py-2 tabular-nums">{parameter.measured_value}</td>
                    <td className="py-2 text-muted-foreground">
                      {parameter.tolerance_min === null && parameter.tolerance_max === null
                        ? dash
                        : `${parameter.tolerance_min ?? ""}–${parameter.tolerance_max ?? ""}`}
                    </td>
                    <td className="py-2">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
                          testTone[parameter.result]
                        )}
                      >
                        {parameter.result}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {expandedReport.remarks ? (
            <p className="text-sm text-muted-foreground">{expandedReport.remarks}</p>
          ) : null}
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Supplier performance
        </h2>
        {suppliers.length === 0 ? (
          <EmptyState
            title="No supplier has delivered yet"
            description="Lead times and rejection rates appear once lots have arrived and been inspected."
          />
        ) : (
          <div className="overflow-x-auto rounded-[2rem] border border-border/70 bg-card">
            <table className="w-full min-w-[46rem] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border/60">
                  <th className="p-3">Supplier</th>
                  <th className="p-3 text-right">Orders</th>
                  <th className="p-3 text-right">On time</th>
                  <th className="p-3 text-right">Late</th>
                  <th className="p-3 text-right">Lots</th>
                  <th className="p-3 text-right">Rejected</th>
                  <th className="p-3 text-right">Lead time agreed</th>
                  <th className="p-3 text-right">Lead time actual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {suppliers.map((supplier) => {
                  const rejectPct = num(supplier, "batch_reject_pct")
                  const agreed = num(supplier, "agreed_lead_time_days")
                  const actual = num(supplier, "actual_avg_lead_time_days")

                  return (
                    <tr key={text(supplier, "supplier_id")}>
                      <td className="p-3">
                        <p className="font-medium">{text(supplier, "supplier_name")}</p>
                        <p className="text-xs text-muted-foreground">
                          {text(supplier, "supplier_code")}
                        </p>
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        {num(supplier, "total_orders")}
                      </td>
                      <td className="p-3 text-right tabular-nums text-emerald-600">
                        {num(supplier, "on_time_orders")}
                      </td>
                      <td className="p-3 text-right tabular-nums text-rose-600">
                        {num(supplier, "late_orders") || dash}
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        {num(supplier, "total_batches")}
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        <span
                          className={cn(
                            rejectPct >= 5
                              ? "font-semibold text-rose-600"
                              : rejectPct >= 2
                                ? "text-amber-600"
                                : "text-muted-foreground"
                          )}
                        >
                          {num(supplier, "rejected_batches")} · {rejectPct.toFixed(1)}%
                        </span>
                      </td>
                      <td className="p-3 text-right tabular-nums text-muted-foreground">
                        {agreed ? `${agreed}d` : dash}
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        {actual ? (
                          <span
                            className={cn(
                              agreed > 0 && actual > agreed ? "font-semibold text-rose-600" : ""
                            )}
                          >
                            {actual.toFixed(0)}d
                          </span>
                        ) : (
                          dash
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {formShown ? (
        <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/45 px-4 py-10">
          <form
            className="w-full max-w-3xl space-y-5 rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl"
            onSubmit={form.handleSubmit(async (values) => {
              const result = await create({
                overall_result: values.overall_result,
                test_category: values.test_category,
                ...(values.batch_id ? { batch_id: Number(values.batch_id) } : {}),
                ...(values.swatch_id ? { swatch_id: Number(values.swatch_id) } : {}),
                ...(values.tested_at ? { tested_at: values.tested_at } : {}),
                ...(values.remarks ? { remarks: values.remarks } : {}),
                parameters: values.parameters
                  .filter((parameter) => parameter.parameter_name && parameter.measured_value)
                  .map((parameter) => ({
                    parameter_name: parameter.parameter_name,
                    measured_value: parameter.measured_value,
                    result: parameter.result,
                    ...(parameter.tolerance_min
                      ? { tolerance_min: Number(parameter.tolerance_min) }
                      : {}),
                    ...(parameter.tolerance_max
                      ? { tolerance_max: Number(parameter.tolerance_max) }
                      : {}),
                  })),
              })

              if ("error" in result && result.error) {
                toast.error(messageOf(result.error, "The report was not recorded."))
                return
              }

              toast.success("Recorded.")
              setFormShown(false)
            })}
          >
            <div>
              <h2 className="text-lg font-semibold">Record a test report</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                The readings go in with the report. A verdict with nothing behind it is an opinion.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="batch_id" className="text-sm font-medium">Lot</label>
                <select
                  id="batch_id"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  {...form.register("batch_id")}
                >
                  <option value="">{dash}</option>
                  {(batches.data ?? []).map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.batch_number} · {batch.item_name ?? ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="swatch_id" className="text-sm font-medium">Swatch</label>
                <select
                  id="swatch_id"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  {...form.register("swatch_id")}
                >
                  <option value="">{dash}</option>
                  {(swatches.data ?? []).map((swatch) => (
                    <option key={swatch.id} value={swatch.id}>
                      {swatch.swatch_no} · {swatch.colour ?? ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="test_category" className="text-sm font-medium">What was tested</label>
                <select
                  id="test_category"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  {...form.register("test_category")}
                >
                  {[
                    "Yarn Physical",
                    "Swatch Physical",
                    "Shade",
                    "Shrinkage",
                    "Other",
                  ].map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="overall_result" className="text-sm font-medium">The lab's verdict</label>
                <select
                  id="overall_result"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  {...form.register("overall_result")}
                >
                  <option value="Pass">Pass</option>
                  <option value="Conditional Pass">Conditional Pass</option>
                  <option value="Fail">Fail</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="tested_at" className="text-sm font-medium">Tested on</label>
                <input id="tested_at" type="date" {...form.register("tested_at")}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="remarks" className="text-sm font-medium">Note</label>
                <input id="remarks" {...form.register("remarks")}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  Readings
                </h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => parameters.append({ ...emptyParameter })}
                >
                  <Plus />
                  Add a reading
                </Button>
              </div>

              {parameters.fields.map((field, index) => (
                <div
                  key={field.id}
                  className="grid gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[1.4fr_1fr_0.7fr_0.7fr_0.8fr_auto]"
                >
                  <input
                    placeholder="Parameter"
                    aria-label="Parameter"
                    {...form.register(`parameters.${index}.parameter_name`)}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
                  <input
                    placeholder="Reading"
                    aria-label="Reading"
                    {...form.register(`parameters.${index}.measured_value`)}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
                  <input
                    placeholder="Min"
                    aria-label="Tolerance minimum"
                    type="number"
                    step="any"
                    {...form.register(`parameters.${index}.tolerance_min`)}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
                  <input
                    placeholder="Max"
                    aria-label="Tolerance maximum"
                    type="number"
                    step="any"
                    {...form.register(`parameters.${index}.tolerance_max`)}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
                  <select
                    aria-label="Result"
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                    {...form.register(`parameters.${index}.result`)}
                  >
                    <option value="Pass">Pass</option>
                    <option value="Fail">Fail</option>
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove this reading"
                    onClick={() => parameters.remove(index)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setFormShown(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating.isLoading}>
                {creating.isLoading ? "Recording…" : "Record it"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}
