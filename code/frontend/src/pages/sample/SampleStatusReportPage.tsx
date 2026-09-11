import { AlertTriangle, CalendarClock, Layers, Package, Paperclip } from "lucide-react"
import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { StatusBadge } from "@/components/shared/status-badge"
import type { ApiError } from "@/lib/api"
import type { ReportExportTable } from "@/lib/report-export"
import { cn } from "@/lib/utils"
import {
  openSampleAttachment,
  useGetReferenceDataQuery,
  useGetSampleStatusReportQuery,
  type SampleRoundRow,
  type SampleStatusFilters,
  type SampleStatusGroup,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

/**
 * The sample status board — the workbook the merchandising team circulates.
 *
 * The client sends this out as "SAMPLE STATUS OF ALL BUYER.BRAND DATED …": one
 * sheet per buyer/brand, thirteen columns, re-typed by hand every few days.
 * This screen is the same report off live data, and the export writes the same
 * sheets back out so nobody has to change what they read.
 *
 * Two things the sheets leave to the reader are computed here instead: how many
 * days late a submission was, and what is overdue right now. Both are in the
 * dates already — the workbook simply never subtracts them.
 */

/** The workbook's own column headings, in its own order. */
const SHEET_COLUMNS = [
  "BUYER/BRAND",
  "PHASE",
  "MERCHANDISER NAME",
  "DESIGNER",
  "STYLE",
  "TYPE OF SAMPLE",
  "QTY REQUIRED",
  "YARN POSITION",
  "TRIMS POSITION",
  "REQUIRED EX-FACTORY DATE",
  "RECEIVING DATE (FOR DELAY SUBMISSION)",
  "PRIORITY (IF NEEDED)",
  "MERCHANDISER COMMENT (IN CASE QUALITY ISSUES)",
  "REMARKS",
]

const STATUSES = [
  "Planned",
  "In Development",
  "Submitted",
  "Approved",
  "Rejected",
  "Revision Requested",
  "Cancelled",
]

const PRIORITIES = ["High", "First Priority", "Urgent", "Fire Urgent"] as const

const dash = "—"

function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

/** 2026-07-03 → 03-Jul-26, which is how the sheets are read aloud. */
function shortDate(value: string | null) {
  if (!value) {
    return ""
  }

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) {
    return value
  }

  return parsed
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
    .replace(/ /g, "-")
}

/** "Sent to buyer 3 days late" is the fact; this is how it prints. */
function delayLabel(row: SampleRoundRow) {
  if (row.delay_days === null) {
    return row.is_overdue ? "Overdue" : ""
  }

  if (row.delay_days > 0) {
    return `${row.delay_days}d late`
  }

  if (row.delay_days < 0) {
    return `${Math.abs(row.delay_days)}d early`
  }

  return "On time"
}

/** The workbook's title line, which names the sheet, the date and the owner. */
function sheetTitle(group: SampleStatusGroup, asAt: string) {
  const owners = group.merchandisers.join(" / ")
  const dated = shortDate(asAt)

  return [
    `SAMPLE STATUS OF ${group.group.toUpperCase()}`,
    dated ? `DATED ${dated.toUpperCase()}` : "",
    owners ? `FROM MERCHANDISER ${owners.toUpperCase()}` : "",
  ]
    .filter(Boolean)
    .join(" ")
}

