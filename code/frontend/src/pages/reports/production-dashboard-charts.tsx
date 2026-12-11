import { useEffect, useRef, useState, type ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"

import { compact } from "./production-dashboard-format"

/**
 * The production dashboard's charts, in the application's own hand.
 *
 * Plain elements rather than a charting library: there are four shapes here — a
 * meter against a limit, a filled trend line, a ranked bar and a small share
 * meter — and each is a few dozen lines. One series colour throughout; the
 * status colours are kept for the one thing that is a status, a gauge group
 * booked past its capacity, and always arrive with an icon and words so colour
 * is never the only signal.
 */

/** Gridlines land on round numbers: steps of 1, 2, 2.5 or 5 × 10ⁿ. */
function niceStep(raw: number) {
  if (raw <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(raw))
  const fraction = raw / power
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
  return nice * power
}

function scale(max: number, ticks = 4) {
  const step = niceStep(Math.max(max, Number.EPSILON) / ticks)
  return { step, top: step * ticks }
}

/** The drawn size of a box, so an SVG is laid out in real pixels and its text never stretches. */
function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const node = ref.current
    if (!node) return

    const observer = new ResizeObserver(([entry]) => {
      const box = entry.contentRect
      setSize({ width: Math.round(box.width), height: Math.round(box.height) })
    })

    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return [ref, size] as const
}

export function StatusChip({
  tone,
  icon: Icon,
  children,
}: {
  tone: "good" | "warning" | "critical"
  icon: LucideIcon
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
      <Icon className="size-3.5 shrink-0" style={{ color: `var(--viz-${tone})` }} aria-hidden />
      {children}
    </span>
  )
}

// ------------------------------------------------------------ meters

export type MeterRow = {
  key: string
  label: string
  /** Percent of the limit; above 100 is past it. */
  value: number | null
  detail?: ReactNode
  status?: ReactNode
  emphasis?: boolean
}

/**
 * Booked against capacity, one bar per gauge group.
 *
 * Every bar shares one scale, so 125% and 94% can be compared by length. The
 * scale runs past 100 when any group is over, the upright line marks capacity,
 * and the part beyond it is drawn in the critical colour after a small gap.
 */
export function CapacityMeters({ rows }: { rows: MeterRow[] }) {
  const scaleMax = Math.max(100, ...rows.map((row) => row.value ?? 0))
  const at = (value: number) => `${(value / scaleMax) * 100}%`

  return (
    <div className="space-y-4">
      {rows.map((row) => {
        const value = row.value ?? 0
        const over = value > 100

        return (
          <div key={row.key} className={cn("space-y-1.5", row.emphasis && "border-t border-border pt-4")}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className={cn("text-sm", row.emphasis ? "font-semibold" : "font-medium")}>{row.label}</span>
              <span className="flex items-center gap-2 text-sm">
                {row.status}
                <span className="font-semibold tabular-nums">
                  {row.value === null ? "—" : `${row.value.toFixed(1)}%`}
                </span>
              </span>
            </div>
            <div
              className="relative h-2.5 rounded-full bg-muted"
              role="meter"
              aria-label={`${row.label} booked`}
              aria-valuemin={0}
              aria-valuemax={scaleMax}
              aria-valuenow={value}
              aria-valuetext={row.value === null ? "No capacity" : `${row.value.toFixed(1)} percent`}
            >
              <span
                className={cn("absolute inset-y-0 left-0 bg-[var(--series-1)]", over ? "rounded-l-full" : "rounded-full")}
                style={{ width: at(Math.min(value, 100)) }}
              />
              {over ? (
                <span
                  className="absolute inset-y-0 rounded-r-full bg-[var(--viz-critical)]"
                  style={{ left: `calc(${at(100)} + 2px)`, width: `calc(${at(value - 100)} - 2px)` }}
                />
              ) : null}
              {scaleMax > 100 ? (
                <span className="absolute -inset-y-1 w-px bg-foreground/60" style={{ left: at(100) }} aria-hidden />
              ) : null}
            </div>
            {row.detail ? <p className="text-xs text-muted-foreground">{row.detail}</p> : null}
          </div>
        )
      })}
      {scaleMax > 100 ? (
        <p className="text-[11px] text-muted-foreground">The upright line is 100% of capacity.</p>
      ) : null}
    </div>
  )
}

/**
 * A small share meter for a table cell: production machines against the floor.
 *
 * A share can run past its limit — a buyer who ordered more than they held time
 * for — so the bar takes what it can draw and `display` says what it really is.
 */
export function ShareMeter({ value, label, display }: { value: number; label: string; display?: number }) {
  const shown = display ?? value

  return (
    <div className="flex items-center gap-2">
      <span
        className="h-2 w-20 shrink-0 rounded-full bg-muted"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value)}
      >
        <span className="block h-full rounded-full bg-[var(--series-1)]" style={{ width: `${value}%` }} />
      </span>
      <span className="text-xs tabular-nums">{shown.toFixed(1)}%</span>
    </div>
  )
}

// ------------------------------------------------------------ trend

export type Point = { key: string; label: string; value: number; detail?: ReactNode }

