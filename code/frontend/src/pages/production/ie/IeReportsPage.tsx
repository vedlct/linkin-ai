import { ChevronLeft, ChevronRight, Download, FileSpreadsheet } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import { errorText } from "../flow/flow-api"
import { field, label } from "../flow/flow-bits"
import { monthTitle, thisMonth, useGetIeMonthQuery, type Floor, type IeMonth } from "./ie-api"
import { blockSheet, goalSheet, idleSheet, inspectionSheet, machineSheet, machineSummarySheet, perfSheet, smvSheet, statusSheet } from "./ie-sheets"
import { exportBook, SheetView, type Sheet } from "./sheet-kit"

/**
 * The IE department's knitting workbook ("All Summary"), sheet for sheet,
 * for any month — added up from what the floors typed each day — and the
 * same sheets as one Excel download.
 */

type Tab = "status" | "blocks" | "perf" | "machines" | "idle" | "inspection" | "smv" | "goal"

const TABS: { key: Tab; label: string; help: string; perFloor: boolean; both?: boolean }[] = [
  { key: "status", label: "Production Status", help: "Each day's target and achieve by gauge.", perFloor: true, both: true },
  { key: "blocks", label: "Block-wise Summary", help: "The month per block and shift, with the block-wise and gauge-wise totals (BWSL/IE/03/018).", perFloor: true },
  { key: "perf", label: "Performance Evaluation", help: "Every supervisor's day: target, achieve, available and earned minutes (BWSL/IE/03/019).", perFloor: true },
  { key: "machines", label: "Machine Utilization", help: "How the floor's machines were used each day (BWSL/IE/03/021).", perFloor: true, both: true },
  { key: "idle", label: "Idle Machines", help: "Idle machine-days by gauge, the minutes lost and the pieces they would have made.", perFloor: false },
  { key: "inspection", label: "Inspection KPI", help: "Each inspector's month: target, achieve, difference, efficiency (BWSL/IE/03/022).", perFloor: true },
  { key: "smv", label: "Costing vs Production SMV", help: "The month's recent and running styles (BWSL/IE/03/015).", perFloor: false },
  { key: "goal", label: "Efficiency Goal", help: "The year's jacquard efficiency by month, the weak months and the steps (BWSL/QMS(GOAL)/03/002).", perFloor: true },
]

const BOTH = 0

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number)
  const d = new Date(y, m - 1 + by, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}

/** The tab's sheet for a floor (or both floors, where the workbook has a summary). */
function sheetFor(m: IeMonth, tab: Tab, floors: Floor[], floorId: number): Sheet {
  const { short, year } = monthTitle(m.month)
  const floor = floors.find((f) => f.floor_id === floorId)
  const tag = `${short}-${year}`
  switch (tab) {
    case "status":
      return floor ? statusSheet(m, [floor], `${floor.floor_name} (B-02)`, `${floor.floor_name} Status`) : statusSheet(m, floors, floors.map((f) => f.floor_name).join(" & "), `Status Summary ${tag}`)
    case "blocks":
      return blockSheet(m, floor ?? floors[0], `${(floor ?? floors[0]).floor_name} Blocks`)
    case "perf":
      return perfSheet(m, floor ?? floors[0], `Monthly ${(floor ?? floors[0]).floor_name}`)
    case "machines":
      return floor ? machineSheet(m, floor, `${floor.floor_name} M-c Use`) : machineSummarySheet(m, floors, `M-c Use Summary ${tag}`)
    case "idle":
      return idleSheet(m, floors, "Idle Machines")
    case "inspection":
      return inspectionSheet(m, floor ?? floors[0], `Inspection ${(floor ?? floors[0]).floor_name}`)
    case "smv":
      return smvSheet(m, `SMV ${tag}`)
    case "goal": {
      const f = floor ?? floors[0]
      return goalSheet({ company: m.company, year: year, section: "jacquard", floor: f, goal: m.goals.find((g) => g.section === "jacquard" && g.floor_id === f.floor_id), efficiency: m.efficiency, name: `${f.floor_name} Goal` })
    }
  }
}

