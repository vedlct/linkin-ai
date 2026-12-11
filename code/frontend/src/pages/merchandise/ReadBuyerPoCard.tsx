import { FileUp, Loader2, ScanLine } from "lucide-react"
import { useRef, useState } from "react"

import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useUploadPoDocumentMutation, type PoDocument } from "@/services/linkin-api"

const ACCEPT = ".pdf,.xlsx,.xlsm,.csv,.png,.jpg,.jpeg,.webp,.tif,.tiff"

/** What the server said went wrong, in its own words where it gave any. */
function messageOf(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = (error as { data?: { message?: unknown } }).data
    if (data && typeof data.message === "string") return data.message
  }
  return fallback
}

/**
 * Read the buyer's PO here, on the order form: the file is read by the same
 * OCR as everywhere else, and the form below fills from what it says.
 */
export function ReadBuyerPoCard({
  onRead,
  highlight,
}: {
  onRead: (reading: PoDocument) => void
  highlight?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [upload] = useUploadPoDocumentMutation()
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [over, setOver] = useState(false)

  const read = async (file: File) => {
    setBusy(file.name)
    setFailed(null)
    try {
      const result = await upload({ file })
      if ("error" in result || !result.data) {
        setFailed(messageOf("error" in result ? result.error : null, "The file could not be read."))
        return
      }
      let staging = result.data.staging
      // Uploaded before and never read — a reading that failed, say: read it now.
      if (!staging && result.data.file?.file_id) {
        try {
          const again = await api.post(`/po-documents/files/${result.data.file.file_id}/read`, null, { timeout: 300000 })
          staging = (again.data.data.staging ?? null) as PoDocument | null
        } catch {
          staging = null
        }
      }
      if (!staging) {
        setFailed(result.data.warnings[0] ?? "Nothing could be read from this file.")
        return
      }
      onRead(staging)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const file = event.dataTransfer.files[0]
        if (file && !busy) void read(file)
      }}
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-3xl border-2 border-dashed px-5 py-4 transition",
        over || highlight
          ? "border-indigo-400 bg-indigo-50 dark:border-indigo-400/60 dark:bg-indigo-400/10"
          : "border-sky-300 bg-sky-50/60 dark:border-sky-400/30 dark:bg-sky-400/5"
      )}
    >
      <span className="grid size-11 place-items-center rounded-2xl bg-sky-600 text-white shadow-sm">
        {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ScanLine className="size-5" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">
          {busy ? `Reading ${busy}…` : "Have the buyer's PO? Read it and the form fills itself"}
        </p>
        <p className="text-xs text-muted-foreground">
          {busy
            ? "This takes a few seconds for a PDF, longer for a scan."
            : "Drop it here, or choose it — PDF, Excel (.xlsx, .xlsm), CSV, or a photo or scan of the PO."}
        </p>
        {failed ? <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-300">{failed}</p> : null}
      </div>
      <button
        type="button"
        disabled={Boolean(busy)}
        onClick={() => input.current?.click()}
        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
      >
        <FileUp className="size-3.5" aria-hidden />
        {busy ? "Reading…" : "Read a buyer PO"}
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void read(file)
        }}
      />
    </section>
  )
}
