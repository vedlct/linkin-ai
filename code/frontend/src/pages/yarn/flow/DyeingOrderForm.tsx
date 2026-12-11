import { Plus, Send, X } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"

import {
  card,
  cellField,
  chip,
  errorText,
  field,
  kg,
  label,
  num,
  td,
  th,
  tone,
  today,
  useGetYarnPiOrdersQuery,
  usePlaceDyeingOrderMutation,
  type Requirement,
} from "./yarn-flow-api"

/**
 * Stages 3 and 4 on one form.
 *
 * Stage 3: for each order, Total Required Yarn = Design's sample consumption ×
 * the confirmed order quantity, style-, composition- and colour-wise, colour
 * ways from the PO. Stage 4: the merchandiser sources the yarn from a vendor
 * and places the dyeing order against that requirement.
 */

type Group = Requirement & { qty: string[] }

const blockedText: Record<NonNullable<Requirement["blocked"]>, string> = {
  not_confirmed: "The buyer has not confirmed the order quantity yet.",
  no_consumption: "Design has not returned the sample consumption yet.",
  no_breakdown: "Save the combo quantities for this PO in Consumption sheets first.",
  no_yarn: "Design's consumption sheet has no yarn line.",
}

export function DyeingOrderForm({ onDone }: { onDone?: () => void }) {
  const orders = useGetYarnPiOrdersQuery()
  const [place, placing] = usePlaceDyeingOrderMutation()

  const [head, setHead] = useState({ do_no: "", do_date: today(), supplier: "", remarks: "" })
  const [groups, setGroups] = useState<Group[]>([])
  const [poText, setPoText] = useState("")
  const [adding, setAdding] = useState(false)

  const addOrder = async () => {
    const text = poText.trim()
    if (!text || !orders.data) return
    const order = orders.data.orders.find((o) => o.po_no.toLowerCase() === text.toLowerCase())
    if (!order) return toast.error(`${text} is not an order in the system.`)
    if (groups.some((g) => g.po_id === order.id)) return toast.error(`${order.po_no} is already on this dyeing order.`)
    setAdding(true)
    try {
      const need = (await api.get(`/merchandise/yarn/requirement/${order.id}`)).data.data as Requirement
      setGroups((all) => [
        ...all,
        { ...need, qty: need.lines.map((l) => (l.required_qty === null ? "" : String(Math.max(+(l.required_qty - l.ordered_qty).toFixed(3), 0) || ""))) },
      ])
      setPoText("")
    } catch {
      toast.error(`The requirement for ${order.po_no} could not be read.`)
    } finally {
      setAdding(false)
    }
  }

  const setQty = (poId: number, index: number, value: string) =>
    setGroups((all) => all.map((g) => (g.po_id === poId ? { ...g, qty: g.qty.map((q, i) => (i === index ? value : q)) } : g)))

  const picked = groups.flatMap((g) =>
    g.blocked ? [] : g.lines.map((l, i) => ({ g, l, qty: Number(g.qty[i]) })).filter((x) => x.qty > 0 && x.l.required_qty !== null)
  )
  const totalRequired = groups.flatMap((g) => (g.blocked ? [] : g.lines)).reduce((t, l) => t + (l.required_qty ?? 0), 0)
  const totalOrdered = picked.reduce((t, x) => t + x.qty, 0)

  const send = async () => {
    if (!head.supplier.trim() || !head.do_no.trim()) return toast.error("Enter the vendor and the dyeing order No.")
    if (!picked.length) return toast.error("Give the qty to order against at least one requirement line.")
    const result = await place({
      do_no: head.do_no.trim(),
      do_date: head.do_date,
      supplier: head.supplier.trim(),
      ...(head.remarks.trim() ? { remarks: head.remarks.trim() } : {}),
      lines: picked.map((x) => ({ po_id: x.g.po_id, composition: x.l.composition, colour: x.l.colour, order_qty: x.qty })),
    })
    if ("error" in result) return toast.error(errorText(result.error, "The dyeing order was not placed."))
    toast.success(`Dyeing order ${result.data.do_no} placed with ${head.supplier.trim()}. Hand over the PI when the vendor issues it.`)
    setHead((h) => ({ ...h, do_no: "", remarks: "" }))
    setGroups([])
    onDone?.()
  }

  return (
    <div className={cn(card, "divide-y divide-border")}>
      <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="lg:col-span-2">
          <label className={label} htmlFor="do-supplier">Vendor</label>
          <input id="do-supplier" list="do-suppliers" className={field} value={head.supplier} onChange={(e) => setHead({ ...head, supplier: e.target.value })} placeholder="Who the yarn is sourced from" />
        </div>
        <div>
          <label className={label} htmlFor="do-no">Dyeing order No</label>
          <input id="do-no" className={field} value={head.do_no} onChange={(e) => setHead({ ...head, do_no: e.target.value })} />
        </div>
        <div>
          <label className={label} htmlFor="do-date">Date</label>
          <input id="do-date" type="date" className={field} value={head.do_date} onChange={(e) => setHead({ ...head, do_date: e.target.value })} />
        </div>
      </div>

      <div className="space-y-4 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="w-full sm:max-w-md">
            <label className={label} htmlFor="do-po">Add an order</label>
            <input
              id="do-po"
              list="do-orders"
              className={field}
              value={poText}
              onChange={(e) => setPoText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  void addOrder()
                }
              }}
              placeholder="Type the PO number"
            />
          </div>
          <Button type="button" variant="outline" disabled={adding || !poText.trim() || !orders.data} onClick={() => void addOrder()}>
            <Plus className="size-4" /> {adding ? "Reading…" : orders.data ? "Add order" : "Loading orders…"}
          </Button>
          <p className="text-xs text-muted-foreground sm:pb-2.5">Requirements use the saved PO breakdown for combo sheets and the confirmed order quantity for other sheets.</p>
        </div>

        {groups.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">No order added yet. One dyeing order can cover several orders.</p>
        ) : (
          groups.map((g) => (
            <div key={g.po_id} className="overflow-hidden rounded-xl border border-border">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-muted/60 px-3 py-2 text-sm">
                <span className="font-semibold">{g.po_no}</span>
                <span className="text-muted-foreground">{[g.style, g.buyer].filter(Boolean).join(" · ")} · {g.calculation_qty == null ? `confirmed ${kg(g.confirmed_qty)} pcs` : `breakdown ${kg(g.calculation_qty)} pcs`}</span>
                {g.design ? <span className={cn(chip, g.design === "Approved" ? tone.emerald : g.design === "Submitted" ? tone.sky : tone.slate)}>Design consumption · {g.design}</span> : null}
                <button type="button" aria-label={`Remove ${g.po_no}`} className="ml-auto grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-background" onClick={() => setGroups((all) => all.filter((x) => x.po_id !== g.po_id))}>
                  <X className="size-4" />
                </button>
              </div>
              {g.blocked ? (
                <p className="px-3 py-3 text-sm text-amber-800 dark:text-amber-200">
                  {blockedText[g.blocked]}{" "}
                  {g.blocked !== "not_confirmed" ? <Link className="underline" to="/merchandise/consumption">Consumption sheets</Link> : null}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-sm">
                    <thead>
                      <tr className="border-b border-border">
                        <th className={th}>Composition</th>
                        <th className={th}>Colour</th>
                        <th className={cn(th, "text-right")}>{g.calculation_qty == null ? "Sample cons./pc" : "Gross cons./pc"}</th>
                        <th className={cn(th, "text-right")}>{g.calculation_qty == null ? "Confirmed pcs" : "Breakdown pcs"}</th>
                        <th className={cn(th, "text-right")}>Required (KG)</th>
                        <th className={cn(th, "text-right")}>Already ordered</th>
                        <th className={cn(th, "text-right")}>Order now (KG)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.lines.map((l, i) => (
                        <tr key={i} className="border-b border-border/60 last:border-0">
                          <td className={td}>{l.composition}</td>
                          <td className={td}>{l.colour || "—"}</td>
                          <td className={num}>{kg(l.sample_consumption)} {l.unit}</td>
                          <td className={num}>{kg(l.confirmed_qty)}</td>
                          <td className={cn(num, "font-semibold")}>{l.required_qty === null ? <span title={`${l.unit} cannot be turned into KG`}>—</span> : kg(l.required_qty)}</td>
                          <td className={cn(num, "text-muted-foreground")}>{l.ordered_qty ? kg(l.ordered_qty) : "—"}</td>
                          <td className={cn(td, "w-36")}>
                            <input
                              aria-label={`${g.po_no} ${l.colour} order qty`}
                              inputMode="decimal"
                              disabled={l.required_qty === null}
                              className={cn(cellField, "text-right tabular-nums")}
                              value={g.qty[i]}
                              onChange={(e) => setQty(g.po_id, i, e.target.value)}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <input aria-label="Remarks" className={cn(field, "sm:max-w-md")} value={head.remarks} onChange={(e) => setHead({ ...head, remarks: e.target.value })} placeholder="Remarks (optional)" />
        <div className="flex items-center gap-4">
          {groups.length ? (
            <span className="text-sm text-muted-foreground tabular-nums">
              Required <b className="text-foreground">{kg(totalRequired)}</b> · Ordering <b className="text-foreground">{kg(totalOrdered)}</b> KG
            </span>
          ) : null}
          <Button type="button" disabled={placing.isLoading} onClick={() => void send()}>
            <Send className="size-4" /> {placing.isLoading ? "Placing…" : "Place dyeing order"}
          </Button>
        </div>
      </div>

      <datalist id="do-suppliers">{(orders.data?.suppliers ?? []).map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="do-orders">
        {(orders.data?.orders ?? []).map((o) => (
          <option key={o.id} value={o.po_no}>{[o.style, o.buyer, o.mine ? "mine" : ""].filter(Boolean).join(" · ")}</option>
        ))}
      </datalist>
    </div>
  )
}
