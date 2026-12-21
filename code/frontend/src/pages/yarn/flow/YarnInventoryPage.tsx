import { Download, Search } from "lucide-react"
import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"
import { SharedYarnInventory } from "@/pages/design/SharedYarnInventory"

import { Segmented, YarnWork } from "./yarn-bits"
import { card, chip, day, field, kg, label, num, stageTone, td, th, useGetYarnDeliveriesQuery, useGetYarnLinesQuery } from "./yarn-flow-api"

/**
 * Stage 9: the Yarn Inventory record — PO, style, colour, composition,
 * vendor, PI, delivery ref, received, accepted, rejected, final inventory and
 * outstanding qty. Inventory is the QC-accepted qty the controller confirmed,
 * not the PI qty or the received qty (rule E). Outstanding stays visible.
 *
 * The merchandiser reads the same record from their own menu.
 */

type Tab = "record" | "due" | "handovers"

export function YarnInventoryPage({ merchandise = false }: { merchandise?: boolean }) {
  const { user } = useAuth()
  const door = merchandise ? "merchandise" : "yarn"
  const lines = useGetYarnLinesQuery({ door, all: true })
  const deliveries = useGetYarnDeliveriesQuery({ door, all: true })
  const [params, setParams] = useSearchParams()
  const selectedTab = params.get("tab")
  const tab: Tab = selectedTab === "due" ? "due" : merchandise && selectedTab !== "record" ? "handovers" : "record"

  const allLines = useMemo(() => lines.data ?? [], [lines.data])
  const lineById = useMemo(() => new Map(allLines.map((l) => [l.id, l])), [allLines])
  const merchandisers = useMemo(() => [...new Set(allLines.map((l) => l.merchandiser).filter((m): m is string => Boolean(m)))].sort(), [allLines])
  const buyers = useMemo(() => [...new Set(allLines.map((l) => l.buyer).filter(Boolean))].sort(), [allLines])
  const mine = merchandise && user?.name && merchandisers.includes(user.name) ? user.name : ""
  const [filter, setFilter] = useState<{ merch: string | null; buyer: string; style: string; search: string }>({ merch: null, buyer: "", style: "", search: "" })
  const merch = filter.merch ?? mine
  const styles = useMemo(
    () => [...new Set(allLines.filter((l) => (!merch || l.merchandiser === merch) && (!filter.buyer || l.buyer === filter.buyer)).map((l) => l.style))].sort(),
    [allLines, merch, filter.buyer]
  )

  const needle = filter.search.trim().toLowerCase()
  const keep = (l: { merchandiser: string | null; buyer: string; style: string; colour: string; po_no: string; pi_no: string; composition: string; supplier: string }) =>
    (!merch || l.merchandiser === merch) &&
    (!filter.buyer || l.buyer === filter.buyer) &&
    (!filter.style || l.style === filter.style) &&
    (!needle || [l.style, l.colour, l.po_no, l.pi_no, l.composition, l.supplier].some((v) => v.toLowerCase().includes(needle)))

  // One row per allocation row: the delivery's record, with the confirmed QC figures.
  const record = useMemo(
    () =>
      (deliveries.data ?? []).flatMap((d) =>
        d.rows.map((r) => {
          const line = lineById.get(r.line_id)
          const qc = d.confirmed?.rows[r.id]
          return {
            key: r.id,
            date: d.date,
            ref: d.ref,
            stage: d.stage,
            qcStatus: d.confirmed?.status ?? null,
            po_no: r.po_no,
            buyer: r.buyer,
            style: r.style,
            colour: r.colour,
            composition: r.composition,
            supplier: d.supplier,
            pi_no: r.pi_no,
            merchandiser: r.merchandiser,
            received: r.received,
            accepted: qc ? qc.accepted : null,
            rejected: qc ? qc.rejected : null,
            outstanding: line?.outstanding ?? 0,
          }
        })
      ),
    [deliveries.data, lineById]
  )
  const shownRecord = record.filter(keep)
  const due = allLines.filter((l) => l.outstanding > 0 && keep(l))

  const exportExcel = async () => {
    try {
      const { default: ExcelJS } = await import("exceljs")
      const book = new ExcelJS.Workbook()
      const a = book.addWorksheet("Yarn Inventory")
      a.addRow(["PO", "Style", "Colour", "Composition", "Vendor", "PI", "Delivery Ref", "Date", "Received", "Accepted", "Rejected", "Final Inventory", "Outstanding", "QC Status"]).font = { bold: true }
      for (const r of shownRecord) a.addRow([r.po_no, r.style, r.colour, r.composition, r.supplier, r.pi_no, r.ref, r.date, r.received, r.accepted ?? "", r.rejected ?? "", r.accepted ?? 0, r.outstanding, r.qcStatus ?? r.stage])
      const b = book.addWorksheet("PI Outstanding")
      b.addRow(["PI", "Vendor", "PO", "Style", "Colour", "Composition", "PI Qty", "Received", "Outstanding"]).font = { bold: true }
      for (const l of due) b.addRow([l.pi_no, l.supplier, l.po_no, l.style, l.colour, l.composition, l.pi_qty, l.received, l.outstanding])
      for (const sheet of [a, b]) {
        sheet.views = [{ state: "frozen", ySplit: 1 }]
        sheet.columns.forEach((c) => (c.width = 15))
      }
      const blob = new Blob([await book.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
      const link = document.createElement("a")
      link.href = URL.createObjectURL(blob)
      link.download = `yarn-inventory-${new Date().toISOString().slice(0, 10)}.xlsx`
      link.click()
      URL.revokeObjectURL(link.href)
    } catch {
      toast.error("The Excel file could not be made.")
    }
  }

  const sum = (pick: (r: (typeof shownRecord)[number]) => number) => shownRecord.reduce((t, r) => t + pick(r), 0)

  return (
    <div className="space-y-5">
      <PageHeader
        title="Yarn Inventory"
        actions={
          tab !== "handovers" && <Button type="button" variant="outline" onClick={() => void exportExcel()}>
            <Download className="size-4" /> Export to Excel
          </Button>
        }
      />
      {merchandise ? null : <YarnWork />}

      <Segmented
        value={tab}
        onChange={(key) => setParams(key === (merchandise ? "handovers" : "record") ? {} : { tab: key }, { replace: true })}
        options={[
          ...merchandise ? [{ key: "handovers", label: "Handover reports" }] : [],
          { key: "record", label: "Inventory record", count: shownRecord.length },
          { key: "due", label: "Outstanding", count: due.length },
        ]}
      />

      {tab === "handovers" ? <SharedYarnInventory /> : <>
      <section className={cn(card, "grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4")}>
        <div>
          <label className={label} htmlFor="inv-merch">Merchandiser</label>
          <select id="inv-merch" className={field} value={merch} onChange={(e) => setFilter({ ...filter, merch: e.target.value, style: "" })}>
            <option value="">All</option>
            {merchandisers.map((m) => <option key={m}>{m}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="inv-buyer">Buyer</label>
          <select id="inv-buyer" className={field} value={filter.buyer} onChange={(e) => setFilter({ ...filter, buyer: e.target.value, style: "" })}>
            <option value="">All</option>
            {buyers.map((b) => <option key={b}>{b}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="inv-style">Style</label>
          <select id="inv-style" className={field} value={filter.style} onChange={(e) => setFilter({ ...filter, style: e.target.value })}>
            <option value="">All</option>
            {styles.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="inv-search">Search</label>
          <span className="relative block">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input id="inv-search" className={cn(field, "pl-9")} value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} placeholder="Colour, PO, PI, composition" />
          </span>
        </div>
      </section>

      {tab === "record" ? (
        shownRecord.length === 0 ? (
          <EmptyState title={deliveries.isLoading ? "Loading…" : "No delivery yet"} description="Every allocation row of every delivery appears here." />
        ) : (
          <div className={cn(card, "overflow-x-auto")}>
            <table className="w-full min-w-[1280px] text-sm">
              <thead className="border-b border-border">
                <tr>
                  {["PO", "Style", "Colour", "Composition", "Vendor", "PI", "Delivery Ref"].map((h) => <th key={h} className={th}>{h}</th>)}
                  {["Received", "Accepted", "Rejected", "Final Inventory", "Outstanding"].map((h) => <th key={h} className={cn(th, "text-right")}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {shownRecord.map((r) => (
                  <tr key={r.key} className="border-b border-border/60 last:border-0">
                    <td className={cn(td, "whitespace-nowrap")}>{r.po_no}</td>
                    <td className={td}>{r.style}</td>
                    <td className={td}>{r.colour || "—"}</td>
                    <td className={td}>{r.composition}</td>
                    <td className={td}>{r.supplier}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{r.pi_no}</td>
                    <td className={td}>
                      <span className="font-medium whitespace-nowrap">{r.ref}</span>
                      <span className="block text-xs whitespace-nowrap text-muted-foreground">{day(r.date)}</span>
                    </td>
                    <td className={num}>{kg(r.received)}</td>
                    <td className={num}>{r.accepted === null ? "—" : kg(r.accepted)}</td>
                    <td className={num}>{r.rejected === null ? "—" : kg(r.rejected)}</td>
                    <td className={cn(num, "font-semibold")}>
                      {r.accepted === null ? <span className={cn(chip, stageTone[r.stage])}>{r.stage}</span> : kg(r.accepted)}
                    </td>
                    <td className={num}>{kg(r.outstanding)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className={td} colSpan={7}>Total</td>
                  <td className={num}>{kg(sum((r) => r.received))}</td>
                  <td className={num}>{kg(sum((r) => r.accepted ?? 0))}</td>
                  <td className={num}>{kg(sum((r) => r.rejected ?? 0))}</td>
                  <td className={num}>{kg(sum((r) => r.accepted ?? 0))}</td>
                  <td className={num} />
                </tr>
              </tbody>
            </table>
          </div>
        )
      ) : (
        due.length === 0 ? (
          <EmptyState title={lines.isLoading ? "Loading…" : "Nothing outstanding"} description="Every PI line has been received in full." />
        ) : (
          <div className={cn(card, "overflow-x-auto")}>
            <table className="w-full min-w-[1040px] text-sm">
              <thead className="border-b border-border">
                <tr>
                  {["PI", "Vendor", "PO", "Style · Colour", "Composition", "Merchandiser"].map((h) => <th key={h} className={th}>{h}</th>)}
                  {["PI Qty", "Received", "Outstanding"].map((h) => <th key={h} className={cn(th, "text-right")}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {due.map((l) => (
                  <tr key={l.id} className="border-b border-border/60 last:border-0">
                    <td className={cn(td, "whitespace-nowrap")}>
                      {l.pi_no}
                      {!l.recorded ? <span className="ml-1 text-[10px] text-violet-700 dark:text-violet-300">not recorded</span> : null}
                    </td>
                    <td className={td}>{l.supplier}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{l.po_no}</td>
                    <td className={td}>{[l.style, l.colour].filter(Boolean).join(" · ")}</td>
                    <td className={td}>{l.composition}</td>
                    <td className={td}>{l.merchandiser ?? "—"}</td>
                    <td className={num}>{kg(l.pi_qty)}</td>
                    <td className={num}>{kg(l.received)}</td>
                    <td className={cn(num, "font-semibold")}>{kg(l.outstanding)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <p className="text-xs text-muted-foreground">
        Final Inventory = the QC-accepted qty the yarn controller confirmed (the latest confirmed revision). Outstanding = PI Qty − total received for that PI line. PI qty is never inventory.
      </p>
      </>}
    </div>
  )
}
