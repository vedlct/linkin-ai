import { ChevronDown, ChevronRight, Paperclip } from "lucide-react"
import { toast } from "sonner"
import { Fragment, useState, type ReactNode } from "react"

import { EmptyState } from "@/components/shared/empty-state"
import { cn } from "@/lib/utils"

import { card, chip, day, kg, num, openPiFile, piTone, td, th, type Door, type Pi } from "./yarn-flow-api"

/**
 * PIs as handed over, one row each, opening onto their lines, with the
 * quantities the workflow keeps apart: PI qty, received, QC accepted, QC
 * rejected and outstanding (PI qty − total received). Each line also carries
 * what the merchandiser sent with it: buyer, order qty, consumption and the
 * requirement; the PI carries its expected delivery date and file.
 */
export function PiList({ pis, loading, actions, showMerchandiser = true, door = "yarn" }: { pis: Pi[]; loading?: boolean; actions?: (pi: Pi) => ReactNode; showMerchandiser?: boolean; door?: Door }) {
  const [open, setOpen] = useState<Record<number, boolean>>({})

  if (!pis.length) {
    return <EmptyState title={loading ? "Loading…" : "No PI here"} description="A PI appears here once it has been handed over." />
  }

  const cols = 9 + (showMerchandiser ? 1 : 0) + (actions ? 1 : 0)

  return (
    <div className={cn(card, "overflow-x-auto")}>
      <table className="w-full min-w-[1040px] text-sm">
        <thead className="border-b border-border">
          <tr>
            <th className={cn(th, "w-8")}><span className="sr-only">Open</span></th>
            <th className={th}>PI</th>
            <th className={th}>Vendor</th>
            {showMerchandiser ? <th className={th}>Merchandiser</th> : null}
            <th className={th}>Orders</th>
            {["PI Qty", "Received", "Accepted", "Outstanding"].map((h) => (
              <th key={h} className={cn(th, "text-right")}>{h}</th>
            ))}
            <th className={th}>Status</th>
            {actions ? <th className={th}><span className="sr-only">Actions</span></th> : null}
          </tr>
        </thead>
        <tbody>
          {pis.map((pi) => {
            const isOpen = Boolean(open[pi.id])
            const orders = [...new Set(pi.lines.map((l) => l.po_no))]
            return (
              <Fragment key={pi.id}>
                <tr className={cn("border-b border-border/60", isOpen && "bg-muted/40")}>
                  <td className={td}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? "Hide" : "Show"} the lines of ${pi.pi_no}`}
                      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"
                      onClick={() => setOpen((all) => ({ ...all, [pi.id]: !isOpen }))}
                    >
                      {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    </button>
                  </td>
                  <td className={td}>
                    <span className="font-semibold whitespace-nowrap">{pi.pi_no}</span>
                    <span className="block text-xs whitespace-nowrap text-muted-foreground">{day(pi.pi_date)}</span>
                    {pi.expected_date ? (
                      <span className="block text-xs whitespace-nowrap text-amber-700 dark:text-amber-300">Expected {day(pi.expected_date)}</span>
                    ) : null}
                    {pi.has_file ? (
                      <button
                        type="button"
                        className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        title={pi.file_name ?? "PI file"}
                        onClick={() => void openPiFile(door, pi.id).catch(() => toast.error("The PI file could not be opened."))}
                      >
                        <Paperclip className="size-3" /> PI file
                      </button>
                    ) : null}
                  </td>
                  <td className={td}>{pi.supplier}</td>
                  {showMerchandiser ? <td className={td}>{pi.merchandiser ?? "—"}</td> : null}
                  <td className={cn(td, "max-w-56")}>
                    <span className="line-clamp-2" title={orders.join(", ")}>{orders.join(", ")}</span>
                    <span className="block text-xs text-muted-foreground">{pi.lines.length} line{pi.lines.length === 1 ? "" : "s"}</span>
                  </td>
                  <td className={num}>{kg(pi.pi_qty)}</td>
                  <td className={num}>{kg(pi.received)}</td>
                  <td className={cn(num, "font-semibold")}>{kg(pi.accepted)}</td>
                  <td className={num}>{kg(pi.outstanding)}</td>
                  <td className={td}>
                    <span className={cn(chip, piTone[pi.state])}>{pi.state}</span>
                    <span className="mt-0.5 block text-[11px] whitespace-nowrap text-muted-foreground">
                      {pi.recorded_at ? `Recorded ${day(pi.recorded_at)}${pi.recorded_by ? ` · ${pi.recorded_by}` : ""}` : `Handed over ${day(pi.handed_over_at)}`}
                    </span>
                  </td>
                  {actions ? <td className={td}><div className="flex justify-end gap-1.5 whitespace-nowrap">{actions(pi)}</div></td> : null}
                </tr>
                {isOpen ? (
                  <tr className="border-b border-border bg-muted/20">
                    <td colSpan={cols} className="px-3 pt-1 pb-3">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border/60">
                            {["PO", "Buyer", "Style", "Composition", "Colour", "Dyeing order"].map((h) => (
                              <th key={h} className={th}>{h}</th>
                            ))}
                            {["Order qty (pcs)", "Consumption", "Required", "PI Qty", "Received", "Accepted", "Rejected", "Outstanding"].map((h) => (
                              <th key={h} className={cn(th, "text-right")}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {pi.lines.map((l) => (
                            <tr key={l.id} className="border-b border-border/40 last:border-0">
                              <td className={cn(td, "whitespace-nowrap")}>{l.po_no}</td>
                              <td className={td}>{l.buyer || "—"}</td>
                              <td className={td}>{l.style}</td>
                              <td className={td}>{l.composition}</td>
                              <td className={td}>{l.colour || "—"}</td>
                              <td className={cn(td, "whitespace-nowrap")}>{l.do_no}</td>
                              <td className={num}>{l.order_qty ? l.order_qty.toLocaleString() : "—"}</td>
                              <td className={cn(num, "whitespace-nowrap")}>{l.sample_consumption ? `${l.sample_consumption} ${l.unit}` : "—"}</td>
                              <td className={num}>{kg(l.required_qty)}</td>
                              <td className={num}>{kg(l.pi_qty)}</td>
                              <td className={num}>{kg(l.received)}</td>
                              <td className={num}>{kg(l.accepted)}</td>
                              <td className={num}>{kg(l.rejected)}</td>
                              <td className={num}>{kg(l.outstanding)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {pi.remarks ? <p className="mt-2 text-xs text-muted-foreground">Remarks: {pi.remarks}</p> : null}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
