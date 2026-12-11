import { Send } from "lucide-react"
import { Fragment, useMemo, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import { card, cellField, errorText, field, kg, label, num, td, th, today, useGetYarnDyeingOrdersQuery, useHandOverPiMutation } from "./yarn-flow-api"

/**
 * Stage 5: the vendor processes the dyeing order and issues the PI to the
 * merchandiser, who hands it to the yarn controller — PO No, Style No,
 * composition, colour, vendor, PI No and PI qty. The lines come from that
 * vendor's dyeing orders. With it go the expected delivery date, the PI file,
 * and — from the dyeing order — buyer, order qty, consumption and requirement.
 */
export function PiHandoverForm({ onDone }: { onDone?: () => void }) {
  const dos = useGetYarnDyeingOrdersQuery({})
  const [handOver, sending] = useHandOverPiMutation()

  const [head, setHead] = useState({ supplier: "", pi_no: "", pi_date: today(), expected_date: "", remarks: "" })
  const [file, setFile] = useState<File | null>(null)
  const [fileKey, setFileKey] = useState(0)
  const [qty, setQty] = useState<Record<number, string>>({})

  const all = useMemo(() => dos.data ?? [], [dos.data])
  const suppliers = useMemo(() => [...new Set(all.map((d) => d.supplier))].sort(), [all])
  const ofVendor = all.filter((d) => d.supplier === head.supplier)
  const lines = ofVendor.flatMap((d) => d.lines)
  const filled = lines.filter((l) => Number(qty[l.id]) > 0)
  const total = filled.reduce((t, l) => t + Number(qty[l.id]), 0)

  const send = async () => {
    if (!head.supplier) return toast.error("Choose the vendor who issued the PI.")
    if (!head.pi_no.trim()) return toast.error("Enter the PI No.")
    if (!filled.length) return toast.error("Give the PI qty against at least one dyeing order line.")
    const result = await handOver({
      pi_no: head.pi_no.trim(),
      ...(head.pi_date ? { pi_date: head.pi_date } : {}),
      ...(head.expected_date ? { expected_date: head.expected_date } : {}),
      file,
      supplier: head.supplier,
      ...(head.remarks.trim() ? { remarks: head.remarks.trim() } : {}),
      lines: filled.map((l) => ({ do_line_id: l.id, pi_qty: Number(qty[l.id]) })),
    })
    if ("error" in result) return toast.error(errorText(result.error, "The PI was not sent."))
    toast.success(`PI ${result.data.pi_no} sent to the yarn controller.`)
    setHead((h) => ({ ...h, pi_no: "", expected_date: "", remarks: "" }))
    setFile(null)
    setFileKey((k) => k + 1)
    setQty({})
    onDone?.()
  }

  return (
    <div className={cn(card, "divide-y divide-border")}>
      <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <label className={label} htmlFor="pi-supplier">Vendor</label>
          <select id="pi-supplier" className={field} value={head.supplier} onChange={(e) => { setHead({ ...head, supplier: e.target.value }); setQty({}) }}>
            <option value="">{suppliers.length ? "Who issued the PI…" : "Place a dyeing order first"}</option>
            {suppliers.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="pi-no">PI No</label>
          <input id="pi-no" className={field} value={head.pi_no} onChange={(e) => setHead({ ...head, pi_no: e.target.value })} />
        </div>
        <div>
          <label className={label} htmlFor="pi-date">PI Date</label>
          <input id="pi-date" type="date" className={field} value={head.pi_date} onChange={(e) => setHead({ ...head, pi_date: e.target.value })} />
        </div>
        <div>
          <label className={label} htmlFor="pi-expected">Expected delivery</label>
          <input id="pi-expected" type="date" className={field} value={head.expected_date} onChange={(e) => setHead({ ...head, expected_date: e.target.value })} />
        </div>
        <div>
          <label className={label} htmlFor="pi-file">PI file</label>
          <input key={fileKey} id="pi-file" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.doc,.docx" className={cn(field, "py-1.5 text-xs file:mr-2 file:rounded-md file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>
      </div>

      <div className="p-4">
        {!head.supplier ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Choose the vendor to see the dyeing orders placed with them.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[1150px] text-sm">
              <thead className="border-b border-border">
                <tr>
                  {["PO", "Buyer", "Style", "Composition", "Colour"].map((h) => <th key={h} className={th}>{h}</th>)}
                  {["Order qty (pcs)", "Consumption", "Required", "Ordered", "On PIs so far"].map((h) => <th key={h} className={cn(th, "text-right")}>{h}</th>)}
                  <th className={cn(th, "text-right")}>PI Qty (KG)</th>
                </tr>
              </thead>
              <tbody>
                {ofVendor.map((d) => (
                  <Fragment key={d.id}>
                    <tr className="bg-muted/60">
                      <td colSpan={11} className="px-3 py-1.5 text-xs font-semibold">Dyeing order {d.do_no}</td>
                    </tr>
                    {d.lines.map((l) => (
                      <tr key={l.id} className={cn("border-b border-border/60", Number(qty[l.id]) > 0 && "bg-sky-50/60 dark:bg-sky-400/5")}>
                        <td className={cn(td, "whitespace-nowrap")}>{l.po_no}</td>
                        <td className={td}>{l.buyer || "—"}</td>
                        <td className={td}>{l.style}</td>
                        <td className={td}>{l.composition}</td>
                        <td className={td}>{l.colour || "—"}</td>
                        <td className={num}>{l.confirmed_qty ? l.confirmed_qty.toLocaleString() : "—"}</td>
                        <td className={cn(num, "whitespace-nowrap")}>{l.sample_consumption ? `${l.sample_consumption} ${l.unit}` : "—"}</td>
                        <td className={num}>{kg(l.required_qty)}</td>
                        <td className={num}>{kg(l.order_qty)}</td>
                        <td className={cn(num, "text-muted-foreground")}>{l.pi_qty ? kg(l.pi_qty) : "—"}</td>
                        <td className={cn(td, "w-36")}>
                          <input aria-label={`${d.do_no} ${l.po_no} ${l.colour} PI qty`} inputMode="decimal" className={cn(cellField, "text-right tabular-nums")} value={qty[l.id] ?? ""} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} />
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <input aria-label="Remarks" className={cn(field, "sm:max-w-md")} value={head.remarks} onChange={(e) => setHead({ ...head, remarks: e.target.value })} placeholder="Remarks for the yarn controller (optional)" />
        <div className="flex items-center gap-4">
          {filled.length ? (
            <span className="text-sm text-muted-foreground tabular-nums">
              {filled.length} line{filled.length === 1 ? "" : "s"} · PI <b className="text-foreground">{kg(total)}</b> KG
            </span>
          ) : null}
          <Button type="button" disabled={sending.isLoading} onClick={() => void send()}>
            <Send className="size-4" /> {sending.isLoading ? "Sending…" : "Send to Yarn Controller"}
          </Button>
        </div>
      </div>
    </div>
  )
}
