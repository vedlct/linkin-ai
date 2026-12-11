import { lazy, Suspense, type ReactNode } from "react"

import { useAuth } from "@/hooks/use-auth"

/**
 * The master schedule.
 *
 * The screen is a spreadsheet, and a spreadsheet is a large piece of software:
 * it is fetched when somebody opens one of these pages rather than shipped to
 * everyone who signs in to raise a requisition.
 */
const ScheduleSpreadsheet = lazy(() => import("./schedule/ScheduleSpreadsheet"))
const ScheduleTables = lazy(() => import("./schedule/ScheduleTables"))

function Opening({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="grid h-[calc(100vh-7rem)] place-items-center text-sm text-muted-foreground">
          Opening the schedule…
        </div>
      }
    >
      {children}
    </Suspense>
  )
}

/** The workbook itself. The GM and the administrator change it; everyone else reads it. */
export function MasterSchedulePage() {
  const { canWrite, user } = useAuth()
  // Row colours for those who read the sheet: management paints every one,
  // a merchandiser yellow (new insert) and blue (amendment + comments).
  const manages = user?.role === "management_user"
  const colours = manages
    ? ["follow-up", "pre-booking", "new-insert", "amendment", "cancelled"]
    : canWrite("merchandise")
      ? ["new-insert", "amendment"]
      : []

  return (
    <Opening>
      <ScheduleSpreadsheet editable={canWrite("schedule")} colours={colours} lettering={manages} />
    </Opening>
  )
}

/** The same sheets as plain tables, with each order row opening as a form. */
export function ScheduleTablesPage() {
  return (
    <Opening>
      <ScheduleTables />
    </Opening>
  )
}
