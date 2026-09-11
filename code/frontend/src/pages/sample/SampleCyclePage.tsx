import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Palette,
  Search,
  Users,
  X,
} from "lucide-react"
import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  useGetReferenceDataQuery,
  useGetSampleCycleQuery,
  type SampleCustody,
  type SampleCyclePhase,
  type SampleCycleStyle,
  type SampleRoundRow,
  type SampleStatusStep,
} from "@/services/linkin-api"

/**
 * One style's sampling history, in the order it happened.
 *
 * The cycle the factory runs is a conversation, not a status: the buyer gives an
 * idea, the merchandiser passes it to the designer team, a sample comes back and
 * goes to the buyer, the buyer comments, and round two begins. When the design
 * settles, the SMS product is made from it and the conversation starts again
 * without the designer. It carries on, phase by phase, until the goods ship.
 *
 * This screen is that story — every round, whose hands it passed through, and
 * what the buyer said about style, size and colour. It is what someone opens
 * when a buyer asks "why is this style still not settled?".
 */

const dash = "—"

function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

function shortDate(value: string | null | undefined) {
  if (!value) return dash

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) return value

  return parsed
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
    .replace(/ /g, "-")
}

/** The journey of one round, drawn as the passes it actually made. */
function HandoverTrail({ round }: { round: SampleRoundRow }) {
  const trail = round.handovers ?? []

  if (trail.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Not yet passed on — still with the {round.custody.toLowerCase()}.
      </p>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="rounded-full bg-secondary px-2 py-0.5">{trail[0].from}</span>
      {trail.map((hand) => (
        <span key={hand.handover_id} className="flex items-center gap-1.5">
          <ArrowRight className="size-3 text-muted-foreground" />
          <span
            className="rounded-full bg-secondary px-2 py-0.5"
            title={`${shortDate(hand.handed_at)}${hand.handed_by ? ` · ${hand.handed_by}` : ""}${
              hand.remarks ? ` · ${hand.remarks}` : ""
            }`}
          >
            {hand.to}
          </span>
        </span>
      ))}
    </div>
  )
}

/** "Reconstructed from the handover record — Fire urgent" → "Fire urgent". */
function noteOf(remarks: string | null) {
  if (!remarks) return { text: null as string | null, reconstructed: false }

  const reconstructed = remarks.startsWith("Reconstructed from")
  const dash = remarks.indexOf("—")

  if (!reconstructed) return { text: remarks, reconstructed: false }

  return {
    text: dash === -1 ? null : remarks.slice(dash + 1).trim(),
    reconstructed: true,
  }
}

/** 1.5 → "1½ days", 0.5 → "half a day", 12 → "12 days". */
function spell(days: number) {
  if (days < 0.75) return "under a day"
  if (days < 1.5) return "1 day"

  return `${Math.round(days)} days`
}

/**
 * What happened to this round, and when.
 *
 * The trail is where the answer to "why did this take eleven weeks" lives, and
 * it was drowning in its own detail: a sample passed back and forth between the
 * merchandiser and the sample section five times in one afternoon produced five
 * rows, each repeating the same date, in a list where the two rows that mattered
 * — sent to the buyer, approved — looked exactly like the other thirteen.
 *
 * Three things fix that. The date is written once and the moves of that day sit
 * under it. A change of status is drawn as a milestone and a change of hands as
 * a step, so the shape of the round is legible before a word is read. And where
 * there are more than a few, only the milestones show until somebody asks for
 * the rest — the detail is kept, not deleted, but it stops being the first thing
 * seen.
 */