export function SampleStatusReportPage() {
  // The dashboard's category cards link straight in at ?phase=n, so the board
  // opens on the category that was clicked rather than on everything.
  const [params, setParams] = useSearchParams()
  const [filters, setFilters] = useState<SampleStatusFilters>(() => {
    const phase = Number(params.get("phase"))

    return Number.isInteger(phase) && phase > 0 ? { phaseId: phase } : {}
  })
  const [search, setSearch] = useState("")

  /** Move to one category, and say so in the address so the view can be sent on. */
  function applyPhase(phaseId?: number) {
    setFilters((current) => ({ ...current, phaseId }))
    setParams(
      (current) => {
        const next = new URLSearchParams(current)

        if (phaseId) next.set("phase", String(phaseId))
        else next.delete("phase")

        return next
      },
      { replace: true }
    )
  }

  const { data: report, isLoading, isFetching, error } = useGetSampleStatusReportQuery(filters)
  const { data: reference } = useGetReferenceDataQuery(
    "buyers,brands,merchandisers,sample_types,sample_phases"
  )

  const buyers = reference?.buyers ?? []
  const brands = reference?.brands ?? []
  const merchandisers = reference?.merchandisers ?? []
  const sampleTypes = reference?.sample_types ?? []
  const phases = reference?.sample_phases ?? []

  /**
   * The text box searches inside the sheets rather than asking the server for
   * them again — a merchandiser looking for one style should not wait on a
   * round trip, and the board is a few hundred rows at most.
   */
  const groups = useMemo(() => {
    const term = search.trim().toLowerCase()
    const all = report?.groups ?? []

    if (!term) {
      return all
    }

    return all
      .map((group) => ({
        ...group,
        rows: group.rows.filter((row) =>
          [
            row.style_no,
            row.style_name,
            row.sample_name,
            row.sample_type,
            row.designer,
            row.merchandiser,
            row.merchandiser_comment,
            row.remarks,
          ]
            .filter(Boolean)
            .some((field) => String(field).toLowerCase().includes(term))
        ),
      }))
      .filter((group) => group.rows.length > 0)
  }, [report?.groups, search])

  const visible = useMemo(
    () => ({
      samples: groups.reduce((sum, group) => sum + group.rows.length, 0),
      overdue: groups.reduce(
        (sum, group) => sum + group.rows.filter((row) => row.is_overdue).length,
        0
      ),
      awaitingYarn: groups.reduce(
        (sum, group) => sum + group.rows.filter((row) => !row.yarn_in_house).length,
        0
      ),
    }),
    [groups]
  )

  /** One worksheet per sheet, exactly as the workbook is cut. */
  const exportTables: ReportExportTable[] = useMemo(
    () =>
      groups.map((group) => ({
        title: group.group,
        columns: SHEET_COLUMNS,
        rows: group.rows.map((row) => [
          group.group,
          row.phase ?? "",
          row.merchandiser ?? "",
          row.designer ?? "",
          row.style_no ?? "",
          row.sample_type ?? row.sample_name ?? "",
          Number(row.sample_qty ?? 0),
          row.yarn_position ?? "",
          row.trims_position ?? "",
          shortDate(row.required_by_date),
          shortDate(row.received_date),
          row.priority === "Normal" ? "" : row.priority,
          row.merchandiser_comment ?? "",
          row.remarks ?? "",
        ]),
      })),
    [groups]
  )

  const columns: DataTableColumn<SampleRoundRow>[] = [
    {
      key: "merchandiser",
      header: "Merchandiser",
      render: (row) => row.merchandiser ?? dash,
    },
    { key: "designer", header: "Designer", render: (row) => row.designer ?? dash },
    {
      key: "style_no",
      header: "Style",
      render: (row) => (
        <div>
          <p className="font-medium">{row.style_no ?? dash}</p>
          {/* A style on its fourth attempt is not going well — and the
              workbook cannot say so, because a spreadsheet row does not know
              about its siblings. */}
          {row.total_rounds > 1 ? (
            <p
              className={cn(
                "text-[11px]",
                row.total_rounds > 3
                  ? "font-medium text-amber-700 dark:text-amber-400"
                  : "text-muted-foreground"
              )}
            >
              round {row.round_number} of {row.total_rounds}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "phase",
      header: "Phase",
      render: (row) => (
        <div>
          <p>{row.phase ?? dash}</p>
          <span className="text-[11px] text-muted-foreground">
            with {row.custody.toLowerCase()}
            {row.days_in_custody ? ` · ${row.days_in_custody}d` : ""}
          </span>
        </div>
      ),
    },
    {
      key: "sample_type",
      header: "Type of Sample",
      render: (row) => (
        <div>
          <p>{row.sample_type ?? dash}</p>
          {/* The buyer's own wording, kept beside the tidied type — "3 COMBO
              PP SAMPLE" says something "PP" does not. */}
          {row.sample_name && row.sample_name !== row.sample_type ? (
            <p className="text-[11px] text-muted-foreground">{row.sample_name}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "sample_qty",
      header: "Qty Required",
      className: "text-right",
      render: (row) => String(row.sample_qty ?? dash),
    },
    {
      key: "yarn_position",
      header: "Yarn Position",
      render: (row) => (
        <span className={cn(!row.yarn_in_house && "text-amber-700 dark:text-amber-400")}>
          {row.yarn_position ?? dash}
        </span>
      ),
    },
    {
      key: "trims_position",
      header: "Trims Position",
      render: (row) => (
        <span className={cn(!row.trims_in_house && "text-amber-700 dark:text-amber-400")}>
          {row.trims_position ?? dash}
        </span>
      ),
    },
    {
      key: "required_by_date",
      header: "Required Ex-Factory",
      render: (row) => (
        <span className={cn(row.is_overdue && "font-medium text-rose-600 dark:text-rose-400")}>
          {shortDate(row.required_by_date) || dash}
        </span>
      ),
    },
    {
      key: "received_date",
      header: "Receiving Date",
      render: (row) => (
        <div>
          <p>{shortDate(row.received_date) || dash}</p>
          {delayLabel(row) ? (
            <p
              className={cn(
                "text-[11px]",
                (row.delay_days ?? 0) > 0 || row.is_overdue
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-muted-foreground"
              )}
            >
              {delayLabel(row)}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "priority",
      header: "Priority",
      render: (row) =>
        row.priority === "Normal" ? (
          <span className="text-muted-foreground">{dash}</span>
        ) : (
          <div>
            <span className="inline-flex rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
              {row.priority}
            </span>
            {row.priority_note ? (
              <p className="mt-1 text-[11px] text-muted-foreground">{row.priority_note}</p>
            ) : null}
          </div>
        ),
    },
    {
      key: "merchandiser_comment",
      header: "Merchandiser Comment",
      render: (row) => row.merchandiser_comment ?? dash,
    },
    { key: "remarks", header: "Remarks", render: (row) => row.remarks ?? dash },
    {
      key: "attachments",
      header: "Files",
      render: (row) =>
        row.attachments.length === 0 ? (
          <span className="text-muted-foreground">{dash}</span>
        ) : (
          <div className="space-y-1">
            {row.attachments.map((attachment) => (
              <button
                key={attachment.attachment_id}
                type="button"
                onClick={() => {
                  openSampleAttachment(attachment).catch(() =>
                    toast.error("Could not open that file.")
                  )
                }}
                className="flex max-w-[9rem] items-center gap-1 text-[11px] text-primary hover:underline"
                title={`${attachment.file_name} — ${attachment.kind}`}
              >
                <Paperclip className="size-3 shrink-0" />
                <span className="truncate">{attachment.file_name}</span>
              </button>
            ))}
          </div>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusBadge value={row.status} />,
    },
  ]

  if (isLoading) {
    return <LoadingState />
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sample Status Board"
        actions={
          <ReportExportButtons
            reportTitle={`Sample Status of All Buyer.Brand${
              report?.asAt ? ` dated ${shortDate(report.asAt)}` : ""
            }`}
            tables={exportTables}
          />
        }
      />

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <MetricCard label="Sheets" value={String(groups.length)} icon={Layers} />
        <MetricCard label="Samples" value={String(visible.samples)} icon={Package} />
        <MetricCard
          label="Overdue"
          value={String(visible.overdue)}
          tone={visible.overdue > 0 ? "warning" : undefined}
          icon={AlertTriangle}
        />
        <MetricCard
          label="Awaiting Yarn"
          value={String(visible.awaitingYarn)}
          icon={CalendarClock}
        />
      </section>

      <section className="grid gap-3 rounded-[1.75rem] border border-border/70 bg-card p-4 shadow-sm md:grid-cols-3 lg:grid-cols-4">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search style, sample or comment"
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring md:col-span-2"
        />
        <select
          value={filters.buyerId ?? ""}
          onChange={(event) =>
            setFilters((current) => ({
              ...current,
              buyerId: event.target.value ? Number(event.target.value) : undefined,
            }))
          }
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"
        >
          <option value="">All buyers</option>
          {buyers.map((buyer) => (
            <option key={buyer.id} value={buyer.id}>
              {buyer.name ?? buyer.code}
            </option>
          ))}
        </select>
        <select
          value={filters.brandId ?? ""}
          onChange={(event) =>
            setFilters((current) => ({
              ...current,
              brandId: event.target.value ? Number(event.target.value) : undefined,
            }))
          }
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"
        >
          <option value="">All brands</option>
          {brands
            .filter(
              (brand) =>
                !filters.buyerId || String(brand.buyer_id) === String(filters.buyerId)
            )
            .map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.name ?? brand.code}
              </option>
            ))}
        </select>
        <select
          value={filters.phaseId ?? ""}
          onChange={(event) =>
            applyPhase(event.target.value ? Number(event.target.value) : undefined)
          }
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"
        >
          <option value="">All categories</option>
          {phases.map((phase) => (
            <option key={phase.id} value={phase.id}>
              {phase.name ?? phase.code}
            </option>
          ))}
        </select>
        <select
          value={filters.merchandiserId ?? ""}
          onChange={(event) =>
            setFilters((current) => ({
              ...current,
              merchandiserId: event.target.value ? Number(event.target.value) : undefined,
            }))
          }
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"
        >
          <option value="">All merchandisers</option>
          {merchandisers.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name ?? person.code}
            </option>
          ))}
        </select>
        <select
          value={filters.sampleTypeId ?? ""}
          onChange={(event) =>
            setFilters((current) => ({
              ...current,
              sampleTypeId: event.target.value ? Number(event.target.value) : undefined,
            }))
          }
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"
        >
          <option value="">All sample types</option>
          {sampleTypes.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name ?? type.code}
            </option>
          ))}
        </select>
        <select
          value={filters.status ?? ""}
          onChange={(event) =>
            setFilters((current) => ({
              ...current,
              status: event.target.value || undefined,
            }))
          }
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"
        >
          <option value="">Any status</option>
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
        <select
          value={filters.priority ?? ""}
          onChange={(event) =>
            setFilters((current) => ({
              ...current,
              priority: (event.target.value || undefined) as SampleStatusFilters["priority"],
            }))
          }
          className="rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"
        >
          <option value="">Any priority</option>
          {PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {priority}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 rounded-2xl border border-input bg-background px-4 py-2.5 text-sm">
          <input
            type="checkbox"
            checked={filters.outstandingOnly ?? false}
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                outstandingOnly: event.target.checked || undefined,
              }))
            }
          />
          Still outstanding
        </label>
        <div className="flex items-center gap-2 text-sm">
          <label className="text-muted-foreground" htmlFor="required-from">
            Ex-factory
          </label>
          <input
            id="required-from"
            type="date"
            value={filters.requiredFrom ?? ""}
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                requiredFrom: event.target.value || undefined,
              }))
            }
            className="w-full rounded-2xl border border-input bg-background px-3 py-2.5 text-sm outline-none transition focus:border-ring"
          />
          <input
            type="date"
            aria-label="Ex-factory date to"
            value={filters.requiredTo ?? ""}
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                requiredTo: event.target.value || undefined,
              }))
            }
            className="w-full rounded-2xl border border-input bg-background px-3 py-2.5 text-sm outline-none transition focus:border-ring"
          />
        </div>
      </section>

      {error ? (
        <EmptyState
          title="Could not load the sample status board"
          description={messageOf(error, "The server did not answer.")}
        />
      ) : groups.length === 0 ? (
        <EmptyState
          title="Nothing on the board"
          description={
            search || Object.keys(filters).length > 0
              ? "No sample matches these filters. Widen them to see the rest of the board."
              : "Open a sample round and it will appear here, on its buyer's sheet."
          }
        />
      ) : (
        <div className={cn("space-y-8", isFetching && "opacity-60 transition-opacity")}>
          {groups.map((group) => (
            <section key={group.key} className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
                    {sheetTitle(group, report?.asAt ?? "")}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {group.rows.length} sample{group.rows.length === 1 ? "" : "s"} ·{" "}
                    {group.totals.qty_required} pcs required · {group.totals.approved} approved
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  {group.totals.overdue > 0 ? (
                    <span className="rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                      {group.totals.overdue} overdue
                    </span>
                  ) : null}
                  {group.totals.delayed > 0 ? (
                    <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                      {group.totals.delayed} submitted late
                    </span>
                  ) : null}
                  {group.totals.awaiting_yarn > 0 ? (
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600 dark:bg-slate-500/15 dark:text-slate-300">
                      {group.totals.awaiting_yarn} awaiting yarn
                    </span>
                  ) : null}
                </div>
              </div>

              {/*
                The sheet cut by category. One buyer's sheet carries
                development, SMS and pre-production at once, and which of them
                the trouble is in is not readable from a single total. Clicking
                a category filters the whole board to it.
              */}
              {group.phases.length > 1 ? (
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {group.phases.map((phase) => (
                    <button
                      key={phase.phase_code ?? phase.phase}
                      type="button"
                      disabled={!phase.phase_id}
                      onClick={() => phase.phase_id && applyPhase(phase.phase_id)}
                      className={cn(
                        "rounded-full border border-border/70 px-2.5 py-1 transition",
                        phase.phase_id && "hover:border-primary/50 hover:bg-accent",
                        !phase.phase_id && "cursor-default text-muted-foreground"
                      )}
                    >
                      <span className="font-medium">{phase.phase}</span>{" "}
                      <span className="tabular-nums text-muted-foreground">{phase.samples}</span>
                      {phase.overdue > 0 ? (
                        <span className="ml-1 font-semibold text-rose-600 dark:text-rose-400">
                          ({phase.overdue} late)
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}

              <DataTable searchable={false} columns={columns} data={group.rows} compact />
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
