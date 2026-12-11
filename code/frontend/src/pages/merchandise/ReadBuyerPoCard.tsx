import { FileUp, Loader2, ScanLine } from "lucide-react"
import { useRef, useState } from "react"

import { messageOf } from "@/lib/po-entry"
import { cn } from "@/lib/utils"
import { useRereadPoFileMutation, useUploadPoDocumentMutation, type PoDocument } from "@/services/linkin-api"

const ACCEPT = ".pdf,.xlsx,.xlsm,.csv,.png,.jpg,.jpeg,.webp,.tif,.tiff"
const ACCEPTED_EXTENSIONS = new Set(ACCEPT.split(","))

type ReadResult = { file: File; error?: string; retryable: boolean }

export function ReadBuyerPoCard({
  onRead,
  onBusyChange,
  disabled,
}: {
  onRead: (readings: PoDocument[]) => void
  onBusyChange: (busy: boolean) => void
  disabled: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const running = useRef(false)
  const [upload] = useUploadPoDocumentMutation()
  const [reread] = useRereadPoFileMutation()
  const [progress, setProgress] = useState<{ current: number; total: number; file: string } | null>(null)
  const [results, setResults] = useState<ReadResult[]>([])
  const [over, setOver] = useState(false)

  const readFiles = async (files: File[]) => {
    if (!files.length || running.current || disabled) return
    running.current = true
    onBusyChange(true)
    setResults((current) => current.filter((result) => !files.includes(result.file)))
    const readings: PoDocument[] = []
    try {
      // The existing reader waits for OCR. Keep one request in flight at a time.
      for (const [index, file] of files.entries()) {
        setProgress({ current: index + 1, total: files.length, file: file.name })
        let error: string | undefined
        const extension = `.${file.name.toLowerCase().split(".").at(-1)}`
        let retryable = ACCEPTED_EXTENSIONS.has(extension)
        try {
          const result = await upload({ file }).unwrap()
          let reading = result?.staging
          const warnings = result?.warnings ?? []
          if (!reading && result?.file?.file_id) {
            const retry = await reread(result.file.file_id).unwrap()
            reading = retry?.staging as PoDocument | null | undefined
          }
          if (reading?.confirmed_po_id || reading?.review_status === "Confirmed") {
            error = "This buyer PO has already been confirmed."
            retryable = false
          } else if (reading && (reading.review_status === "Rejected" || reading.review_status === "Duplicate")) {
            error = `This buyer PO is marked ${reading.review_status.toLowerCase()}.`
            retryable = false
          } else if (reading) {
            readings.push({ ...reading, warnings: [...new Set([...reading.warnings, ...warnings])] })
          } else {
            error = warnings[0] ?? "Nothing could be read from this file."
          }
        } catch (failure) {
          error = messageOf(failure, "The file could not be read.")
        }
        setResults((current) => [...current, { file, error, retryable }])
      }
      if (readings.length) onRead(readings)
    } finally {
      running.current = false
      setProgress(null)
      onBusyChange(false)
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
        void readFiles(Array.from(event.dataTransfer.files))
      }}
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-3xl border-2 border-dashed px-5 py-4 transition",
        over
          ? "border-indigo-400 bg-indigo-50 dark:border-indigo-400/60 dark:bg-indigo-400/10"
          : "border-indigo-400/70 bg-indigo-50/60 dark:border-indigo-400/40 dark:bg-indigo-400/5"
      )}
    >
      <span className="grid size-11 place-items-center rounded-2xl bg-sky-600 text-white shadow-sm">
        {progress ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ScanLine className="size-5" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold" role="status">
          {progress ? `Reading ${progress.current} of ${progress.total}: ${progress.file}` : "Read buyer POs to fill in the order form"}
        </p>
        <p className="text-xs text-muted-foreground">
          Choose or drop one or more PDF, Excel, CSV or image files.
        </p>
      </div>
      <button
        type="button"
        disabled={disabled || Boolean(progress)}
        onClick={() => input.current?.click()}
        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
      >
        <FileUp className="size-3.5" aria-hidden />
        {progress ? "Reading…" : "Read a buyer PO"}
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ""
          void readFiles(files)
        }}
      />
      {results.length > 0 ? (
        <ul className="w-full space-y-1 text-xs" aria-label="Buyer PO reading results">
          {results.map(({ file, error, retryable }, index) => (
            <li key={index} className={error ? "text-rose-700 dark:text-rose-300" : "text-muted-foreground"}>
              {file.name} — {error ?? "Read"}
              {error && retryable ? (
                <button
                  type="button"
                  disabled={disabled || Boolean(progress)}
                  onClick={() => void readFiles([file])}
                  className="ml-2 font-semibold underline disabled:opacity-50"
                  aria-label={`Retry ${file.name}`}
                >
                  Retry
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
