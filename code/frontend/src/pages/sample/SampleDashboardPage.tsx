import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Layers,
  Package,
  Repeat,
} from "lucide-react"
import { useMemo } from "react"
import { Link } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  useGetSampleRoundsQuery,
  useGetSampleStatusReportQuery,
  type SamplePhaseSummary,
  type SampleRoundRow,
  type SampleStatusGroup,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

/**
 * The Sample module's own dashboard.
 *
 * The architecture gives every module a dashboard of its own at its base route,
 * and this module's is what a merchandiser opens first thing: what the buyer is
 * sitting on, what is late, and which styles keep coming back. It answers those
 * three and then hands over — the work itself is done on Sample Rounds, and the
 * full picture is read on the Status Board.
 *
 * Every figure is counted from the same records those two screens show. Nothing
 * here is a second definition of anything.
 */

const dash = "—"

function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

function shortDate(value: string | null) {
  if (!value) return dash

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) return value

  return parsed
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
    .replace(/ /g, "-")
}

/** Urgent first, then the oldest ex-factory date — the order work is chased in. */
const URGENCY: Record<string, number> = {
  "Fire Urgent": 0,
  Urgent: 1,
  "First Priority": 2,
  High: 3,
  Normal: 4,
}

function byUrgencyThenDate(a: SampleRoundRow, b: SampleRoundRow) {
  const rank = (URGENCY[a.priority] ?? 9) - (URGENCY[b.priority] ?? 9)

  if (rank !== 0) return rank

  return (a.required_by_date ?? "9999").localeCompare(b.required_by_date ?? "9999")
}

/**
 * One category in the ladder sampling climbs.
 *
 * Read left to right it is the life of an order: the design is settled with the
 * designer team, the SMS product is made from it, pre-production follows, and
 * sampling only stops when the goods leave. A category with nothing in it is
 * worth a card of its own — an empty Pre-Production beside a full Development
 * is exactly the reading the board is opened for.
 */
function CategoryCard({ phase }: { phase: SamplePhaseSummary }) {
  const target = phase.phase_id
    ? `/sample/status-board?phase=${phase.phase_id}`
    : "/sample/status-board"

  const quiet = phase.samples === 0

  return (
    <Link
      to={target}
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-2 rounded-2xl border bg-card p-4 transition hover:border-primary/40",
        quiet ? "border-dashed border-border/60" : "border-border/70",
        phase.overdue > 0 && "border-rose-300/70 dark:border-rose-500/40"
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="truncate text-sm font-semibold">{phase.phase}</p>
        <span
          className={cn(
            "shrink-0 text-2xl font-semibold tabular-nums",
            quiet && "text-muted-foreground/50"
          )}
        >
          {phase.samples}
        </span>
      </div>

      <p className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">
        {phase.made_by === "Designer" ? "Designer team" : phase.made_by ?? "—"}
      </p>

      {quiet ? (
        <p className="text-[11px] text-muted-foreground">Nothing here yet</p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <span>{phase.styles} style{phase.styles === 1 ? "" : "s"}</span>
          <span aria-hidden>·</span>
          <span>{phase.outstanding} owed</span>
          {phase.with_buyer > 0 ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              {phase.with_buyer} with buyer
            </span>
          ) : null}
          {phase.overdue > 0 ? (
            <span className="rounded-full bg-rose-100 px-2 py-0.5 font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
              {phase.overdue} overdue
            </span>
          ) : null}
        </div>
      )}
    </Link>
  )
}

