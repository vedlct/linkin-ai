import { lazy, Suspense } from "react"

/**
 * My PO: the master schedule cut down to the signed-in merchandiser's orders.
 *
 * The spreadsheet is a large piece of software, fetched when somebody opens
 * this page rather than shipped to everyone who signs in.
 */
const MyPoSheet = lazy(() => import("@/pages/admin/schedule/MyPoSheet"))

export function MyPoPage() {
  return (
    <Suspense
      fallback={
        <div className="grid h-[calc(100vh-7rem)] place-items-center text-sm text-muted-foreground">
          Opening your orders…
        </div>
      }
    >
      <MyPoSheet />
    </Suspense>
  )
}
