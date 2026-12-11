import { ArrowUpFromLine, Ban, Plus, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCreateYarnIssueMutation,
  useGetIssuableLotsQuery,
  useGetMerchandiseOrdersQuery,
  useGetReferenceDataQuery,
  useGetYarnIssuesQuery,
  type IssuableLot,
  type YarnIssue,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, kg, messageOf, shadeTone, shortDate } from "./yarn-format"

/**
 * Yarn leaving the store for the knitting floor.
 *
 * Each line is posted to the stock ledger as the note is saved, so the balance
 * follows the movements rather than the paper. A line with no movement behind
 * it would be yarn the note says has gone and the store says is still there.
 *
 * Shade gates this screen. A lot whose swatch came back rejected is shown but
 * cannot be picked, and the server refuses it too — the rule lives there, not
 * in this form, so it holds for every route into the data. A lot with no card
 * at all is a different answer from a card that says no, and the list says
 * which it is: trial quantities are issued before any swatch exists, and
 * refusing those would stop the work the card is meant to protect.
 */

type IssueLine = {
  stock_item_id: number
  lot_no: string | null
  material_name: string | null
  qty_available: number
  issued_qty: string
}

export function YarnIssuePage() {
  const issues = useGetYarnIssuesQuery(undefined)
  const lots = useGetIssuableLotsQuery(undefined)
  const orders = useGetMerchandiseOrdersQuery(undefined)
  const reference = useGetReferenceDataQuery("floor_locations")

  const [create, creating] = useCreateYarnIssueMutation()
  const [formShown, setFormShown] = useState(false)
  const [lines, setLines] = useState<IssueLine[]>([])

  const header = useForm<{
    po_id: string
    to_location_id: string
    issue_date: string
    received_by_name: string
    remarks: string
  }>({
    defaultValues: {
      po_id: "",
      to_location_id: "",
      issue_date: new Date().toISOString().slice(0, 10),
      received_by_name: "",
      remarks: "",
    },
  })

  const rows = useMemo(() => issues.data ?? [], [issues.data])
  const availableLots = useMemo(() => lots.data ?? [], [lots.data])
  const floors = useMemo(() => reference.data?.floor_locations ?? [], [reference.data])

  const totals = useMemo(
    () => ({
      notes: rows.length,
      issued: rows.reduce((sum, row) => sum + row.total_qty, 0),
      free: availableLots
        .filter((lot) => lot.issuable)
        .reduce((sum, lot) => sum + lot.qty_available, 0),
      blocked: availableLots.filter((lot) => !lot.issuable).length,
    }),
    [availableLots, rows]
  )

  const columns: DataTableColumn<YarnIssue>[] = [
    {
      key: "issue_no",
      header: "Note",
      value: (row) => row.issue_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.issue_no}</p>
          <p className="text-xs text-muted-foreground">{row.po_number ?? dash}</p>
        </div>
      ),
    },
    {
      key: "issue_date",
      header: "Issued",
      value: (row) => row.issue_date ?? "",
      render: (row) => shortDate(row.issue_date),
    },
    { key: "to_location", header: "To", render: (row) => row.to_location ?? dash },
    {
      key: "lines",
      header: "Lots",
      sortable: false,
      render: (row) => (
        <div className="space-y-0.5">
          {row.lines.map((line) => (
            <p key={line.id} className="text-xs">
              <span className="font-medium">{line.lot_no ?? dash}</span> ·{" "}
              {kg(line.issued_qty)}
              {line.material ? (
                <span className="text-muted-foreground"> · {line.material}</span>
              ) : null}
            </p>
          ))}
        </div>
      ),
    },
    {
      key: "total_qty",
      header: "Total",
      className: "text-right",
      value: (row) => row.total_qty,
      render: (row) => <span className="font-medium tabular-nums">{kg(row.total_qty)}</span>,
    },
    {
      key: "received_by_name",
      header: "Taken by",
      render: (row) => (
        <div>
          <p>{row.received_by_name ?? dash}</p>
          <p className="text-xs text-muted-foreground">{row.issued_by ?? ""}</p>
        </div>
      ),
    },
  ]

  if (issues.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Issue to the floor" />
        <LoadingState />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Issue to the floor"
        description="Yarn leaving the store. Each lot is posted to the ledger as the note is saved."
        actions={
          <Button
            type="button"
            onClick={() => {
              header.reset({
                po_id: "",
                to_location_id: floors[0] ? String(floors[0].id) : "",
                issue_date: new Date().toISOString().slice(0, 10),
                received_by_name: "",
                remarks: "",
              })
              setLines([])
              setFormShown(true)
            }}
          >
            <ArrowUpFromLine />
            Issue yarn
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Notes" value={String(totals.notes)} />
        <MetricCard label="Issued" value={kg(totals.issued)} />
        <MetricCard label="Free to issue" value={kg(totals.free)} tone="success" />
        <MetricCard
          label="Held by shade"
          value={String(totals.blocked)}
          icon={Ban}
          tone={totals.blocked > 0 ? "warning" : "default"}
        />
      </div>

      {issues.error ? (
        <EmptyState
          title="The notes could not be read"
          description={messageOf(issues.error, "The server did not answer.")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing has gone up yet"
          description="An issue note records the lots that left the store, and moves them on the ledger as it is saved."
        />
      ) : (
        <DataTable columns={columns} data={rows} searchPlaceholder="Search by PO or note" />
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          What is in the store, and whether its shade is clear
        </h2>
        {availableLots.length === 0 ? (
          <EmptyState
            title="No lot has stock against it"
            description="A lot appears once it has been inspected and accepted."
          />
        ) : (
          <div className="overflow-x-auto rounded-[2rem] border border-border/70 bg-card">
            <table className="w-full min-w-[38rem] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border/60">
                  <th className="p-3">Lot</th>
                  <th className="p-3">Yarn</th>
                  <th className="p-3">Where</th>
                  <th className="p-3 text-right">Free</th>
                  <th className="p-3">Shade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {availableLots.map((lot) => (
                  <tr key={lot.stock_item_id} className={cn(!lot.issuable && "opacity-70")}>
                    <td className="p-3 font-medium">{lot.lot_no ?? dash}</td>
                    <td className="p-3">
                      <p>{lot.material_name ?? dash}</p>
                      <p className="text-xs text-muted-foreground">{lot.material_code ?? ""}</p>
                    </td>
                    <td className="p-3">{lot.location_code ?? dash}</td>
                    <td className="p-3 text-right tabular-nums">{kg(lot.qty_available)}</td>
                    <td className="p-3">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
                          shadeTone[lot.shade] ?? shadeTone["No Card"]
                        )}
                      >
                        {lot.shade}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {formShown ? (
        <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/45 px-4 py-10">
          <form
            className="w-full max-w-3xl space-y-5 rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl"
            onSubmit={header.handleSubmit(async (values) => {
              if (lines.length === 0) {
                toast.error("Name at least one lot — a note with no lines has issued nothing.")
                return
              }

              const result = await create({
                lines: lines.map((line) => ({
                  stock_item_id: line.stock_item_id,
                  issued_qty: Number(line.issued_qty),
                })),
                to_location_id: Number(values.to_location_id),
                ...(values.po_id ? { po_id: Number(values.po_id) } : {}),
                ...(values.issue_date ? { issue_date: values.issue_date } : {}),
                ...(values.received_by_name ? { received_by_name: values.received_by_name } : {}),
                ...(values.remarks ? { remarks: values.remarks } : {}),
              })

              if ("error" in result && result.error) {
                toast.error(messageOf(result.error, "Nothing was issued."))
                return
              }

              toast.success("Issued. The store balance has moved with it.")
              setFormShown(false)
            })}
          >
            <div>
              <h2 className="text-lg font-semibold">Issue yarn to the floor</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Only lots whose shade is clear can be picked. The whole note is checked before any
                of it moves.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="to_location_id" className="text-sm font-medium">Going to</label>
                <select
                  id="to_location_id"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  {...header.register("to_location_id", { required: true })}
                  required
                >
                  {floors.map((floor) => (
                    <option key={floor.id} value={floor.id}>
                      {floor.name ?? floor.code}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="po_id" className="text-sm font-medium">Against which order</label>
                <select
                  id="po_id"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  {...header.register("po_id")}
                >
                  <option value="">Taken from the lot</option>
                  {(orders.data ?? []).map((order) => (
                    <option key={order.id} value={order.id}>
                      {order.poNumber} · {order.style}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="issue_date" className="text-sm font-medium">Issued on</label>
                <input id="issue_date" type="date" {...header.register("issue_date")}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="received_by_name" className="text-sm font-medium">Taken by</label>
                <input
                  id="received_by_name"
                  placeholder="Name on the floor"
                  {...header.register("received_by_name")}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Lots leaving
              </h3>

              {lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing picked yet.</p>
              ) : (
                <div className="space-y-2">
                  {lines.map((line, index) => (
                    <div
                      key={line.stock_item_id}
                      className="grid items-center gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[1.6fr_0.9fr_0.9fr_auto]"
                    >
                      <div>
                        <p className="text-sm font-medium">{line.lot_no ?? dash}</p>
                        <p className="text-xs text-muted-foreground">{line.material_name ?? ""}</p>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {kg(line.qty_available)} free
                      </p>
                      <input
                        type="number"
                        step="any"
                        aria-label="Quantity issued"
                        value={line.issued_qty}
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index
                                ? { ...row, issued_qty: event.target.value }
                                : row
                            )
                          )
                        }
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Take this lot off the note"
                        onClick={() =>
                          setLines((current) =>
                            current.filter((_, rowIndex) => rowIndex !== index)
                          )
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-2xl border border-dashed border-border/70 p-3">
                <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
                  Pick a lot
                </p>
                <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                  {availableLots
                    .filter((lot) => !lines.some((line) => line.stock_item_id === lot.stock_item_id))
                    .map((lot) => (
                      <LotButton
                        key={lot.stock_item_id}
                        lot={lot}
                        onPick={() =>
                          setLines((current) => [
                            ...current,
                            {
                              stock_item_id: lot.stock_item_id,
                              lot_no: lot.lot_no,
                              material_name: lot.material_name,
                              qty_available: lot.qty_available,
                              issued_qty: String(lot.qty_available),
                            },
                          ])
                        }
                      />
                    ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="remarks" className="text-sm font-medium">Note</label>
              <input id="remarks" {...header.register("remarks")}
                    className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
                  />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setFormShown(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating.isLoading}>
                {creating.isLoading ? "Issuing…" : "Issue it"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}

function LotButton({ lot, onPick }: { lot: IssuableLot; onPick: () => void }) {
  return (
    <button
      type="button"
      disabled={!lot.issuable}
      onClick={onPick}
      title={
        lot.issuable
          ? undefined
          : `This lot's shade is ${lot.shade} — bulk knitting does not start before the card comes back approved.`
      }
      className={cn(
        "flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition",
        lot.issuable
          ? "hover:bg-secondary"
          : "cursor-not-allowed text-muted-foreground opacity-60"
      )}
    >
      <span className="flex items-center gap-2">
        {lot.issuable ? <Plus className="size-3.5" /> : <Ban className="size-3.5" />}
        <span>
          <span className="font-medium">{lot.lot_no ?? dash}</span>
          <span className="text-muted-foreground"> · {lot.material_name ?? ""}</span>
        </span>
      </span>
      <span className="flex items-center gap-2">
        <span className="tabular-nums">{kg(lot.qty_available)}</span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[11px] font-semibold",
            shadeTone[lot.shade] ?? shadeTone["No Card"]
          )}
        >
          {lot.shade}
        </span>
      </span>
    </button>
  )
}