function StatusTrail({ round }: { round: SampleRoundRow }) {
  const trail = round.status_trail ?? []
  const [showEverything, setShowEverything] = useState(false)

  const milestones = trail.filter((step) => !step.is_custody_only)
  const isCrowded = trail.length > 7 && milestones.length > 0
  const shown = isCrowded && !showEverything ? milestones : trail

  if (trail.length === 0) return null

  // One date, then that date's moves. Eleven rows reading "18-Aug-26" say the
  // date eleven times and the day's story once.
  const byDay: Array<{ day: string; steps: SampleStatusStep[] }> = []

  for (const step of shown) {
    const day = step.changed_on ?? ""
    const last = byDay[byDay.length - 1]

    if (last && last.day === day) last.steps.push(step)
    else byDay.push({ day, steps: [step] })
  }

  return (
    <div className="space-y-3">
      {byDay.map(({ day, steps }) => (
        <div key={day + steps[0].history_id} className="flex gap-3">
          <span className="w-16 shrink-0 pt-px text-[11px] font-medium tabular-nums text-muted-foreground">
            {shortDate(day)}
          </span>

          <ol className="min-w-0 flex-1 space-y-1.5">
            {steps.map((step) => {
              const note = noteOf(step.remarks)
              const waited = step.days_in_previous ?? 0
              const slow = waited >= 7

              return (
                <li key={step.history_id} className="relative flex gap-2 pl-4 text-xs">
                  {/* Filled for a change of status, hollow for a change of
                      hands: the shape of the round before a word is read. */}
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-[6px] left-0 size-1.5 rounded-full",
                      step.is_custody_only
                        ? "border border-muted-foreground/50"
                        : "bg-primary"
                    )}
                  />

                  <span className="min-w-0 flex-1">
                    {step.is_custody_only && step.from_custody && step.to_custody ? (
                      <span className="text-muted-foreground">
                        {step.from_custody} → <span className="text-foreground">{step.to_custody}</span>
                      </span>
                    ) : (
                      <span>
                        {step.from_status ? (
                          <span className="text-muted-foreground">{step.from_status} → </span>
                        ) : null}
                        <span className="font-semibold">{step.to_status}</span>
                        {step.to_custody && step.to_custody !== step.from_custody ? (
                          <span className="text-muted-foreground">
                            {" "}· to the {step.to_custody.toLowerCase()}
                          </span>
                        ) : null}
                      </span>
                    )}

                    {waited > 0 ? (
                      <span
                        className={cn(
                          "ml-1.5 rounded px-1 py-px text-[10px] tabular-nums",
                          slow
                            ? "bg-amber-100 font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                            : "bg-secondary text-muted-foreground"
                        )}
                        title={`${waited} days in ${step.from_status ?? "the previous state"}`}
                      >
                        {spell(waited)}
                      </span>
                    ) : null}

                    {note.text ? (
                      <span className="block text-[11px] text-muted-foreground">{note.text}</span>
                    ) : null}

                    {/* Who did it, and whether the row was watched or worked out
                        afterwards. Both are small: they matter when questioned
                        and not before. */}
                    <span className="block text-[10px] text-muted-foreground/70">
                      {step.changed_by ?? "—"}
                      {note.reconstructed ? " · reconstructed from the records" : ""}
                    </span>
                  </span>
                </li>
              )
            })}
          </ol>
        </div>
      ))}

      {isCrowded ? (
        <button
          type="button"
          onClick={() => setShowEverything((value) => !value)}
          className="ml-[4.75rem] text-[11px] text-muted-foreground underline-offset-2 transition hover:text-foreground hover:underline"
        >
          {showEverything
            ? "Show the milestones only"
            : `Show all ${trail.length} steps, including ${trail.length - milestones.length} handovers`}
        </button>
      ) : null}
    </div>
  )
}

/**
 * What the buyer said about the three things they judge.
 *
 * The verdict carries the colour and the comment carries the reason, so a
 * merchandiser scanning four rounds sees which one was sent back before reading
 * anything.
 */
