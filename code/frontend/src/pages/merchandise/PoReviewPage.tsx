import {
  AlertTriangle,
  ArrowLeft,
  Check,
  FileText,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { useMemo, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  useAddPoFieldMutation,
  useAddPoLineMutation,
  useConfirmPoDocumentMutation,
  useDeletePoLineMutation,
  useGetPoDocumentQuery,
  useGetPoDocumentTextQuery,
  useGetReferenceDataQuery,
  useRejectPoDocumentMutation,
  useRevisePoDocumentMutation,
  useRevisePoLineMutation,
  type PoDocumentLine,
  type PoFieldValue,
  type PoFormSection,
} from "@/services/linkin-api"

/**
 * The purchase order form — one form for every buyer.
 *
 * Ten orders from seven buyers were read side by side to build it. They look
 * nothing alike, but under the layout they say the same twenty-odd things, and
 * every one of them ends in the same place: a quantity, for a colour, in a size,
 * at a price. That is what this shows.
 *
 * WHAT MAKES IT A REVIEW AND NOT A DATA ENTRY SCREEN
 *
 * Every box already has an answer in it, and beside the answer is where it came
 * from — the words in the document and how sure the reading was. A merchandiser
 * is not typing an order in; they are checking one, and the screen is built to
 * make the doubtful parts obvious: anything read at low confidence is marked,
 * and the fields the document never answered are marked differently again.
 *
 * The form itself is not written here. It is fetched, because the client
 * maintains it: when a buyer starts sending a floorset date, somebody adds the
 * field from this screen and it is on the form from then on.
 */

const dash = "—"

const SECTION_TITLES: Record<PoFormSection, string> = {
  order: "The Order",
  style: "The Style",
  commercial: "Quantity and Price",
  delivery: "Delivery and Shipping",
  production: "Production",
  // Not offered on a document being read: a buyer's PO does not carry the
  // GM's schedule. The section is filled in on the order itself.
  schedule: "Master Schedule",
  line: "Colours and Sizes",
}

const SECTION_ORDER: PoFormSection[] = ["order", "style", "commercial", "delivery", "production"]

function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

/**
 * How the reading is shown.
 *
 * Not a number on its own — 78% means nothing to a merchandiser. What it means
 * is how hard to look, so that is what it says.
 */
function readingOf(field: PoFieldValue) {
  if (field.value === null || field.value === "") {
    return { label: "Not in the document", tone: "text-muted-foreground", ring: "" }
  }

  if (field.was_corrected) {
    return { label: "You changed this", tone: "text-sky-700 dark:text-sky-400", ring: "" }
  }

  const confidence = field.confidence ?? 0

  if (confidence >= 95) {
    return { label: "Read from a label", tone: "text-emerald-700 dark:text-emerald-400", ring: "" }
  }

  if (confidence >= 80) {
    return { label: "Read from a table", tone: "text-emerald-700 dark:text-emerald-400", ring: "" }
  }

  if (confidence >= 65) {
    return {
      label: "Worked out — check it",
      tone: "text-amber-700 dark:text-amber-400",
      ring: "border-amber-300 dark:border-amber-500/40",
    }
  }

  return {
    label: "Guessed — check it",
    tone: "text-rose-700 dark:text-rose-400",
    ring: "border-rose-300 dark:border-rose-500/40",
  }
}

export function PoReviewPage() {
  const { id } = useParams()
  const stagingId = Number(id)
  const navigate = useNavigate()

  const { data: document, isLoading, error } = useGetPoDocumentQuery(stagingId)
  const { data: reference } = useGetReferenceDataQuery("buyers,styles,colours,sizes")

  const [revise, { isLoading: isSaving }] = useRevisePoDocumentMutation()
  const [reviseLine] = useRevisePoLineMutation()
  const [addLine] = useAddPoLineMutation()
  const [deleteLine] = useDeletePoLineMutation()
  const [confirm, { isLoading: isConfirming }] = useConfirmPoDocumentMutation()
  const [reject] = useRejectPoDocumentMutation()
  const [addField] = useAddPoFieldMutation()

  /** Edits held here until saved, so a half-typed value is not sent per keystroke. */
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [showText, setShowText] = useState(false)
  const [isAddingField, setAddingField] = useState(false)
  const [newField, setNewField] = useState({ label: "", section: "order" as PoFormSection })

  const { data: documentText } = useGetPoDocumentTextQuery(stagingId, { skip: !showText })

  const buyers = reference?.buyers ?? []
  const styles = reference?.styles ?? []
  const colours = reference?.colours ?? []
  const sizes = reference?.sizes ?? []

  // Moving to another document leaves the last one's unsaved edits behind.
  // Adjusted during the render that notices, rather than in an effect: an effect
  // would show one document's typing over another's for a frame.
  const [lastId, setLastId] = useState(stagingId)

  if (lastId !== stagingId) {
    setLastId(stagingId)
    setEdits({})
  }

  const sections = useMemo(() => {
    const grouped = new Map<PoFormSection, PoFieldValue[]>()

    for (const field of document?.fields ?? []) {
      const section = field.section as PoFormSection
      grouped.set(section, [...(grouped.get(section) ?? []), field])
    }

    return SECTION_ORDER.filter((s) => grouped.has(s)).map((s) => ({
      section: s,
      fields: grouped.get(s) ?? [],
    }))
  }, [document?.fields])

  const missing = useMemo(
    () =>
      (document?.fields ?? []).filter(
        (f) => f.is_required && !(edits[f.field_key] ?? f.value ?? "").trim()
      ),
    [document?.fields, edits]
  )

  const unresolvedLines = (document?.lines ?? []).filter((l) => !l.is_resolved)
  const isConfirmed = document?.review_status === "Confirmed"
  const isDirty = Object.keys(edits).length > 0

  function valueOf(field: PoFieldValue) {
    return edits[field.field_key] ?? field.value ?? ""
  }

  async function save() {
    if (!isDirty) return true

    const result = await revise({ id: stagingId, fields: edits })

    if ("error" in result) {
      toast.error(messageOf(result.error, "Could not save the changes."))
      return false
    }

    setEdits({})
    toast.success("Saved.")

    return true
  }

  async function handleConfirm() {
    // Saved first, always: confirming reads what is stored, not what is on the
    // screen, and a merchandiser who typed a delivery date and pressed Confirm
    // means both.
    if (!(await save())) return

    const result = await confirm({ id: stagingId })

    if ("error" in result || !result.data) {
      toast.error(
        messageOf("error" in result ? result.error : null, "The order could not be confirmed."),
        { duration: 9000 }
      )
      return
    }

    toast.success(`Purchase order ${result.data.confirmed_po_number ?? ""} created.`)
  }

  async function handleReject() {
    const reason = window.prompt("Why is this being rejected? It is kept on the record.")

    if (!reason) return

    const result = await reject({ id: stagingId, reason })

    if ("error" in result) {
      toast.error(messageOf(result.error, "Could not reject it."))
      return
    }

    toast.success("Rejected.")
    navigate("/merchandise/my-po?upload=1")
  }

  async function handleAddField() {
    if (!newField.label.trim()) return

    const result = await addField({
      label: newField.label.trim(),
      section: newField.section,
      data_type: "text",
      buyer_id: document?.buyer_id ?? undefined,
    })

    if ("error" in result || !result.data) {
      toast.error(messageOf("error" in result ? result.error : null, "Could not add the field."))
      return
    }

    toast.success(
      `"${result.data.label}" added${document?.buyer ? ` for ${document.buyer}` : ""}. ` +
        "It will be looked for on the next document too."
    )
    setNewField({ label: "", section: "order" })
    setAddingField(false)
  }

  if (isLoading) return <LoadingState />

  if (error || !document) {
    return (
      <EmptyState
        title="Could not open this document"
        description={messageOf(error, "It may have been removed.")}
      />
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={document.po_number ? `PO ${document.po_number}` : "Purchase Order"}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to="/merchandise/my-po?upload=1">
                <ArrowLeft data-icon="inline-start" />
                Queue
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setShowText((v) => !v)}>
              <FileText data-icon="inline-start" />
              {showText ? "Hide the document" : "What the document says"}
            </Button>
            {!isConfirmed ? (
              <>
                <Button variant="outline" onClick={() => void save()} disabled={!isDirty || isSaving}>
                  <Save data-icon="inline-start" />
                  Save
                </Button>
                <Button variant="outline" onClick={() => void handleReject()}>
                  <X data-icon="inline-start" />
                  Reject
                </Button>
                <Button onClick={() => void handleConfirm()} disabled={isConfirming}>
                  <Check data-icon="inline-start" />
                  Confirm as an order
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      {/* What stands between this and being an order. */}
      {isConfirmed ? (
        <div className="rounded-2xl border border-emerald-300/70 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
          Confirmed as purchase order{" "}
          <span className="font-semibold">{document.confirmed_po_number}</span>. The document is
          kept as it was read.
        </div>
      ) : (
        <div className="space-y-2">
          {document.warnings.map((warning) => (
            <div
              key={warning}
              className="flex items-start gap-2 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{warning}</span>
            </div>
          ))}
          {missing.length > 0 ? (
            <div className="rounded-2xl border border-rose-300/70 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              Still to fill in before this can be confirmed:{" "}
              <span className="font-semibold">{missing.map((f) => f.label).join(", ")}</span>.
            </div>
          ) : null}
        </div>
      )}

      {showText ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
            {documentText?.file_name ?? document.file_name}
            {documentText?.page_count ? ` · ${documentText.page_count} pages` : ""}
          </h2>
          <pre className="max-h-96 overflow-auto rounded-2xl border border-border/70 bg-card p-4 text-[11px] leading-relaxed whitespace-pre-wrap">
            {documentText?.text ?? "Loading…"}
          </pre>
        </section>
      ) : null}

      {/* Who and what. Held apart from the form because the rest of the system
          joins on these, and a typed name would not join. */}
      <section className="grid gap-3 rounded-[1.75rem] border border-border/70 bg-card p-4 shadow-sm md:grid-cols-2">
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Buyer</span>
          <select
            value={document.buyer_id ?? ""}
            disabled={isConfirmed}
            onChange={(event) =>
              void revise({ id: stagingId, buyer_id: Number(event.target.value) })
            }
            className="w-full rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring disabled:opacity-60"
          >
            <option value="">
              {document.detected_buyer_text
                ? `Not recognised — the document says "${document.detected_buyer_text}"`
                : "Choose the buyer"}
            </option>
            {buyers.map((buyer) => (
              <option key={buyer.id} value={buyer.id}>
                {buyer.name ?? buyer.code}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Style</span>
          <select
            value={document.style_id ?? ""}
            disabled={isConfirmed}
            onChange={(event) =>
              void revise({ id: stagingId, style_id: Number(event.target.value) })
            }
            className="w-full rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring disabled:opacity-60"
          >
            <option value="">
              {document.style_no
                ? `Not on file — the document says "${document.style_no}"`
                : "Choose the style"}
            </option>
            {styles
              .filter((s) => !document.buyer_id || String(s.buyer_id) === String(document.buyer_id))
              .map((style) => (
                <option key={style.id} value={style.id}>
                  {style.code ?? style.name}
                </option>
              ))}
          </select>
        </label>
      </section>

      {/* The form. */}
      {sections.map(({ section, fields }) => (
        <section key={section} className="space-y-3">
          <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
            {SECTION_TITLES[section]}
          </h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {fields.map((field) => {
              const reading = readingOf(field)

              return (
                <div
                  key={field.field_key}
                  className={cn(
                    "space-y-1 rounded-2xl border border-border/70 bg-card p-3",
                    reading.ring
                  )}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-medium">
                      {field.label}
                      {field.is_required ? (
                        <span className="text-rose-600 dark:text-rose-400"> *</span>
                      ) : null}
                      {field.buyer_id ? (
                        <span className="ml-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-500/15 dark:text-slate-300">
                          {document.buyer ?? "buyer"} only
                        </span>
                      ) : null}
                    </span>
                    <span className={cn("shrink-0 text-[10px]", reading.tone)}>
                      {reading.label}
                    </span>
                  </div>

                  {field.data_type === "longtext" ? (
                    <textarea
                      rows={2}
                      value={valueOf(field)}
                      disabled={isConfirmed}
                      onChange={(event) =>
                        setEdits((c) => ({ ...c, [field.field_key]: event.target.value }))
                      }
                      className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none transition focus:border-ring disabled:opacity-60"
                    />
                  ) : (
                    <input
                      type={field.data_type === "date" ? "date" : "text"}
                      value={valueOf(field)}
                      disabled={isConfirmed}
                      onChange={(event) =>
                        setEdits((c) => ({ ...c, [field.field_key]: event.target.value }))
                      }
                      className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none transition focus:border-ring disabled:opacity-60"
                    />
                  )}

                  {/* Where it came from. This is what turns a value into
                      something a person can agree or disagree with. */}
                  <p className="truncate text-[10px] text-muted-foreground">
                    {field.source_label
                      ? `${field.source_label}${field.source_page ? ` · page ${field.source_page}` : ""}`
                      : (field.help_text ?? dash)}
                  </p>
                </div>
              )
            })}
          </div>
        </section>
      ))}

      {/* Adding a field. The alternative is a merchandiser typing it into the
          remarks box, where it can never be reported on. */}
      {!isConfirmed ? (
        <section className="rounded-2xl border border-dashed border-border/70 bg-card p-4">
          {isAddingField ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">
                  What does the buyer call it?
                </span>
                <input
                  autoFocus
                  value={newField.label}
                  placeholder="Floorset Date, RFID Supplier…"
                  onChange={(event) => setNewField((f) => ({ ...f, label: event.target.value }))}
                  className="w-64 rounded-2xl border border-input bg-background px-4 py-2 text-sm outline-none focus:border-ring"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Where does it go?</span>
                <select
                  value={newField.section}
                  onChange={(event) =>
                    setNewField((f) => ({ ...f, section: event.target.value as PoFormSection }))
                  }
                  className="rounded-2xl border border-input bg-background px-4 py-2 text-sm outline-none focus:border-ring"
                >
                  {SECTION_ORDER.map((s) => (
                    <option key={s} value={s}>
                      {SECTION_TITLES[s]}
                    </option>
                  ))}
                </select>
              </label>
              <Button size="sm" onClick={() => void handleAddField()}>
                Add it
              </Button>
              <Button size="sm" variant="outline" onClick={() => setAddingField(false)}>
                Cancel
              </Button>
              <p className="w-full text-[11px] text-muted-foreground">
                It joins the form for {document.buyer ?? "this buyer"}, and the reader looks for it
                on their next document by itself.
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAddingField(true)}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground"
            >
              <Plus className="size-4" />
              This buyer sends something the form has no box for
            </button>
          )}
        </section>
      ) : null}

      {/* The lines. The order exists to be knitted, and this is the part that
          says what to knit. */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
              {SECTION_TITLES.line}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {document.lines.length} line{document.lines.length === 1 ? "" : "s"} ·{" "}
              {document.line_qty_total.toLocaleString()} pieces
              {unresolvedLines.length > 0 ? (
                <span className="ml-1 text-amber-700 dark:text-amber-400">
                  · {unresolvedLines.length} still to match to a colour and size
                </span>
              ) : null}
            </p>
          </div>
          {!isConfirmed ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void addLine({ id: stagingId, quantity: 1 }).then((r) =>
                  "error" in r ? toast.error(messageOf(r.error, "Could not add a line.")) : null
                )
              }
            >
              <Plus data-icon="inline-start" />
              Add a line
            </Button>
          ) : null}
        </div>

        {document.lines.length === 0 ? (
          <EmptyState
            title="No colours and sizes were recognised"
            description="Add them by hand. An order with no lines cannot be confirmed — there would be nothing to knit."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-xs">
                <thead className="bg-slate-100 text-muted-foreground dark:bg-slate-800/90">
                  <tr>
                    {[
                      "As the document has it",
                      "Colour",
                      "Size",
                      "Quantity",
                      "Price",
                      "Barcode",
                      "",
                    ].map((heading) => (
                      <th
                        key={heading}
                        className="border-b border-border/80 px-3 py-2.5 font-semibold"
                      >
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {document.lines.map((line, index) => (
                    <LineRow
                      key={line.staging_line_id}
                      line={line}
                      even={index % 2 === 0}
                      colours={colours}
                      sizes={sizes}
                      readOnly={isConfirmed}
                      onChange={(patch) =>
                        void reviseLine({ id: stagingId, lineId: line.staging_line_id, ...patch })
                      }
                      onDelete={() =>
                        void deleteLine({ id: stagingId, lineId: line.staging_line_id })
                      }
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {document.lines.length > 0 && Number(document.order_qty ?? 0) > 0 ? (
          <p className="text-xs text-muted-foreground">
            <Sparkles className="mr-1 inline size-3" />
            The document says {Number(document.order_qty).toLocaleString()} pieces; the lines add
            up to {document.line_qty_total.toLocaleString()}.
            {Math.abs(Number(document.order_qty) - document.line_qty_total) > 0.5
              ? " They disagree — one of the two is wrong."
              : " They agree."}
          </p>
        ) : null}
      </section>
    </div>
  )
}

/**
 * One line, with the buyer's own words beside the reference they resolve to.
 *
 * Both are shown on purpose. "BLUE POND MEL" is what the buyer wrote and what
 * they will write again; the colour it maps to is what the factory knits. A
 * screen that showed only the second would leave the merchandiser unable to tell
 * whether the mapping was right.
 */
function LineRow({
  line,
  even,
  colours,
  sizes,
  readOnly,
  onChange,
  onDelete,
}: {
  line: PoDocumentLine
  even: boolean
  colours: { id: number; name?: string; code?: string }[]
  sizes: { id: number; name?: string; code?: string }[]
  readOnly: boolean
  onChange: (patch: Partial<PoDocumentLine>) => void
  onDelete: () => void
}) {
  const cell = "border-b border-border/70 px-3 py-2 align-top"
  const control =
    "w-full rounded-lg border border-input bg-background px-2 py-1 text-xs outline-none focus:border-ring disabled:opacity-60"

  return (
    <tr className={cn(even ? "bg-background/80" : "bg-card", !line.is_resolved && "bg-amber-50/60 dark:bg-amber-500/5")}>
      <td className={cell}>
        <p className="font-medium">{line.colour_text ?? dash}</p>
        <p className="text-[10px] text-muted-foreground">
          {[line.size_text, line.colour_code, line.destination, line.line_ref]
            .filter(Boolean)
            .join(" · ") || (line.source_page ? `page ${line.source_page}` : "")}
        </p>
      </td>
      <td className={cell}>
        <select
          value={line.colour_id ?? ""}
          disabled={readOnly}
          onChange={(event) => onChange({ colour_id: Number(event.target.value) })}
          className={cn(control, line.colour_id === null && "border-amber-400")}
        >
          <option value="">— not matched —</option>
          {colours.map((colour) => (
            <option key={colour.id} value={colour.id}>
              {colour.name ?? colour.code}
            </option>
          ))}
        </select>
      </td>
      <td className={cell}>
        <select
          value={line.size_id ?? ""}
          disabled={readOnly}
          onChange={(event) => onChange({ size_id: Number(event.target.value) })}
          className={cn(control, line.size_id === null && "border-amber-400")}
        >
          <option value="">— not matched —</option>
          {sizes.map((size) => (
            <option key={size.id} value={size.id}>
              {size.name ?? size.code}
            </option>
          ))}
        </select>
      </td>
      <td className={cell}>
        <input
          type="number"
          defaultValue={line.quantity ?? ""}
          disabled={readOnly}
          onBlur={(event) => onChange({ quantity: Number(event.target.value) })}
          className={cn(control, "tabular-nums")}
        />
      </td>
      <td className={cell}>
        <input
          type="number"
          step="0.0001"
          defaultValue={line.unit_price ?? ""}
          disabled={readOnly}
          onBlur={(event) => onChange({ unit_price: Number(event.target.value) })}
          className={cn(control, "tabular-nums")}
        />
      </td>
      <td className={cn(cell, "text-[10px] text-muted-foreground")}>
        {line.ean_code ?? line.sku_code ?? dash}
      </td>
      <td className={cell}>
        {!readOnly ? (
          <button
            type="button"
            onClick={onDelete}
            aria-label="Remove this line"
            className="rounded p-1 text-muted-foreground transition hover:text-rose-600"
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null}
      </td>
    </tr>
  )
}
