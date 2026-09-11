import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Inbox,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  useDeletePoDocumentMutation,
  useGetOcrServiceStatusQuery,
  useGetPoDocumentsQuery,
  useGetUnreadPoFilesQuery,
  useRereadPoFileMutation,
  useUploadPoDocumentMutation,
  type PoDocumentSummary,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

/**
 * Buyer purchase orders, read and waiting to be confirmed.
 *
 * A merchandiser drops in the file the buyer sent — a PDF, a scan, a photograph
 * of a printed sheet, or the spreadsheet Kariban uses — and it is read: the
 * order number, the dates, the terms, and the colours and sizes to be knitted.
 * What comes back is a proposal, not an order. Nothing here exists in the rest
 * of the system until somebody opens it and says yes.
 *
 * The queue is sorted by how well the reading went, worst first, because that is
 * the order the work should be done in.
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

/** What the reading came out at, said in a word rather than a number. */
function confidenceTone(value: number) {
  if (value >= 85) return "text-emerald-700 dark:text-emerald-400"
  if (value >= 65) return "text-amber-700 dark:text-amber-400"
  return "text-rose-700 dark:text-rose-400"
}

const STATUS_STYLES: Record<string, string> = {
  "Needs Attention": "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  Confirmed: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Rejected: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Duplicate: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}

export function PoDocumentsPage() {
  const { data: documents, isLoading, error } = useGetPoDocumentsQuery(undefined)
  const [upload, { isLoading: isUploading }] = useUploadPoDocumentMutation()
  const [removeDocument, { isLoading: isRemoving }] = useDeletePoDocumentMutation()

  // Files that were taken in and never read — almost always the reading
  // service having been down when they arrived.
  const { data: unread } = useGetUnreadPoFilesQuery()

  // Asked before anybody drops twenty files into something that cannot read.
  const { data: service } = useGetOcrServiceStatusQuery(undefined, {
    pollingInterval: 60000,
  })
  const canRead = service?.ready ?? true
  const [reread, { isLoading: isRereading }] = useRereadPoFileMutation()
  const [rereadingId, setRereadingId] = useState<number | null>(null)

  /** The row asked about, while the question is on screen. */
  const [pendingDelete, setPendingDelete] = useState<PoDocumentSummary | null>(null)

  const fileInput = useRef<HTMLInputElement | null>(null)
  const [dragging, setDragging] = useState(false)

  /**
   * What is being read right now.
   *
   * Reading a purchase order is not a quick save: the document goes to the OCR
   * service and a long one takes over a minute. A spinner alone leaves a person
   * wondering whether anything is happening at all, so this says which file, how
   * far through a batch it is, and how long it has been going.
   */
  const [reading, setReading] = useState<{
    name: string
    index: number
    total: number
    startedAt: number
  } | null>(null)

  /** Ticks while a document is being read, so the counter beside it moves. */
  const [now, setNow] = useState(() => Date.now())

  const list = useMemo(() => documents ?? [], [documents])

  // A counter that moves is the difference between "working" and "stuck". The
  // effect runs the clock and nothing else; the number itself is worked out
  // below, so there is no second copy of it to fall out of step.
  useEffect(() => {
    if (!reading) return

    const timer = window.setInterval(() => setNow(Date.now()), 1000)

    return () => window.clearInterval(timer)
  }, [reading])

  const elapsed = reading ? Math.max(0, Math.round((now - reading.startedAt) / 1000)) : 0

  const metrics = useMemo(
    () => ({
      waiting: list.filter((d) => d.review_status === "Pending" || d.review_status === "Needs Attention").length,
      attention: list.filter((d) => d.review_status === "Needs Attention").length,
      confirmed: list.filter((d) => d.review_status === "Confirmed").length,
      pieces: list
        .filter((d) => d.review_status !== "Rejected")
        .reduce((sum, d) => sum + Number(d.order_qty ?? 0), 0),
    }),
    [list]
  )

  async function send(files: FileList | null) {
    if (!files || files.length === 0) return

    const batch = Array.from(files)

    for (const [index, file] of batch.entries()) {
      const startedAt = Date.now()

      setNow(startedAt)
      setReading({ name: file.name, index: index + 1, total: batch.length, startedAt })

      const result = await upload({ file })

      if ("error" in result || !result.data) {
        const code = ("error" in result ? result.error : null) as { data?: { code?: string } } | null

        // A timeout here does not mean the document was lost. The server keeps
        // reading, and refreshing the queue in a moment usually shows it —
        // saying so is more useful than "something went wrong".
        toast.error(
          code?.data?.code === "timeout"
            ? `${file.name} is taking longer than usual. It is still being read — refresh the queue in a minute.`
            : messageOf("error" in result ? result.error : null, `${file.name} could not be read.`),
          { duration: 10000 }
        )

        continue
      }

      const staging = result.data.staging
      const warnings = result.data.warnings ?? []

      if (warnings.length > 0) {
        // A warning is not a failure. The document was read; something about it
        // is worth a person's eye, and saying so here saves them finding out on
        // the review screen.
        toast.warning(warnings[0], { duration: 8000 })
      } else {
        toast.success(
          staging
            ? `Read ${file.name}: ${staging.fields_extracted} fields, ${staging.line_count} lines.`
            : `${file.name} uploaded.`
        )
      }
    }

    setReading(null)

    if (fileInput.current) fileInput.current.value = ""
  }

  const columns: DataTableColumn<PoDocumentSummary>[] = [
    {
      key: "po_number",
      header: "PO Number",
      render: (row) => (
        <div>
          <Link
            to={`/merchandise/po-documents/${row.staging_id}`}
            className="font-medium underline-offset-2 hover:underline"
          >
            {row.po_number || "Not read"}
          </Link>
          <p className="truncate text-[11px] text-muted-foreground">{row.file_name}</p>
        </div>
      ),
    },
    {
      key: "buyer",
      header: "Buyer",
      render: (row) =>
        row.buyer ?? (
          <span className="text-amber-700 dark:text-amber-400">
            {row.detected_buyer_text ? `? ${row.detected_buyer_text}` : "Not recognised"}
          </span>
        ),
    },
    { key: "style_no", header: "Style", render: (row) => row.style_no ?? dash },
    {
      key: "order_qty",
      header: "Quantity",
      render: (row) => (
        <span className="tabular-nums">
          {row.order_qty === null ? dash : Number(row.order_qty).toLocaleString()}
        </span>
      ),
    },
    {
      key: "line_count",
      header: "Lines",
      render: (row) => <span className="tabular-nums">{row.line_count}</span>,
    },
    { key: "delivery_date", header: "Delivery", render: (row) => shortDate(row.delivery_date) },
    {
      key: "confidence",
      header: "Read",
      render: (row) => {
        const value = Number(row.confidence ?? 0)

        return (
          <div>
            <p className={cn("font-medium tabular-nums", confidenceTone(value))}>
              {value.toFixed(0)}%
            </p>
            <p className="text-[11px] text-muted-foreground">{row.fields_extracted} fields</p>
          </div>
        )
      },
    },
    {
      key: "review_status",
      header: "Status",
      render: (row) => (
        <div className="space-y-1">
          <span
            className={cn(
              "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
              STATUS_STYLES[row.review_status] ?? STATUS_STYLES.Pending
            )}
          >
            {row.review_status}
          </span>
          {row.fields_required_missing > 0 ? (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              {row.fields_required_missing} required field
              {row.fields_required_missing === 1 ? "" : "s"} empty
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      filterable: false,
      sortable: false,
      render: (row) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button size="sm" variant="outline" asChild>
            <Link to={`/merchandise/po-documents/${row.staging_id}`}>
              {row.review_status === "Confirmed" ? "Open" : "Review"}
            </Link>
          </Button>

          {/* A confirmed document is the record of where a live order came
              from, so it stays. Everything else in this queue is a proposal,
              and a queue nobody can tidy is a queue nobody reads. */}
          {row.review_status !== "Confirmed" ? (
            <button
              type="button"
              onClick={() => setPendingDelete(row)}
              aria-label={`Remove ${row.file_name ?? "this document"} from the queue`}
              title="Remove from the queue"
              className="rounded p-1.5 text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
            >
              <Trash2 className="size-3.5" />
            </button>
          ) : null}
        </div>
      ),
    },
  ]

  if (isLoading) {
    return <LoadingState />
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Buyer Purchase Orders"
        actions={
          <Button
            onClick={() => fileInput.current?.click()}
            disabled={isUploading || !canRead}
            title={canRead ? undefined : "The reading service is not ready"}
          >
            {isUploading ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <Upload data-icon="inline-start" />
            )}
            {isUploading ? "Reading…" : "Upload a PO"}
          </Button>
        }
      />

      {/* Said once, at the top, rather than as twenty identical failures. */}
      {service && !service.ready ? (
        <div className="flex flex-wrap items-start gap-3 rounded-[1.75rem] border border-rose-300/70 bg-rose-50/70 p-5 dark:border-rose-500/30 dark:bg-rose-500/5">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="min-w-0">
            <p className="font-medium">The reading service cannot read anything right now</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {service.detail ??
                "It is not ready. Whoever runs it needs to look at it."}{" "}
              Purchase orders can still be entered by hand from the PO List, and any file left
              here will be read as soon as the service is back.
            </p>
            {Object.keys(service.parts).length > 0 ? (
              <p className="mt-2 flex flex-wrap gap-2 text-[11px]">
                {Object.entries(service.parts).map(([part, state]) => (
                  <span
                    key={part}
                    className={cn(
                      "rounded-full px-2 py-0.5 font-medium",
                      state === "ready"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300"
                    )}
                  >
                    {part}: {state.replace(/_/g, " ")}
                  </span>
                ))}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <input
        ref={fileInput}
        type="file"
        multiple
        accept=".pdf,.png,.jpg,.jpeg,.webp,.tif,.tiff,.xlsx,.xlsm,.csv"
        className="hidden"
        onChange={(event) => void send(event.target.files)}
      />

      {/* While a document is being read, the drop zone becomes the progress:
          the same space, saying what is happening in it. Reading takes tens of
          seconds and a person needs to see that it is still going. */}
      {reading ? (
        <div className="flex flex-col items-center gap-3 rounded-[1.75rem] border-2 border-primary/40 bg-primary/5 px-6 py-10 text-center">
          <Loader2 className="size-8 animate-spin text-primary" />
          <div>
            <p className="font-medium">
              Reading {reading.name}
              {reading.total > 1 ? ` (${reading.index} of ${reading.total})` : ""}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {elapsed}s · the document is with the reading service
            </p>
          </div>

          {/* No percentage, because there is no honest one to give: the service
              answers when it answers. What is shown instead is what to expect. */}
          <div className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-primary/15">
            <div className="h-full w-1/3 animate-[pulse_1.5s_ease-in-out_infinite] rounded-full bg-primary" />
          </div>

          <p className="max-w-lg text-xs text-muted-foreground">
            A short order takes about ten seconds; a long one with many pages can take a minute or
            more. Leave this open — closing it does not stop the reading, but you will have to come
            back to the queue to see the result.
          </p>
        </div>
      ) : (
        /* The whole point of the screen is putting a file in, so the way to do
           that is the largest thing on it. */
        <div
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            void send(event.dataTransfer.files)
          }}
          onClick={() => fileInput.current?.click()}
          className={cn(
            "flex cursor-pointer flex-col items-center gap-2 rounded-[1.75rem] border-2 border-dashed px-6 py-10 text-center transition",
            dragging
              ? "border-primary bg-primary/5"
              : "border-border/70 bg-card hover:border-primary/40"
          )}
        >
          <FileText className="size-8 text-muted-foreground" />
          <p className="font-medium">Drop a buyer's purchase order here</p>
          <p className="max-w-lg text-sm text-muted-foreground">
            A PDF, a scan, a photograph of a printed sheet, or a spreadsheet. It is read and put in
            the queue below — nothing becomes an order until you confirm it.
          </p>
        </div>
      )}

      {error ? (
        <EmptyState
          title="Could not load the queue"
          description={messageOf(error, "The server did not answer.")}
        />
      ) : (
        <>
          {/* Nothing is lost when the reading service is down; the files are
              kept, and reading them again is one button rather than a second
              upload. */}
          {unread && unread.length > 0 ? (
            <section className="rounded-[1.75rem] border border-amber-300/70 bg-amber-50/60 p-5 dark:border-amber-500/30 dark:bg-amber-500/5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">
                    {unread.length} file{unread.length === 1 ? "" : "s"} could not be read
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    They are kept exactly as they arrived. When the reading service is answering
                    again, read them from here — there is no need to send them a second time.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-2xl"
                  disabled={isRereading}
                  onClick={async () => {
                    for (const file of unread) {
                      setRereadingId(file.file_id)

                      const result = await reread(file.file_id)

                      if ("error" in result) {
                        toast.error(
                          messageOf(result.error, `${file.file_name} still could not be read.`),
                          { duration: 8000 }
                        )

                        break
                      }

                      toast.success(`Read ${file.file_name}.`)
                    }

                    setRereadingId(null)
                  }}
                >
                  <RefreshCw className={cn("mr-1 size-3.5", isRereading && "animate-spin")} />
                  Read them all again
                </Button>
              </div>

              <ul className="mt-4 space-y-2">
                {unread.map((file) => (
                  <li
                    key={file.file_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-background px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{file.file_name}</p>
                      {file.ocr_error ? (
                        <p className="truncate text-[11px] text-muted-foreground">
                          {file.ocr_error}
                        </p>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-2xl"
                      disabled={isRereading}
                      onClick={async () => {
                        setRereadingId(file.file_id)

                        const result = await reread(file.file_id)

                        setRereadingId(null)

                        if ("error" in result) {
                          toast.error(
                            messageOf(result.error, `${file.file_name} still could not be read.`),
                            { duration: 8000 }
                          )

                          return
                        }

                        toast.success(`Read ${file.file_name}.`)
                      }}
                    >
                      {rereadingId === file.file_id ? (
                        <Loader2 className="mr-1 size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1 size-3.5" />
                      )}
                      Read again
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <MetricCard label="Waiting for you" value={String(metrics.waiting)} icon={Inbox} />
            <MetricCard
              label="Needs Attention"
              value={String(metrics.attention)}
              tone={metrics.attention > 0 ? "danger" : "default"}
              icon={AlertTriangle}
            />
            <MetricCard
              label="Confirmed"
              value={String(metrics.confirmed)}
              tone="success"
              icon={CheckCircle2}
            />
            <MetricCard label="Pieces Read" value={metrics.pieces.toLocaleString()} />
          </section>

          {list.length > 0 ? (
            <DataTable
              columns={columns}
              data={list}
              searchPlaceholder="Search by PO number, buyer or file…"
              compact
            />
          ) : (
            <EmptyState
              title="Nothing read yet"
              description="Upload a buyer's purchase order and it will appear here with what was read from it."
            />
          )}
        </>
      )}

      {/* Asked before it happens: the file goes with the reading, and a buyer's
          document that has been deleted has to be asked for again. */}
      {pendingDelete ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 px-4">
          <div className="w-full max-w-md rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl">
            <h3 className="text-lg font-semibold">Remove this from the queue?</h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              <span className="font-medium text-foreground">
                {pendingDelete.file_name ?? "This document"}
              </span>
              {pendingDelete.po_number ? ` (PO ${pendingDelete.po_number})` : ""} and everything
              read from it are removed, and the file itself is deleted. Nothing downstream is
              affected — no order was ever made from it.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              To keep a record of an order you have decided not to make, open it and reject it
              with a reason instead.
            </p>

            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-2xl"
                onClick={() => setPendingDelete(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="rounded-2xl"
                disabled={isRemoving}
                onClick={async () => {
                  const result = await removeDocument(pendingDelete.staging_id)

                  if ("error" in result) {
                    toast.error(messageOf(result.error, "It could not be removed."))

                    return
                  }

                  toast.success(`${pendingDelete.file_name ?? "The document"} removed.`)
                  setPendingDelete(null)
                }}
              >
                {isRemoving ? "Removing…" : "Remove"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