function FeedbackList({ round }: { round: SampleRoundRow }) {
  if (round.feedback.length === 0) {
    return <p className="text-xs text-muted-foreground">No buyer comment recorded.</p>
  }

  return (
    <ul className="space-y-1.5">
      {round.feedback.map((entry) => {
        const accepted = entry.verdict === "Accepted"

        return (
          <li key={entry.feedback_id} className="flex gap-2 text-xs">
            <span className="w-14 shrink-0 font-medium">{entry.aspect}</span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "rounded px-1.5 py-px text-[10px] font-semibold",
                  accepted
                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                )}
              >
                {entry.verdict}
              </span>
              {entry.comment ? (
                <span className="mt-0.5 block text-muted-foreground">{entry.comment}</span>
              ) : null}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** First move to last, which is how long the round actually took. */
function elapsedOf(round: SampleRoundRow) {
  const trail = round.status_trail ?? []

  if (trail.length < 2) return null

  const first = trail[0].changed_at
  const last = trail[trail.length - 1].changed_at

  if (!first || !last) return null

  const days = (new Date(last).getTime() - new Date(first).getTime()) / 86400000

  return days < 0.5 ? null : Math.round(days)
}

function PhaseBlock({ phase, index }: { phase: SampleCyclePhase; index: number }) {
  return (
    <section className="relative pb-8 pl-9 last:pb-0">
      {/* The spine of the timeline. */}
      <span
        className="absolute top-7 bottom-0 left-[13px] w-px bg-border"
        aria-hidden="true"
      />
      <span
        className={cn(
          "absolute top-0.5 left-0 flex size-7 items-center justify-center rounded-full border-2 text-xs font-semibold",
          phase.settled
            ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
            : "border-primary bg-primary/5 text-primary"
        )}
      >
        {index + 1}
      </span>

      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{phase.phase}</h2>
        <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
          {phase.made_by === "Designer" ? (
            <Palette className="size-3" />
          ) : (
            <Users className="size-3" />
          )}
          {phase.made_by === "Designer" ? "designer team" : "sample section"}
        </span>
        {phase.settled ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            <CheckCircle2 className="size-3" />
            settled
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
            <CircleDot className="size-3" />
            still open
          </span>
        )}
        <span className="text-[11px] text-muted-foreground">
          {phase.rounds.length} round{phase.rounds.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="mt-3 space-y-3">
        {phase.rounds.map((round) => {
          const elapsed = elapsedOf(round)

          return (
            <article
              key={round.sample_round_id}
              className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm"
            >
              <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 bg-muted/30 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    Round {round.round_number}
                    {round.sample_type ? (
                      <span className="ml-2 text-sm font-normal text-muted-foreground">
                        {round.sample_type}
                      </span>
                    ) : null}
                    {/* How long the round took, where it is answerable. It is
                        the question the screen exists for. */}
                    {elapsed ? (
                      <span className="ml-2 rounded bg-secondary px-1.5 py-px text-[11px] font-normal tabular-nums text-muted-foreground">
                        {elapsed} days
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {round.merchandiser ?? "unassigned"}
                    {round.designer ? ` · design ${round.designer}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusBadge value={round.status} />
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                    with {round.custody.toLowerCase()}
                  </span>
                </div>
              </header>

              <div className="grid gap-5 p-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                    What happened, and when
                  </p>
                  {round.status_trail && round.status_trail.length > 0 ? (
                    <StatusTrail round={round} />
                  ) : (
                    <HandoverTrail round={round} />
                  )}
                </div>

                <div className="space-y-2 lg:border-l lg:border-border/60 lg:pl-5">
                  <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                    Buyer feedback
                  </p>
                  <FeedbackList round={round} />

                  {round.decision ? (
                    <div className="mt-3 rounded-xl bg-muted/50 px-3 py-2 text-xs">
                      <span className="font-semibold">Verdict: {round.decision}</span>
                      {round.approval?.remarks ? (
                        <span className="mt-0.5 block text-muted-foreground">
                          {round.approval.remarks}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

type Outcome = "" | "open" | "settled"

const CUSTODIES: SampleCustody[] = [
  "Merchandiser",
  "Designer",
  "Sample Section",
  "Buyer",
  "Closed",
]

/**
 * One style's history, with its heading.
 *
 * Collapsed by default when the whole history is showing, because a screen that
 * opens with forty styles fully expanded is a screen nobody reads. Asking for
 * one style opens it, since that is what was asked for.
 */
function StyleBlock({
  style,
  defaultOpen,
}: {
  style: SampleCycleStyle
  defaultOpen: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <section className="overflow-hidden rounded-[1.75rem] border border-border/70 bg-card shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 px-5 py-4 text-left transition hover:bg-accent/40"
      >
        {open ? (
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        )}

        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">
            {style.style_no ?? style.style_name ?? `Style ${style.style_id}`}
            {style.buyer ? (
              <span className="font-normal text-muted-foreground"> · {style.buyer}</span>
            ) : null}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {style.rounds} round{style.rounds === 1 ? "" : "s"} across {style.phases.length}{" "}
            categor{style.phases.length === 1 ? "y" : "ies"}
            {style.current_phase ? ` · now in ${style.current_phase}` : " · every category settled"}
          </p>
        </div>

        {/* Whose hands it is in is the thing most often being looked for, so it
            is legible without opening the style. */}
        {style.custody ? (
          <span
            className={cn(
              "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium",
              style.custody === "Buyer"
                ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                : style.custody === "Closed"
                  ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-secondary text-secondary-foreground"
            )}
          >
            {style.custody}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="border-t border-border/60 px-5 pt-5 pb-2">
          {style.phases.map((phase, index) => (
            <PhaseBlock key={phase.phase_code ?? index} phase={phase} index={index} />
          ))}
        </div>
      ) : null}
    </section>
  )
}

export function SampleCyclePage() {
  /**
   * The filters live in the address, so a view can be sent to somebody.
   *
   * "Why is this style still not settled?" is a question asked by mail, and the
   * answer is this screen. A link that opens on the same filters is the
   * difference between answering the question and describing where to look.
   */
  const [params, setParams] = useSearchParams()

  const styleId = Number(params.get("style")) || undefined
  const buyerId = Number(params.get("buyer")) || undefined
  const phaseId = Number(params.get("phase")) || undefined
  const custody = (params.get("custody") ?? "") as SampleCustody | ""
  const outcome = (params.get("outcome") ?? "") as Outcome
  const search = params.get("q") ?? ""

  /** One filter changed; the rest stay as they were. */
  function setFilter(key: string, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)

        if (value === "" || value === "0") next.delete(key)
        else next.set(key, value)

        // A style belongs to a buyer. Changing the buyer would otherwise leave
        // the old style showing under a buyer it does not belong to.
        if (key === "buyer") next.delete("style")

        return next
      },
      { replace: true }
    )
  }

  const { data: reference } = useGetReferenceDataQuery("styles,buyers,sample_phases")
  const buyers = reference?.buyers ?? []
  const phases = reference?.sample_phases ?? []

  const styles = useMemo(() => {
    const all = reference?.styles ?? []

    return buyerId ? all.filter((style) => Number(style.buyer_id) === buyerId) : all
  }, [reference?.styles, buyerId])

  const { data, isLoading, isFetching, error } = useGetSampleCycleQuery({
    styleId,
    buyerId,
    phaseId,
    custody: custody || undefined,
    outcome: outcome || undefined,
    search: search || undefined,
  })

  const isFiltered = Boolean(styleId || buyerId || phaseId || custody || outcome || search)
  const found = data?.styles ?? []

  const selectClass =
    "rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"

  return (
    <div className="space-y-6">
      <PageHeader title="Sample Cycle" />

      {/* Everything, narrowed — rather than nothing until a style is picked. */}
      <section className="grid gap-3 rounded-[1.75rem] border border-border/70 bg-card p-4 shadow-sm md:grid-cols-2 xl:grid-cols-6">
        <div className="relative xl:col-span-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            defaultValue={search}
            placeholder="Search a style number or name…"
            aria-label="Search styles"
            onChange={(event) => setFilter("q", event.target.value.trim())}
            className="w-full rounded-2xl border border-input bg-background py-2.5 pr-3 pl-9 text-sm outline-none transition focus:border-ring"
          />
        </div>

        <select
          value={buyerId ?? ""}
          onChange={(event) => setFilter("buyer", event.target.value)}
          aria-label="Buyer"
          className={selectClass}
        >
          <option value="">All buyers</option>
          {buyers.map((buyer) => (
            <option key={buyer.id} value={buyer.id}>
              {buyer.name ?? buyer.code}
            </option>
          ))}
        </select>

        <select
          value={styleId ?? ""}
          onChange={(event) => setFilter("style", event.target.value)}
          aria-label="Style"
          className={selectClass}
        >
          <option value="">All styles</option>
          {styles.map((style) => (
            <option key={style.id} value={style.id}>
              {style.code ?? style.name}
            </option>
          ))}
        </select>

        <select
          value={phaseId ?? ""}
          onChange={(event) => setFilter("phase", event.target.value)}
          aria-label="Category"
          className={selectClass}
        >
          <option value="">All categories</option>
          {phases.map((phase) => (
            <option key={phase.id} value={phase.id}>
              {phase.name ?? phase.code}
            </option>
          ))}
        </select>

        <select
          value={custody}
          onChange={(event) => setFilter("custody", event.target.value)}
          aria-label="Now with"
          className={selectClass}
        >
          <option value="">In anyone&apos;s hands</option>
          {CUSTODIES.map((hands) => (
            <option key={hands} value={hands}>
              Now with the {hands.toLowerCase()}
            </option>
          ))}
        </select>

        <select
          value={outcome}
          onChange={(event) => setFilter("outcome", event.target.value)}
          aria-label="Outcome"
          className={selectClass}
        >
          <option value="">Settled and unsettled</option>
          <option value="open">Not yet decided</option>
          <option value="settled">Already decided</option>
        </select>
      </section>

      {isLoading ? (
        <LoadingState />
      ) : error ? (
        <EmptyState
          title="Could not load the history"
          description={messageOf(error, "The server did not answer.")}
        />
      ) : found.length === 0 ? (
        <EmptyState
          title={isFiltered ? "Nothing matches these filters" : "No sampling history yet"}
          description={
            isFiltered
              ? "Widen the filters, or clear them to see everything."
              : "Open a development round and the first conversation starts here."
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">
                {data?.totals.rounds ?? 0} round{data?.totals.rounds === 1 ? "" : "s"}
              </span>{" "}
              on {found.length} of {data?.totals.styles ?? 0} style
              {data?.totals.styles === 1 ? "" : "s"}
              {data?.totals.buyers ? ` · ${data.totals.buyers} buyer${data.totals.buyers === 1 ? "" : "s"}` : ""}
              {isFetching ? " · updating…" : ""}
            </p>

            {isFiltered ? (
              <button
                type="button"
                onClick={() => setParams({}, { replace: true })}
                className="inline-flex items-center gap-1 rounded-2xl border border-input px-3 py-1.5 text-xs text-muted-foreground transition hover:bg-accent"
              >
                <X className="size-3.5" />
                Clear the filters
              </button>
            ) : null}
          </div>

          <div className="space-y-3">
            {found.map((style) => (
              <StyleBlock
                key={style.style_id}
                style={style}
                // One style asked for is one style opened. Forty are a list.
                defaultOpen={found.length === 1}
              />
            ))}
          </div>

          {data?.truncated ? (
            <p className="text-center text-xs text-muted-foreground">
              Showing the {found.length} most recently worked-on styles of {data.totals.styles}.
              Narrow the filters to reach the rest.
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}