/** The whole workbook, in the order the IE file keeps it. */
function allSheets(m: IeMonth, floors: Floor[]): Sheet[] {
  const { year } = monthTitle(m.month)
  const out: Sheet[] = []
  for (const f of floors) out.push(sheetFor(m, "status", floors, f.floor_id))
  if (floors.length > 1) out.push(sheetFor(m, "status", floors, BOTH))
  for (const f of floors) out.push(sheetFor(m, "blocks", floors, f.floor_id))
  for (const f of floors) out.push(sheetFor(m, "perf", floors, f.floor_id))
  for (const f of floors) out.push(sheetFor(m, "machines", floors, f.floor_id))
  out.push(sheetFor(m, "machines", floors, BOTH))
  out.push(sheetFor(m, "idle", floors, BOTH))
  for (const f of floors) out.push(sheetFor(m, "inspection", floors, f.floor_id))
  out.push(sheetFor(m, "smv", floors, BOTH))
  for (const f of floors) {
    out.push(goalSheet({ company: m.company, year, section: "jacquard", floor: f, goal: m.goals.find((g) => g.section === "jacquard" && g.floor_id === f.floor_id), efficiency: m.efficiency, name: `${f.floor_name} Goal` }))
  }
  return out
}

export function IeReportsPage() {
  const [month, setMonth] = useState(thisMonth())
  const [tab, setTab] = useState<Tab>("status")
  const [floorId, setFloorId] = useState<number | null>(null)
  const report = useGetIeMonthQuery(month)
  const m = report.data
  const floors = useMemo(() => m?.setup.floors.filter((f) => f.is_active || m.block_days.length > 0) ?? [], [m])
  const meta = TABS.find((t) => t.key === tab)!
  const canBoth = !!meta.both && floors.length > 1

  // The floor shown: the one picked if this tab has it, else the first.
  let shown = floorId ?? floors[0]?.floor_id ?? BOTH
  if (!meta.perFloor) shown = BOTH
  else if (shown === BOTH && !canBoth) shown = floors[0]?.floor_id ?? BOTH
  else if (shown !== BOTH && !floors.some((f) => f.floor_id === shown)) shown = floors[0]?.floor_id ?? BOTH

  const sheet = useMemo(() => (m && floors.length ? sheetFor(m, tab, floors, shown) : null), [m, floors, tab, shown])
  const { name, year } = monthTitle(month)

  return (
    <div className="space-y-5">
      <PageHeader
        title="IE Reports (Knitting)"
        actions={
          <>
            <Button variant="outline" disabled={!sheet} onClick={() => sheet && void exportBook(`${sheet.name} ${name}-${year}`, [sheet])}>
              <Download /> This sheet
            </Button>
            <Button disabled={!m || !floors.length} onClick={() => m && void exportBook(`All Summary ${name}-${year}`, allSheets(m, floors))}>
              <FileSpreadsheet /> Whole workbook
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className={label} htmlFor="ie-month">
            Month
          </label>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Month before" onClick={() => setMonth(shiftMonth(month, -1))}>
              <ChevronLeft />
            </Button>
            <input id="ie-month" type="month" max={thisMonth()} className={cn(field, "w-44")} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            <Button variant="outline" size="icon" aria-label="Month after" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))}>
              <ChevronRight />
            </Button>
          </div>
        </div>
        <p className="max-w-3xl pb-1 text-xs text-muted-foreground">
          Every figure here is added up from{" "}
          <Link to="/production/ie/daily" className="underline">
            IE Daily Entry
          </Link>
          {" "}— each block's target, achieve and minutes, the machine status and the inspectors — plus the style SMVs and the year's goals.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Sheets">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm transition-colors",
              tab === t.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {meta.perFloor && floors.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-muted-foreground">Floor</span>
          {floors.map((f) => (
            <FloorChip key={f.floor_id} active={shown === f.floor_id} onClick={() => setFloorId(f.floor_id)}>
              {f.floor_name}
            </FloorChip>
          ))}
          {canBoth ? (
            <FloorChip active={shown === BOTH} onClick={() => setFloorId(BOTH)}>
              All floors (summary)
            </FloorChip>
          ) : null}
        </div>
      ) : null}

      <p className="text-sm text-muted-foreground">{meta.help}</p>

      {report.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : report.error ? (
        <p className="text-sm text-destructive">{errorText(report.error, "The month could not be read.")}</p>
      ) : !floors.length ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-sm">
          No knitting floor is set up yet.{" "}
          <Link to="/production/ie/setup" className="font-medium underline">
            Add the floors and their blocks
          </Link>{" "}
          first; then the floor can fill in its day.
        </div>
      ) : sheet ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-white p-4 shadow-sm">
          <SheetView sheet={sheet} scale={tab === "perf" ? 0.6 : 0.74} />
        </div>
      ) : null}
    </div>
  )
}

function FloorChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn("rounded-md border px-2.5 py-1 text-xs font-medium", active ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:bg-muted")}
    >
      {children}
    </button>
  )
}
