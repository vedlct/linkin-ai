import {
  ArrowLeft,
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  FileUp,
  Sparkles,
} from "lucide-react"
import { Tabs } from "radix-ui"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  Controller,
  useForm,
  useWatch,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from "react-hook-form"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"

import { ComposeField } from "@/components/shared/compose-field"
import { LoadingState } from "@/components/shared/loading-state"
import { APP_NAME } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import {
  ENTRY_SECTIONS,
  SECTION_ICONS,
  SECTION_TONES,
  STATUS_TONES,
  statusTone,
  type EntryField,
  type EntrySection,
  type EntryTone,
} from "@/lib/po-entry-layout"
import { useAuth } from "@/hooks/use-auth"
import { companyForFactory, factoryLabel, useCompanySwitch } from "@/lib/company"
import {
  LEAD_TIMES,
  WORKED_OUT_COLUMNS,
  daysBetween,
  emptyOrderForm,
  monthOf,
  getOrderFormValues,
  getReadingFormValues,
  messageOf,
  toOrderRequest,
  type PurchaseOrderFormValues,
} from "@/lib/po-entry"
import { cn } from "@/lib/utils"
import {
  useCreateMerchandiseOrderMutation,
  useGetPoDocumentQuery,
  useGetPoFormQuery,
  useGetPurchaseOrderByIdQuery,
  useGetReferenceDataQuery,
  useUpdateMerchandiseOrderMutation,
  type ComposePart,
  type PoDocument,
  type PoFormField,
  type ReferenceData,
} from "@/services/linkin-api"
import type { SchedulePendingChange } from "@/types/modules"
import { ReadBuyerPoCard } from "@/pages/merchandise/ReadBuyerPoCard"
import { buyerPoDraftItems, groupBuyerPoReadings, type BuyerPoDraft } from "@/lib/buyer-po-batch"
import { stylesOf } from "@/lib/po-styles"

/**
 * Creating or editing a purchase order, on a page of its own.
 *
 * Laid out as the GM's field sheet reads (see po-entry-layout): every master
 * schedule column under the heading the sheet gives it and what it stands for,
 * numbered as the sheet numbers them, coloured by the part of the order it is
 * about. Beside the form, the row as it will stand on the master schedule.
 */

/** The unit a number is counted in, shown inside its box. */
const UNITS: Record<string, string> = {
  order_qty: "pcs",
  lead_time_local_days: "days",
  lead_time_import_days: "days",
  costing_minutes: "min",
}

const CONTROL =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none transition placeholder:text-muted-foreground/70 focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60 dark:[color-scheme:dark]"

/** The Excel fields, in the sheet's numbering, for the count and the row preview. */
const SHEET_FIELDS: EntryField[] = ENTRY_SECTIONS.flatMap((section) => [
  ...section.fields,
  ...(section.pairs?.local ?? []),
  ...(section.pairs?.imported ?? []),
])
  .filter((field) => field.sl !== undefined)
  .sort((a, b) => (a.sl ?? 0) - (b.sl ?? 0))

type Kind =
  | { kind: "reference"; options: { value: string; label: string }[] }
  | { kind: "compose"; parts: ComposePart[] }
  | { kind: "pills"; options: string[] }
  | { kind: "text"; suggestions?: string[] }
  | { kind: "number" }
  | { kind: "date" }
  | { kind: "textarea" }
  | { kind: "worked" }
  | { kind: "month" }
  | { kind: "lead"; from: string }

/** The month sheets to pick from: a year back to two years ahead, and the one already chosen. */
function monthChoices(value: string) {
  const now = new Date()
  const months = Array.from({ length: 37 }, (_, i) =>
    new Date(Date.UTC(now.getFullYear(), now.getMonth() - 12 + i, 1)).toISOString().slice(0, 10)
  )
  if (value && !months.includes(value)) months.push(value)
  return months.sort()
}

const monthName = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })

function kindOf(
  key: string,
  field: PoFormField | undefined,
  reference: ReferenceData | undefined
): Kind {
  const asOptions = (list: ReferenceData[string] | undefined) =>
    (list ?? []).map((option) => ({
      value: String(option.id),
      label: option.name ?? option.code ?? String(option.id),
    }))

  if (key === "buyerId")
    return { kind: "reference", options: asOptions(reference?.buyers) }
  if (key === "styleId")
    return { kind: "reference", options: asOptions(reference?.styles) }
  if (field?.maps_to_column && WORKED_OUT_COLUMNS.has(field.maps_to_column))
    return { kind: "worked" }
  if (key === "schedule_month") return { kind: "month" }
  if (LEAD_TIMES[key]) return { kind: "lead", from: LEAD_TIMES[key] }

  const options = field?.options
  if (Array.isArray(options)) return { kind: "pills", options }
  if (options && "compose" in options)
    return { kind: "compose", parts: options.compose }
  if (options && "suggest" in options)
    return { kind: "text", suggestions: options.suggest }
  if (key === "gauge") {
    return {
      kind: "text",
      suggestions: (reference?.gauges ?? []).map((g) =>
        (g.name ?? g.code ?? "").replace(/\s*GG$/i, "")
      ),
    }
  }

  switch (field?.data_type) {
    case "number":
    case "money":
      return { kind: "number" }
    case "date":
      return { kind: "date" }
    case "longtext":
      return { kind: "textarea" }
    default:
      return { kind: "text" }
  }
}