/**
 * One month per point, with the area beneath it filled.
 *
 * The latest month and the largest carry a figure on the chart; the rest are a
 * hover or a keyboard focus away, and all of them are in the table view.
 */
export function TrendChart({
  points,
  format,
  ariaLabel,
}: {
  points: Point[]
  format: (value: number) => string
  ariaLabel: string
}) {
  const [ref, { width, height }] = useBoxSize<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const pad = { top: 16, right: 14, bottom: 26, left: 54 }
  const plotWidth = Math.max(width - pad.left - pad.right, 10)
  const plotHeight = Math.max(height - pad.top - pad.bottom, 10)
  const { step, top } = scale(Math.max(0, ...points.map((p) => p.value)))
  const x = (i: number) => pad.left + (points.length <= 1 ? plotWidth / 2 : (plotWidth * i) / (points.length - 1))
  const y = (value: number) => pad.top + plotHeight - (value / top) * plotHeight
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.value)}`).join(" ")
  const area = points.length
    ? `${line} L${x(points.length - 1)},${pad.top + plotHeight} L${x(0)},${pad.top + plotHeight} Z`
    : ""
  const labelled = new Set([points.length - 1, points.findIndex((p) => p.value === Math.max(...points.map((q) => q.value)))])

  return (
    <div className="relative">
      <div className="h-56" ref={ref}>
        {width > 0 ? (
          <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full" role="img" aria-label={ariaLabel}>
            {[0, 1, 2, 3, 4].map((i) => {
              const value = step * i
              return (
                <g key={i}>
                  <line
                    x1={pad.left}
                    x2={width - pad.right}
                    y1={y(value)}
                    y2={y(value)}
                    stroke="var(--viz-grid)"
                    strokeWidth={1}
                  />
                  <text
                    x={pad.left - 8}
                    y={y(value) + 3}
                    textAnchor="end"
                    className="fill-muted-foreground text-[10px] tabular-nums"
                  >
                    {compact(value)}
                  </text>
                </g>
              )
            })}
            {area ? <path d={area} fill="var(--series-1)" opacity={0.12} /> : null}
            <path d={line} fill="none" stroke="var(--series-1)" strokeWidth={2.5} strokeLinejoin="round" />
            {points.map((p, i) => (
              <g key={p.key}>
                <circle cx={x(i)} cy={y(p.value)} r={active === i ? 5 : 3} fill="var(--series-1)" />
                {labelled.has(i) && p.value > 0 ? (
                  <text
                    x={x(i)}
                    y={y(p.value) - 10}
                    textAnchor="middle"
                    className="fill-foreground text-[11px] font-medium tabular-nums"
                  >
                    {format(p.value)}
                  </text>
                ) : null}
              </g>
            ))}
            {points.map((p, i) => (
              <rect
                key={`${p.key}-hit`}
                x={x(i) - plotWidth / Math.max(points.length * 2, 1)}
                y={pad.top}
                width={Math.max(plotWidth / Math.max(points.length, 1), 12)}
                height={plotHeight}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={`${p.label}: ${format(p.value)}`}
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              />
            ))}
            {points.map((p, i) => (
              <text
                key={`${p.key}-x`}
                x={x(i)}
                y={height - 8}
                textAnchor="middle"
                className="fill-muted-foreground text-[10px]"
              >
                {p.label}
              </text>
            ))}
          </svg>
        ) : null}
      </div>
      {active !== null ? (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: `${((active + 0.5) / points.length) * 100}%` }}
          role="status"
        >
          <p className="font-medium">{points[active].label}</p>
          <p className="tabular-nums">{format(points[active].value)}</p>
          {points[active].detail ? <div className="text-muted-foreground">{points[active].detail}</div> : null}
        </div>
      ) : null}
    </div>
  )
}

// ------------------------------------------------------------ ranked bars

export function RankedBars({
  rows,
  format,
}: {
  rows: { key: string; label: string; value: number; hint?: string }[]
  format: (value: number) => string
}) {
  const max = Math.max(0, ...rows.map((row) => row.value))

  return (
    <ol className="space-y-2.5">
      {rows.map((row) => (
        <li
          key={row.key}
          className="grid grid-cols-[minmax(0,8.5rem)_1fr_auto] items-center gap-3 text-sm"
          title={row.hint}
        >
          <span className="truncate">{row.label}</span>
          <span className="h-2.5 rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-[var(--series-1)]"
              style={{ width: `${max > 0 ? (row.value / max) * 100 : 0}%` }}
            />
          </span>
          <span className="text-right tabular-nums text-muted-foreground">{format(row.value)}</span>
        </li>
      ))}
    </ol>
  )
}

/** Chart or table: every chart here has a table beside it. */
export function ViewToggle({ table, onChange }: { table: boolean; onChange: (table: boolean) => void }) {
  return (
    <div role="group" aria-label="Show as" className="inline-flex rounded-md border border-input p-0.5">
      {[
        { label: "Chart", value: false },
        { label: "Table", value: true },
      ].map((option) => (
        <button
          key={option.label}
          type="button"
          aria-pressed={table === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded px-2.5 py-1 text-xs font-medium transition-colors",
            table === option.value ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