export function SampleDashboardPage() {
  const { data: rounds, isLoading, error } = useGetSampleRoundsQuery(undefined)
  const { data: report } = useGetSampleStatusReportQuery({})

  const list = useMemo(() => rounds ?? [], [rounds])

  const metrics = useMemo(
    () => ({
      total: list.length,
      awaiting: list.filter((round) => round.custody === "Buyer").length,
      approved: list.filter((round) => round.status === "Approved").length,
      overdue: list.filter((round) => round.is_overdue).length,
      // Where the cycle is standing still: with the people who make the sample,
      // or with the buyer waiting on a comment.
      withMaker: list.filter(
        (round) => round.custody === "Designer" || round.custody === "Sample Section"
      ).length,
      withBuyer: list.filter((round) => round.custody === "Buyer").length,
      awaitingYarn: list.filter(
        (round) => !round.yarn_in_house && !round.received_date
      ).length,
      // A round beyond the first is a style going back and forth, which shows
      // here long before it shows in a shipping date.
      repeats: list.filter((round) => round.round_number > 1).length,
    }),
    [list]
  )

  /** What is late or urgent and still owed — the queue to chase this morning. */
  const needsAttention = useMemo(
    () =>
      list
        .filter(
          (round) =>
            !round.received_date &&
            round.status !== "Approved" &&
            round.status !== "Cancelled" &&
            (round.is_overdue || round.priority !== "Normal")
        )
        .sort(byUrgencyThenDate)
        .slice(0, 8),
    [list]
  )

  /** Sent, and no answer yet. */
  const withBuyer = useMemo(
    () =>
      list
        .filter((round) => round.custody === "Buyer")
        .sort((a, b) => (a.custody_since ?? "").localeCompare(b.custody_since ?? ""))
        .slice(0, 6),
    [list]
  )

  const sheets: SampleStatusGroup[] = report?.groups ?? []
  const categories: SamplePhaseSummary[] = report?.phases ?? []

  const attentionColumns: DataTableColumn<SampleRoundRow>[] = [
    {
      key: "style_no",
      header: "Style",
      render: (round) => (
        <div>
          <p className="font-medium">{round.style_no ?? dash}</p>
          <p className="text-[11px] text-muted-foreground">
            {round.report_group} · round {round.round_number} of {round.total_rounds}
          </p>
        </div>
      ),
    },
    {
      key: "phase",
      header: "Phase",
      render: (round) => (
        <div>
          <p>{round.phase ?? dash}</p>
          <p className="text-[11px] text-muted-foreground">
            {round.sample_type ?? round.sample_name ?? ""}
          </p>
        </div>
      ),
    },
    {
      key: "custody",
      header: "Now With",
      render: (round) => round.custody,
    },
    {
      key: "merchandiser",
      header: "Merchandiser",
      render: (round) => round.merchandiser ?? dash,
    },
    {
      key: "required_by_date",
      header: "Required",
      render: (round) => (
        <span
          className={cn(round.is_overdue && "font-medium text-rose-600 dark:text-rose-400")}
        >
          {shortDate(round.required_by_date)}
        </span>
      ),
    },
    {
      key: "priority",
      header: "Priority",
      render: (round) =>
        round.priority === "Normal" ? (
          <span className="text-muted-foreground">{dash}</span>
        ) : (
          <span className="inline-flex rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
            {round.priority}
          </span>
        ),
    },
    {
      key: "yarn_position",
      header: "Yarn",
      render: (round) => (
        <span className={cn(!round.yarn_in_house && "text-amber-700 dark:text-amber-400")}>
          {round.yarn_position ?? dash}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (round) => <StatusBadge value={round.status} />,
    },
  ]

  const withBuyerColumns: DataTableColumn<SampleRoundRow>[] = [
    {
      key: "style_no",
      header: "Style",
      render: (round) => (
        <div>
          <p className="font-medium">{round.style_no ?? dash}</p>
          <p className="text-[11px] text-muted-foreground">{round.report_group}</p>
        </div>
      ),
    },
    {
      key: "sample_type",
      header: "Sample",
      render: (round) => round.sample_type ?? round.sample_name ?? dash,
    },
    { key: "submitted_date", header: "Sent", render: (round) => shortDate(round.submitted_date) },
    {
      key: "days_in_custody",
      header: "Waiting",
      render: (round) =>
        round.days_in_custody === null ? (
          dash
        ) : (
          <span
            className={cn(
              round.days_in_custody > 7 && "font-medium text-amber-700 dark:text-amber-400"
            )}
          >
            {round.days_in_custody}d
          </span>
        ),
    },
    {
      key: "merchandiser",
      header: "Merchandiser",
      render: (round) => round.merchandiser ?? dash,
    },
  ]

  if (isLoading) {
    return <LoadingState />
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sample Dashboard"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to="/sample/status-board">
                <ClipboardList data-icon="inline-start" />
                Status Board
              </Link>
            </Button>
            <Button asChild>
              <Link to="/sample/rounds">
                <Layers data-icon="inline-start" />
                Sample Rounds
              </Link>
            </Button>
          </div>
        }
      />

      {error ? (
        <EmptyState
          title="Could not load the sample records"
          description={messageOf(error, "The server did not answer.")}
        />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Rounds" value={String(metrics.total)} icon={Layers} />
            <MetricCard
              label="With the Buyer"
              value={String(metrics.withBuyer)}
              tone="warning"
              icon={Package}
            />
            <MetricCard
              label="Approved"
              value={String(metrics.approved)}
              tone="success"
              icon={CheckCircle2}
            />
            <MetricCard
              label="Overdue"
              value={String(metrics.overdue)}
              tone={metrics.overdue > 0 ? "danger" : "default"}
              icon={AlertTriangle}
            />
            <MetricCard label="With Designer / Sample" value={String(metrics.withMaker)} />
            <MetricCard label="Repeat Rounds" value={String(metrics.repeats)} icon={Repeat} />
          </section>

          {categories.length > 0 ? (
            <section className="space-y-3">
              <div>
                <h2 className="text-lg font-semibold">Categories</h2>
                <p className="text-sm text-muted-foreground">
                  Sampling does not stop when the design settles — it runs to the shipment.
                  Each category is its own conversation with the buyer, with its own round 1.
                </p>
              </div>
              <div className="flex flex-col gap-2 lg:flex-row lg:items-stretch">
                {categories.map((phase, index) => (
                  <div
                    key={phase.phase_code ?? phase.phase}
                    className="flex min-w-0 flex-1 items-center gap-2"
                  >
                    <CategoryCard phase={phase} />
                    {index < categories.length - 1 ? (
                      <ChevronRight
                        className="hidden size-4 shrink-0 text-muted-foreground/50 lg:block"
                        aria-hidden
                      />
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Needs Attention</h2>
                <p className="text-sm text-muted-foreground">
                  Overdue or marked urgent, and still owed. Most pressing first.
                </p>
              </div>
              <Button variant="outline" size="sm" asChild>
                <Link to="/sample/status-board">See the whole board</Link>
              </Button>
            </div>
            {needsAttention.length > 0 ? (
              <DataTable columns={attentionColumns} data={needsAttention} compact />
            ) : (
              <EmptyState
                title="Nothing overdue or urgent"
                description="Every sample still owed is inside its ex-factory date."
              />
            )}
          </section>

          <div className="grid gap-6 xl:grid-cols-2">
            <section className="space-y-3">
              <div>
                <h2 className="text-lg font-semibold">With the Buyer</h2>
                <p className="text-sm text-muted-foreground">
                  Sent and not yet answered — longest wait first.
                </p>
              </div>
              {withBuyer.length > 0 ? (
                <DataTable columns={withBuyerColumns} data={withBuyer} compact />
              ) : (
                <EmptyState
                  title="Nothing waiting on a buyer"
                  description="Every sample sent has an answer against it."
                />
              )}
            </section>

            <section className="space-y-3">
              <div>
                <h2 className="text-lg font-semibold">Sheets</h2>
                <p className="text-sm text-muted-foreground">
                  One per buyer or brand, as the status workbook is circulated.
                </p>
              </div>
              {sheets.length > 0 ? (
                <div className="space-y-2">
                  {sheets.map((sheet) => (
                    <Link
                      key={sheet.key}
                      to="/sample/status-board"
                      className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3 text-sm transition hover:border-primary/40"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{sheet.group}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {sheet.merchandisers.join(" · ") || "No merchandiser recorded"}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {sheet.totals.samples} sample
                        {sheet.totals.samples === 1 ? "" : "s"}
                      </span>
                      {sheet.totals.overdue > 0 ? (
                        <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                          {sheet.totals.overdue} overdue
                        </span>
                      ) : null}
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No sheets yet"
                  description="A sheet appears here as soon as a buyer or brand has a sample on file."
                />
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