/** The buyer PO this form was filled from: what it said, so each box can be checked against it. */
function ReadingBanner({
  reading,
  style,
  styleLink,
  draft,
}: {
  reading: PoDocument
  style: string | null
  styleLink?: (style: string) => string
  draft?: BuyerPoDraft
}) {
  const styles = stylesOf(reading)
  const lines = reading.lines.filter(
    (line) =>
      (line.quantity ?? 0) > 0 &&
      (!style || (line.style_no ?? "").trim() === style)
  )
  const colours = [
    ...new Set(lines.map((line) => line.colour_text?.trim() || "—")),
  ]
  const sizes = [...new Set(lines.map((line) => line.size_text?.trim() || "—"))]
  const at = (colour: string, size: string) =>
    lines
      .filter(
        (line) =>
          (line.colour_text?.trim() || "—") === colour &&
          (line.size_text?.trim() || "—") === size
      )
      .reduce((sum, line) => sum + (line.quantity ?? 0), 0)
  const total = lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0)
  const unsure = reading.fields.filter(
    (field) =>
      field.value &&
      field.confidence !== null &&
      field.confidence < 80 &&
      field.section !== "schedule"
  )

  return (
    <section className="overflow-hidden rounded-3xl border border-sky-200 bg-sky-50/60 shadow-sm dark:border-sky-400/25 dark:bg-sky-400/5">
      <div className="flex flex-wrap items-center gap-3 border-b border-sky-200 px-5 py-3 dark:border-sky-400/25">
        <span className="grid size-9 place-items-center rounded-xl bg-sky-600 text-white">
          <FileUp className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">
            {draft && draft.sources.length > 1
              ? `Filled from ${draft.sources.length} merged buyer POs`
              : `Filled from the buyer PO · ${reading.file_name ?? ""}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {reading.buyer ??
              reading.detected_buyer_text ??
              "Buyer not recognised"}
            {!draft && reading.po_number ? ` · PO ${reading.po_number}` : ""}
            {(draft?.style || style) ? ` · style ${draft?.style || style}` : ""} — check the form against the source before saving.
          </p>
        </div>
        {!draft ? <Link
          to="/merchandise/orders/new?upload=1"
          className="inline-flex items-center gap-1 rounded-xl border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-50 dark:border-sky-400/30 dark:bg-transparent dark:text-sky-200"
        >
          <FileUp className="size-3.5" aria-hidden />
          Read another PO
        </Link> : null}
      </div>
      {draft ? (
        <ul className="space-y-1 border-b border-sky-200 px-5 py-3 text-xs dark:border-sky-400/25" aria-label="Source buyer POs">
          {draft.sources.map(({ id, document, quantity }) => (
            <li key={id}>
              {document.po_number ? `PO ${document.po_number} · ` : ""}
              {document.file_name ?? `File ${document.file_id}`} · {quantity === null ? "Quantity unread" : `${quantity.toLocaleString()} pcs`}
              {document.delivery_date ? ` · Delivery ${document.delivery_date.slice(0, 10)}` : ""}
              {document.unit_price != null ? ` · Unit price ${[document.currency_code, document.unit_price].filter(Boolean).join(" ")}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {styleLink && styles.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-sky-200 px-5 py-2.5 text-xs dark:border-sky-400/25">
          <span className="mr-1 font-semibold">
            {styles.length} styles on this PO — an order each:
          </span>
          {styles.map((each) => (
            <Link
              key={each}
              to={styleLink(each)}
              replace
              className={cn(
                "rounded-full border px-2.5 py-1 font-semibold transition",
                each === style
                  ? "border-sky-600 bg-sky-600 text-white"
                  : "border-sky-300 bg-white text-sky-800 hover:bg-sky-50 dark:border-sky-400/30 dark:bg-transparent dark:text-sky-200"
              )}
            >
              {each}
            </Link>
          ))}
        </div>
      ) : null}
      <div className="grid gap-4 p-5 lg:grid-cols-2">
        {lines.length > 0 ? (
          <div className="min-w-0 space-y-1.5">
            <p className="text-xs font-semibold">
              Colours &amp; sizes{" "}
              <span className="font-normal text-muted-foreground">
                · {total.toLocaleString()} pcs
              </span>
            </p>
            <div className="overflow-x-auto rounded-xl border border-sky-200 bg-background dark:border-sky-400/25">
              <table className="w-full text-xs tabular-nums">
                <thead>
                  <tr className="bg-sky-100/70 dark:bg-sky-400/10">
                    <th className="px-2 py-1.5 text-left font-semibold">
                      Colour
                    </th>
                    {sizes.map((size) => (
                      <th
                        key={size}
                        className="px-2 py-1.5 text-right font-semibold"
                      >
                        {size}
                      </th>
                    ))}
                    <th className="px-2 py-1.5 text-right font-semibold">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {colours.slice(0, 30).map((colour) => (
                    <tr
                      key={colour}
                      className="border-t border-sky-100 dark:border-sky-400/15"
                    >
                      <td
                        className="max-w-[10rem] truncate px-2 py-1"
                        title={colour}
                      >
                        {colour}
                      </td>
                      {sizes.map((size) => {
                        const qty = at(colour, size)
                        return (
                          <td
                            key={size}
                            className={cn(
                              "px-2 py-1 text-right",
                              !qty && "text-muted-foreground/50"
                            )}
                          >
                            {qty ? qty.toLocaleString() : "·"}
                          </td>
                        )
                      })}
                      <td className="px-2 py-1 text-right font-semibold">
                        {sizes
                          .reduce((sum, size) => sum + at(colour, size), 0)
                          .toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No colour and size lines were read.
          </p>
        )}
        <div className="min-w-0 space-y-2 text-xs">
          {unsure.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
              <p className="font-semibold">
                Check these — the reader was not sure
              </p>
              <p className="mt-1">
                {unsure
                  .map((field) => `${field.label}: ${field.value}`)
                  .join(" · ")}
              </p>
            </div>
          ) : null}
          {reading.warnings.map((warning) => (
            <p
              key={warning}
              className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
            >
              {warning}
            </p>
          ))}
        </div>
      </div>
    </section>
  )
}

function SchedulePendingNotice({
  changes,
}: {
  changes: SchedulePendingChange[]
}) {
  return (
    <div className="rounded-2xl border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-950 dark:border-orange-400/40 dark:bg-orange-400/10 dark:text-orange-100">
      <p className="font-semibold">Waiting for the GM's approval</p>
      <p className="mt-0.5 text-xs opacity-80">
        These changes are not on the order or the master schedule yet. The form
        shows what is approved.
      </p>
      <ul className="mt-2 space-y-0.5 text-xs">
        {changes.map((change) => (
          <li key={change.request_id}>
            <span className="font-semibold">{change.head}</span>
            {change.kind === "new_row"
              ? " — new order"
              : change.kind === "remove_row"
                ? " — asked to take off the schedule"
                : ` → ${change.new_value ?? "(blank)"}`}
            {change.requested_by ? (
              <span className="opacity-70"> · {change.requested_by}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

type FieldProps = {
  entry: EntryField
  field: PoFormField | undefined
  tone: EntryTone
  reference: ReferenceData | undefined
  register: UseFormRegister<PurchaseOrderFormValues>
  control: Control<PurchaseOrderFormValues>
  workedMinutes: number | undefined
  errors: FieldErrors<PurchaseOrderFormValues>
}

/**
 * Whether the page asks for a field before saving. The catalogue says, except
 * for the PO number: typed by hand, an order left without one is numbered from
 * the company's own series.
 */
function isRequired(key: string, field: PoFormField | undefined) {
  if (key === "buyerId") return true
  // BYR NAME is whose order it is: the buyer is read from it.
  if (key === "schedule_buyer_label") return true
  if (key === "po_number") return false
  return field?.is_required === true
}

/** One field: its number and both names above, the box below. */
function EntryFieldBlock({
  entry,
  field,
  tone,
  reference,
  register,
  control,
  workedMinutes,
  errors,
}: FieldProps) {
  const kind = kindOf(entry.key, field, reference)
  const id = `po-${entry.key}`
  const required = isRequired(entry.key, field)
  const missing = errors[entry.key] !== undefined
  const rule = required ? { required: true } : {}
  const colours = SECTION_TONES[tone]
  const title = entry.head ?? entry.full ?? field?.label ?? entry.key
  const subtitle = entry.head ? entry.full : undefined
  const wide = entry.wide || kind.kind === "compose" || kind.kind === "textarea"

  return (
    <div className={cn("space-y-1", wide && "col-span-full")}>
      <div
        className="flex items-start gap-1.5"
        title={
          [subtitle, field?.help_text].filter(Boolean).join(" — ") || undefined
        }
      >
        {entry.sl !== undefined ? (
          <span
            className={cn(
              "inline-flex h-4 min-w-5 shrink-0 items-center justify-center rounded px-1 text-[10px] font-bold tabular-nums",
              colours.sl
            )}
            title="Number on the field sheet"
          >
            {entry.sl}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <label
            htmlFor={id}
            className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-semibold"
          >
            <span
              className={entry.head ? "tracking-tight uppercase" : undefined}
            >
              {title}
            </span>
            {required ? <span className="text-rose-600">*</span> : null}
            {entry.fromBuyerPo ? (
              <span className="rounded-full border border-sky-200 bg-sky-50 px-1.5 text-[9px] font-semibold tracking-wide text-sky-700 uppercase dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200">
                PO
              </span>
            ) : null}
            {kind.kind === "worked" || kind.kind === "lead" ? (
              <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-violet-700 uppercase dark:border-violet-400/30 dark:bg-violet-400/10 dark:text-violet-200">
                Auto
              </span>
            ) : null}
          </label>
          {subtitle ? (
            <p className="truncate text-[11px] text-muted-foreground">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>

      {kind.kind === "reference" ? (
        <select
          id={id}
          {...register(entry.key, rule)}
          aria-invalid={missing}
          className={cn(
            CONTROL,
            missing && "border-rose-500 ring-2 ring-rose-500/20"
          )}
        >
          <option value="">— choose —</option>
          {kind.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : kind.kind === "compose" ? (
        <Controller
          control={control}
          name={entry.key}
          render={({ field: f }) => (
            <ComposeField
              id={id}
              parts={kind.parts}
              value={f.value ?? ""}
              onChange={f.onChange}
            />
          )}
        />
      ) : kind.kind === "pills" ? (
        <Controller
          control={control}
          name={entry.key}
          render={({ field: f }) => (
            <PillPicker
              id={id}
              options={kind.options}
              value={f.value ?? ""}
              onChange={f.onChange}
            />
          )}
        />
      ) : kind.kind === "month" ? (
        <Controller
          control={control}
          name={entry.key}
          render={({ field: f }) => (
            <select
              id={id}
              value={f.value ?? ""}
              onChange={(event) => f.onChange(event.target.value)}
              className={cn(CONTROL, f.value ? "font-semibold" : "text-muted-foreground")}
            >
              <option value="">— choose a month —</option>
              {monthChoices(f.value ?? "").map((month) => (
                <option key={month} value={month}>
                  {monthName(month)}
                </option>
              ))}
            </select>
          )}
        />
      ) : kind.kind === "lead" ? (
        <LeadTimeBox id={id} name={entry.key} from={kind.from} control={control} />
      ) : kind.kind === "worked" ? (
        <div
          id={id}
          className="flex h-9 items-center justify-between rounded-lg border border-dashed border-violet-300 bg-violet-50/60 px-3 dark:border-violet-400/30 dark:bg-violet-400/5"
        >
          <span className="flex items-center gap-1.5 text-xs text-violet-700 dark:text-violet-300">
            <Calculator className="size-3.5" aria-hidden />
            ORDER QTY × SMPL/COSTING MIN
          </span>
          <span className="text-base font-bold text-violet-900 tabular-nums dark:text-violet-100">
            {workedMinutes !== undefined
              ? workedMinutes.toLocaleString("en-US")
              : "—"}
          </span>
        </div>
      ) : kind.kind === "textarea" ? (
        <textarea
          id={id}
          rows={2}
          {...register(entry.key, rule)}
          className={cn(CONTROL, "h-auto py-1.5")}
        />
      ) : (
        <div className="relative">
          <input
            id={id}
            type={
              kind.kind === "number"
                ? "number"
                : kind.kind === "date"
                  ? "date"
                  : "text"
            }
            step={kind.kind === "number" ? "any" : undefined}
            min={kind.kind === "number" ? 0 : undefined}
            list={
              kind.kind === "text" && kind.suggestions?.length
                ? `${id}-list`
                : undefined
            }
            placeholder={
              kind.kind === "text" && kind.suggestions?.length
                ? "Type to search the list, or write a new one"
                : entry.key === "po_number"
                  ? "Leave empty to number it automatically"
                  : undefined
            }
            {...register(entry.key, rule)}
            aria-invalid={missing}
            className={cn(
              CONTROL,
              UNITS[entry.key] && "pr-12",
              kind.kind === "number" && "tabular-nums",
              missing && "border-rose-500 ring-2 ring-rose-500/20"
            )}
          />
          {UNITS[entry.key] ? (
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
              {UNITS[entry.key]}
            </span>
          ) : null}
          {kind.kind === "text" && kind.suggestions?.length ? (
            <datalist id={`${id}-list`}>
              {kind.suggestions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          ) : null}
        </div>
      )}

      {missing ? (
        <p className="text-xs font-medium text-rose-600">Needed to save.</p>
      ) : null}
    </div>
  )
}

/** LT FOR LOC / IMP YRN: worked out from the two dates, shown and sent, not typed. */
function LeadTimeBox({
  id,
  name,
  from,
  control,
}: {
  id: string
  name: string
  from: string
  control: Control<PurchaseOrderFormValues>
}) {
  const [days, start, shipment] = useWatch({ control, name: [name, from, "delivery_date"] }) as string[]
  const counted = daysBetween(start, shipment)

  return (
    <div className="space-y-1">
      <div
        id={id}
        className="flex h-9 items-center justify-between gap-2 rounded-lg border border-dashed border-violet-300 bg-violet-50/60 px-3 dark:border-violet-400/30 dark:bg-violet-400/5"
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] text-violet-700 dark:text-violet-300">
          <Calculator className="size-3.5 shrink-0" aria-hidden />
          PO Shipment Date − start date
        </span>
        <span className="shrink-0 text-base font-bold text-violet-900 tabular-nums dark:text-violet-100">
          {days ? `${days} days` : "—"}
        </span>
      </div>
      {counted !== null && counted < 0 ? (
        <p className="text-xs font-medium text-rose-600">The PO Shipment Date is before the start date.</p>
      ) : counted === null && !days ? (
        <p className="text-[11px] text-muted-foreground">Fills in once both dates are set.</p>
      ) : null}
    </div>
  )
}

/** A short list, as a dropdown — a value the list no longer has stays, and shows. */
function PillPicker({
  id,
  options,
  value,
  onChange,
}: {
  id: string
  options: string[]
  value: string
  onChange: (value: string) => void
}) {
  const all = value && !options.includes(value) ? [...options, value] : options
  const tone = STATUS_TONES[statusTone(value)]

  return (
    <span className="relative block">
      {value ? (
        <span
          className={cn(
            "pointer-events-none absolute top-1/2 left-2.5 size-2 -translate-y-1/2 rounded-full",
            tone.dot
          )}
          aria-hidden
        />
      ) : null}
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          CONTROL,
          value ? "pl-6 font-semibold" : "text-muted-foreground"
        )}
      >
        <option value="">— choose —</option>
        {all.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </span>
  )
}

/** A section card: coloured band, icon, title, and its fields in two columns. */
function SectionCard({
  section,
  filled,
  total,
  children,
}: {
  section: Pick<EntrySection, "id" | "title" | "blurb" | "tone">
  filled: number
  total: number
  children: ReactNode
}) {
  const colours = SECTION_TONES[section.tone]
  const Icon = SECTION_ICONS[section.id] ?? Sparkles

  return (
    <section
      id={`section-${section.id}`}
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm"
    >
      <header
        className={cn(
          "flex items-center gap-2.5 bg-gradient-to-r px-4 py-2",
          colours.band
        )}
      >
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-lg shadow-sm",
            colours.icon
          )}
        >
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight">
            {section.title}
          </h2>
          <p className="truncate text-[11px] text-muted-foreground">
            {section.blurb}
          </p>
        </div>
        {total > 0 ? (
          <span
            className={cn(
              "shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums",
              colours.chip
            )}
          >
            {filled}/{total}
          </span>
        ) : null}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

export function PoEntryPage() {
  const { id } = useParams<{ id: string }>()
  const editing = id !== undefined
  const navigate = useNavigate()

  const { data: poForm, isLoading: loadingForm } = useGetPoFormQuery(undefined)
  const { data: reference, isLoading: loadingReference } =
    useGetReferenceDataQuery("buyers,styles,gauges,brands")
  const {
    data: order,
    isLoading: loadingOrder,
    error: orderError,
  } = useGetPurchaseOrderByIdQuery(id ?? "", {
    skip: !editing,
  })

  // A buyer PO the reader read, opened here from My PO: ?reading=<id>&style=<one of its styles>.
  const [search] = useSearchParams()
  const { user } = useAuth()
  const readingId = editing ? 0 : Number(search.get("reading") ?? 0)
  const uploadMode = !editing && !readingId && search.get("upload") === "1"
  const readingStyle = search.get("style")
  const merchandiser = search.get("merch") || user?.name || ""
  // Back to where the order was opened from: My PO, or the PO list.
  const fromMyPo = search.get("back") === "my-po"
  const backTo = fromMyPo ? "/merchandise/my-po" : "/merchandise"
  const { data: reading, isLoading: loadingReading } = useGetPoDocumentQuery(
    readingId,
    { skip: !readingId }
  )

  const [createOrder, { isLoading: creating }] =
    useCreateMerchandiseOrderMutation()
  const [updateOrder, { isLoading: updating }] =
    useUpdateMerchandiseOrderMutation()
  const { switchTo } = useCompanySwitch()

  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    reset,
    control,
    formState: { errors },
  } = useForm<PurchaseOrderFormValues>({ defaultValues: emptyOrderForm })
  const values = useWatch({ control }) as PurchaseOrderFormValues

  // The month sheet follows the PO Shipment Date until somebody picks another.
  const followedMonth = useRef("")
  useEffect(() => {
    const month = monthOf(values.delivery_date)
    const chosen = getValues("schedule_month") ?? ""
    if (month && chosen !== month && (chosen === "" || chosen === followedMonth.current)) {
      setValue("schedule_month", month, { shouldDirty: true })
    }
    followedMonth.current = month
  }, [values.delivery_date, getValues, setValue])

  // LT FOR LOC / IMP YRN: PO Shipment Date less the yarn's production start.
  const { delivery_date: shipment, projected_local_start: localStart, projected_import_start: importStart } = values
  useEffect(() => {
    const starts: Record<string, string | undefined> = {
      projected_local_start: localStart,
      projected_import_start: importStart,
    }
    for (const [key, from] of Object.entries(LEAD_TIMES)) {
      const days = daysBetween(starts[from], shipment)
      if (days === null) continue
      const next = days >= 0 ? String(days) : ""
      if ((getValues(key) ?? "") !== next) setValue(key, next, { shouldDirty: true })
    }
  }, [shipment, localStart, importStart, getValues, setValue])
  // Local yarn, imported, or both: chosen first, so only that half is asked.
  const [yarnSource, setYarnSource] = useState<
    "local" | "imported" | "both" | null
  >(null)
  const batchDocuments = useRef<PoDocument[]>([])
  const savedSources = useRef(new Set<string>())
  const draftEdits = useRef(new Map<string, { fields: PurchaseOrderFormValues; yarnSource: typeof yarnSource }>())
  const [drafts, setDrafts] = useState<BuyerPoDraft[]>([])
  const [activeDraftId, setActiveDraftId] = useState("")
  const [batchReading, setBatchReading] = useState(false)
  const draftIndex = uploadMode ? drafts.findIndex((draft) => draft.id === activeDraftId) : -1
  const activeDraft = drafts[draftIndex]

  // The row's colour: every colour and the red lettering for management, the
  // GM and the administrator; YELLOW (new insert) or BLUE (amendment) for a merchandiser.
  const everyColour = ["super_admin", "gm_boss", "management_user"].includes(user?.role ?? "")
  const fields = useMemo(() => {
    const available = (poForm?.fields ?? [])
      .filter((field) => !field.is_line_field)
      .filter((field) => everyColour || field.field_key !== "schedule_awareness")
      .map((field) =>
        !everyColour && field.field_key === "schedule_highlight"
          ? { ...field, options: ["new-insert", "amendment"] }
          : field
      )
    const shipment = available.find((field) => field.field_key === "delivery_date")
    if (shipment && !available.some((field) => field.field_key === "ccd")) {
      available.push({ ...shipment, field_key: "ccd", label: "CCD Date", maps_to_column: "ccd", is_required: false })
    }
    return available
  }, [poForm?.fields, everyColour])
  const byKey = useMemo(
    () => new Map(fields.map((field) => [field.field_key, field])),
    [fields]
  )
  const buyerLabels = useMemo(() => {
    const options = byKey.get("schedule_buyer_label")?.options
    return options && "suggest" in options ? options.suggest.map(String) : []
  }, [byKey])

  const defaultsFor = (draft: BuyerPoDraft) => {
    const defaults = getReadingFormValues(draft.reading, fields, reference, {
      merchandiser,
      labels: buyerLabels,
    })
    defaults.order_qty = draft.quantity === null ? "" : String(draft.quantity)
    if ("composition" in defaults && (draft.composition || draft.sources.length > 1)) defaults.composition = draft.composition
    if ("schedule_yarn_composition" in defaults && draft.sources.length > 1) defaults.schedule_yarn_composition = draft.composition
    if (draft.needsNewNumber) {
      const sourceNote = draft.poNumbers.length > 0 ? `BUYER PO: ${draft.poNumbers.join(", ")}` : ""
      const existingNote = draft.reading.fields.find((field) => field.field_key === "remarks")?.value?.trim()
      defaults.po_number = ""
      const remarks = [sourceNote, existingNote].filter(Boolean).join("\n")
      defaults.remarks = remarks.length <= 1000 ? remarks : existingNote ?? ""
    }
    if (draft.sources.length > 1) {
      const documents = draft.sources.map(({ document }) => document)
      const inspections = new Set(documents.flatMap((document) =>
        document.fields.filter((field) => field.field_key === "inspection_date" && field.value).map((field) => field.value)
      ))
      if (inspections.size > 1) {
        defaults.inspection_date = ""
      }
      const currencies = new Set(documents.map((document) => document.currency_code).filter(Boolean))
      if (currencies.size > 1) defaults.currency = ""
      if (currencies.size > 1 || new Set(documents.flatMap((document) => document.unit_price == null ? [] : [Number(document.unit_price)])).size > 1) {
        defaults.unit_price = ""
      }
    }
    return defaults
  }

  const rememberDraft = () => {
    if (!activeDraft) return
    const defaults = defaultsFor(activeDraft)
    const fields = Object.fromEntries(Object.entries(getValues()).filter(([key, value]) => value !== defaults[key]))
    draftEdits.current.set(activeDraft.id, { fields, yarnSource })
  }

  const openDraft = (draft: BuyerPoDraft) => {
    const edits = draftEdits.current.get(draft.id)
    setActiveDraftId(draft.id)
    setYarnSource(edits?.yarnSource ?? null)
    reset({ ...defaultsFor(draft), ...edits?.fields })
  }

  const addReadings = (readings: PoDocument[]) => {
    const documents = new Map(batchDocuments.current.map((doc) => [doc.file_id, doc]))
    for (const reading of readings) documents.set(reading.file_id, reading)
    batchDocuments.current = [...documents.values()]
    const next = groupBuyerPoReadings(batchDocuments.current, savedSources.current)
    const selected = next.find((draft) => draft.id === activeDraftId) ?? next[0]
    if (!selected) return
    rememberDraft()
    setDrafts(next)
    openDraft(selected)
  }

  // The tab is named after the page, as PageHeader names every other one.
  const pageTitle = editing
    ? `Edit PO ${order?.poNumber ?? ""}`.trim()
    : readingId
      ? "New purchase order from the buyer PO"
      : "New purchase order"
  useEffect(() => {
    document.title = `${pageTitle} · ${APP_NAME}`
    return () => {
      document.title = APP_NAME
    }
  }, [pageTitle])

  // The order's values, once the order, the form and the lists are all in.
  const ready =
    !loadingForm &&
    !loadingReference &&
    (!editing || order !== undefined) &&
    (!readingId || !loadingReading)
  useEffect(() => {
    if (editing && order && poForm && reference) {
      reset(getOrderFormValues(order, reference, fields))
    }
  }, [editing, order, poForm, reference, fields, reset])

  // Or the reading's values, once the reading, the form and the lists are in.
  useEffect(() => {
    if (!editing && reading && poForm && reference) {
      reset(
        getReadingFormValues(reading, fields, reference, {
          style: readingStyle,
          merchandiser,
          labels: buyerLabels,
        })
      )
    }
  }, [editing, reading, poForm, reference, fields, readingStyle, merchandiser, buyerLabels, reset])

  const qty = Number(values.order_qty || 0)
  const minutes = Number(values.costing_minutes || 0)
  const workedMinutes =
    qty > 0 && minutes > 0 ? Math.round(qty * minutes * 100) / 100 : undefined

  const isFilled = (key: string) =>
    key === "total_minutes"
      ? workedMinutes !== undefined
      : String(values[key] ?? "").trim() !== ""
  const sheetFilled = SHEET_FIELDS.filter((field) => isFilled(field.key)).length
  const percent = Math.round((sheetFilled / SHEET_FIELDS.length) * 100)

  const onSubmit = async (submitted: PurchaseOrderFormValues) => {
    if (batchReading || creating || updating) return
    // A merchandiser's order is theirs: their name is the merchandiser, and
    // follows the dash in BYR NAME as the sheet writes it.
    if (!editing && user?.role === "merchandising_user" && user.name) {
      const me = user.name.trim().toUpperCase()
      const label = (submitted.schedule_buyer_label ?? "").trim()
      submitted = {
        ...submitted,
        merchandiser_name: me,
        schedule_buyer_label:
          label && !label.includes("- ")
            ? `${label.toUpperCase()}- ${me}`
            : label,
      }
    }

    const outcome = toOrderRequest(submitted, fields)

    if ("problem" in outcome) {
      toast.error(outcome.problem)
      return
    }

    const result = editing
      ? await updateOrder({ id: id!, ...outcome.request })
      : await createOrder({
          ...outcome.request,
          ...(activeDraft?.poNumbers.length ? { buyer_po_numbers: activeDraft.poNumbers } : {}),
          ...(activeDraft ? { buyer_po_sources: activeDraft.sources.map(({ document, styleKey }) => ({
            file_id: document.file_id,
            style_key: styleKey,
          })), items: buyerPoDraftItems(activeDraft, Number(outcome.request.order_qty)) } : {}),
        })

    if ("error" in result || !result.data) {
      toast.error(
        messageOf(
          "error" in result ? result.error : null,
          "The order could not be saved."
        )
      )
      return
    }

    const held = result.data.heldForApproval ?? []

    if (held.length > 0) {
      toast.success(`Purchase order ${result.data.poNumber} saved.`, {
        description: `Sent to the GM for approval before it reaches the master schedule: ${held
          .map((change) => change.head)
          .join(", ")}. Until then the order shows the approved values.`,
        duration: 9000,
      })
    } else {
      toast.success(
        `Purchase order ${result.data.poNumber} ${editing ? "updated" : "created"}.`,
        {
          description:
            backTo === "/merchandise/my-po"
              ? "It is on your month sheet, waiting for the GM."
              : undefined,
        }
      )
    }

    if (activeDraft) {
      for (const source of activeDraft.sources) savedSources.current.add(source.id)
      draftEdits.current.delete(activeDraft.id)
      const pending = drafts.filter((draft) => draft.id !== activeDraft.id)
      if (pending.length > 0) {
        setDrafts(pending)
        openDraft(pending[Math.min(draftIndex, pending.length - 1)])
        return
      }
    }

    // DSIL ORD put the order in the other factory's books: go there, so the
    // list it lands on shows it.
    const factory = companyForFactory(user, result.data.schedule?.factory)
    if (factory && factory.id !== user?.actingCompanyId && (await switchTo(factory))) {
      toast.info(`This PO runs in ${factoryLabel(factory)}, so you are now working in ${factoryLabel(factory)}.`, {
        description: "Switch back with the factory buttons at the top.",
        duration: 9000,
      })
    }
    navigate(backTo)
  }

  // A field left empty that the order needs: say which, and go to the first.
  const onInvalid = (invalid: FieldErrors<PurchaseOrderFormValues>) => {
    const keys = Object.keys(invalid)
    const names = keys.map((key) => {
      const placed = SHEET_FIELDS.find((entry) => entry.key === key)
      return (
        placed?.head ??
        (key === "buyerId" ? "Buyer" : (byKey.get(key)?.label ?? key))
      )
    })
    toast.error(`Fill in ${names.join(", ")} to save.`)
    window.setTimeout(
      () => document.getElementById(`po-${keys[0]}`)?.focus(),
      50
    )
  }

  if (!ready) {
    if (editing && orderError) {
      return (
        <div className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-100">
          This order could not be opened. It may have been withdrawn.{" "}
          <Link to="/merchandise" className="font-semibold underline">
            Back to the PO list
          </Link>
        </div>
      )
    }
    return <LoadingState />
  }

  const fieldProps = { reference, register, control, workedMinutes, errors }
  const busy = creating || updating || (editing && loadingOrder)

  const renderGrid = (
    entries: EntryField[],
    tone: EntryTone,
    narrow = false
  ) => (
    <div
      className={cn(
        "grid gap-x-4 gap-y-3 sm:grid-cols-2",
        !narrow && "xl:grid-cols-3"
      )}
    >
      {entries
        .filter(
          (entry) =>
            entry.key === "buyerId" ||
            entry.key === "styleId" ||
            byKey.has(entry.key)
        )
        .map((entry) => (
          <EntryFieldBlock
            key={entry.key}
            entry={entry}
            field={byKey.get(entry.key)}
            tone={tone}
            {...fieldProps}
          />
        ))}
    </div>
  )

  const countIn = (entries: EntryField[]) => {
    const counted = entries.filter(
      (entry) =>
        entry.key === "buyerId" ||
        entry.key === "styleId" ||
        byKey.has(entry.key)
    )
    return {
      filled: counted.filter((entry) => isFilled(entry.key)).length,
      total: counted.length,
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(onSubmit, onInvalid)(event)}
      className="space-y-4 pb-24"
    >
      {/* The hero: what this is, how far along, and the other way in. */}
      <div className="relative overflow-hidden rounded-3xl border border-indigo-200/70 bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 p-6 text-white shadow-lg shadow-indigo-600/20 dark:border-indigo-400/20">
        <div
          className="pointer-events-none absolute -top-16 -right-10 size-56 rounded-full bg-white/10 blur-2xl"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -bottom-20 left-1/3 size-56 rounded-full bg-emerald-300/20 blur-3xl"
          aria-hidden
        />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <Link
              to={backTo}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-white/80 transition hover:text-white"
            >
              <ArrowLeft className="size-3.5" aria-hidden />
              {fromMyPo ? "My PO" : "PO list"}
            </Link>
            <p className="text-xs font-semibold tracking-[0.18em] text-white/70 uppercase">
              Confirmed quantity · monthly input form
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
              {pageTitle}
            </h1>
            <p className="max-w-xl text-sm text-white/80">
              Fill in the master schedule's columns as the field sheet lists
              them. Each number matches the sheet. Status columns are picked,
              and the Excel cell is written for you.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end lg:flex-col lg:items-end">
            <div className="min-w-56 rounded-2xl bg-white/15 p-3 backdrop-blur">
              <div className="flex items-baseline justify-between gap-4 text-xs font-medium text-white/80">
                <span>Master schedule fields</span>
                <span className="text-lg font-bold text-white tabular-nums">
                  {sheetFilled}
                  <span className="text-xs font-medium text-white/70">
                    /{SHEET_FIELDS.length}
                  </span>
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full rounded-full bg-emerald-300 transition-all"
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {uploadMode ? (
        <ReadBuyerPoCard onRead={addReadings} onBusyChange={setBatchReading} disabled={busy} />
      ) : null}

      {activeDraft ? (
        <Tabs.Root
          value={activeDraft.id}
          activationMode="manual"
          onValueChange={(id) => {
            const selected = drafts.find((draft) => draft.id === id)
            if (!selected || busy || batchReading) return
            rememberDraft()
            openDraft(selected)
          }}
        >
          <Tabs.List aria-label="Buyer PO styles" className="flex gap-2 overflow-x-auto rounded-2xl border border-border bg-muted/40 p-2">
            {drafts.map((draft, index) => (
              <Tabs.Trigger
                key={draft.id}
                value={draft.id}
                id={`buyer-po-tab-${index}`}
                aria-controls="buyer-po-form"
                disabled={busy || batchReading}
                className="shrink-0 rounded-xl border border-transparent px-3 py-2 text-left text-sm text-muted-foreground transition hover:bg-background hover:text-foreground data-[state=active]:border-primary/30 data-[state=active]:bg-background data-[state=active]:text-foreground"
              >
                <span className="block font-semibold">{draft.style || "Style not read"}</span>
                <span className="block whitespace-nowrap text-xs">
                  Ship {draft.ccdDate || draft.shipmentDate || "—"}
                </span>
                <span className="block max-w-52 truncate text-xs">
                  {draft.sources.length > 1 ? `${draft.sources.length} POs · ${draft.sources[0].document.buyer ?? ""}` : draft.poNumbers[0] || draft.sources[0].document.file_name}
                </span>
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>
      ) : null}

      {activeDraft ? <ReadingBanner reading={activeDraft.reading} style={null} draft={activeDraft} /> : null}
      {reading ? (
        <ReadingBanner
          reading={reading}
          style={readingStyle}
          styleLink={(style) => {
            const next = new URLSearchParams(search)
            next.set("style", style)
            return `?${next.toString()}`
          }}
        />
      ) : null}

      {editing && (order?.schedulePending ?? []).length > 0 ? (
        <SchedulePendingNotice changes={order?.schedulePending ?? []} />
      ) : null}

      {/* Jump to a part of the form. */}
      <nav aria-label="Form sections" className="flex flex-wrap gap-2">
        {ENTRY_SECTIONS.map((section) => (
          <a
            key={section.id}
            href={`#section-${section.id}`}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition hover:shadow-sm",
              SECTION_TONES[section.tone].chip
            )}
          >
            <span
              className={cn(
                "size-2 rounded-full",
                SECTION_TONES[section.tone].dot
              )}
              aria-hidden
            />
            {section.title}
          </a>
        ))}
      </nav>

      <div
        className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]"
        id={activeDraft ? "buyer-po-form" : undefined}
        role={activeDraft ? "tabpanel" : undefined}
        aria-labelledby={activeDraft ? `buyer-po-tab-${draftIndex}` : undefined}
      >
        <div className="space-y-4">
          {ENTRY_SECTIONS.map((section) => {
            if (section.pairs) {
              const all = [...section.pairs.local, ...section.pairs.imported]
              const { filled, total } = countIn(all)

              return (
                <SectionCard
                  key={section.id}
                  section={section}
                  filled={filled}
                  total={total}
                >
                  {(() => {
                    // Until somebody picks, the order's own values say which:
                    // an order with imported yarn on it opens on imported.
                    const filledIn = (entries: EntryField[]) =>
                      entries.some((entry) => isFilled(entry.key))
                    const source =
                      yarnSource ??
                      (filledIn(section.pairs.local) &&
                      filledIn(section.pairs.imported)
                        ? "both"
                        : filledIn(section.pairs.imported)
                          ? "imported"
                          : "local")
                    const halves = (
                      [
                        ["local", "Local yarn", section.pairs.local],
                        ["imported", "Imported yarn", section.pairs.imported],
                      ] as const
                    ).filter(([key]) => source === "both" || source === key)

                    return (
                      <div className="space-y-3">
                        <label className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                          Yarn is
                          <select
                            value={source}
                            onChange={(event) =>
                              setYarnSource(
                                event.target.value as
                                  | "local"
                                  | "imported"
                                  | "both"
                              )
                            }
                            className={cn(
                              CONTROL,
                              "w-auto min-w-[12rem] font-semibold"
                            )}
                          >
                            <option value="local">Local</option>
                            <option value="imported">Imported</option>
                            <option value="both">Local + Imported</option>
                          </select>
                          <span className="font-normal text-muted-foreground">
                            Only that part is asked below.
                          </span>
                        </label>
                        <div
                          className={cn(
                            "grid gap-3",
                            halves.length > 1 && "lg:grid-cols-2"
                          )}
                        >
                          {halves.map(([key, label, entries]) => (
                            <div
                              key={key}
                              className="space-y-2 rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3 dark:border-emerald-400/20 dark:bg-emerald-400/5"
                            >
                              <h3 className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                                <span
                                  className="size-2 rounded-full bg-emerald-500"
                                  aria-hidden
                                />
                                {label}
                              </h3>
                              {renderGrid(
                                entries,
                                section.tone,
                                halves.length > 1
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })()}
                </SectionCard>
              )
            }

            const { filled, total } = countIn(section.fields)

            return (
              <SectionCard
                key={section.id}
                section={section}
                filled={filled}
                total={total}
              >
                {renderGrid(section.fields, section.tone)}
              </SectionCard>
            )
          })}
        </div>

        {/* The row as the master schedule will have it. */}
        <aside className="xl:sticky xl:top-4 xl:self-start">
          <div className="overflow-hidden rounded-3xl border border-emerald-200/80 bg-card shadow-sm dark:border-emerald-400/20">
            <div className="flex items-center gap-2 bg-emerald-600 px-4 py-3 text-white dark:bg-emerald-700">
              <FileSpreadsheet className="size-4" aria-hidden />
              <h2 className="text-sm font-semibold">On the master schedule</h2>
            </div>
            <ol className="max-h-[70vh] divide-y divide-border/60 overflow-y-auto text-xs">
              {SHEET_FIELDS.map((entry) => {
                const raw =
                  entry.key === "total_minutes"
                    ? workedMinutes !== undefined
                      ? workedMinutes.toLocaleString("en-US")
                      : ""
                    : String(values[entry.key] ?? "").trim()
                const field = byKey.get(entry.key)
                const tone =
                  field?.options &&
                  !Array.isArray(field.options) &&
                  "compose" in field.options &&
                  raw
                    ? STATUS_TONES[statusTone(raw)]
                    : null

                return (
                  <li
                    key={entry.key}
                    className="flex items-start gap-2 px-3 py-2"
                  >
                    <span className="w-5 shrink-0 pt-0.5 text-right font-semibold text-muted-foreground tabular-nums">
                      {entry.sl}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-[10px] font-semibold tracking-wide text-muted-foreground uppercase"
                        title={entry.head}
                      >
                        {entry.head}
                      </p>
                      {raw ? (
                        <p className="flex items-center gap-1.5 font-mono font-semibold break-words">
                          {tone ? (
                            <span
                              className={cn(
                                "size-2 shrink-0 rounded-full",
                                tone.dot
                              )}
                              aria-hidden
                            />
                          ) : null}
                          <span className="min-w-0">{raw}</span>
                        </p>
                      ) : (
                        <p className="text-muted-foreground/60">—</p>
                      )}
                    </div>
                    {raw ? (
                      <CheckCircle2
                        className="mt-1 size-3.5 shrink-0 text-emerald-500"
                        aria-hidden
                      />
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </div>
        </aside>
      </div>

      {/* Always in reach. */}
      <div className="sticky bottom-0 z-20 -mx-1 flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/95 px-4 py-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground tabular-nums">
            {sheetFilled} of {SHEET_FIELDS.length}
          </span>{" "}
          master schedule fields filled. Fields marked{" "}
          <span className="text-rose-600">*</span> are needed to save.
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="rounded-xl"
            onClick={() => navigate(backTo)}
          >
            Cancel
          </Button>
          <Button type="submit" className="rounded-xl px-5" disabled={busy || batchReading}>
            {busy
              ? "Saving…"
              : editing
                ? "Save changes"
                : "Create purchase order"}
          </Button>
        </div>
      </div>
    </form>
  )
}
