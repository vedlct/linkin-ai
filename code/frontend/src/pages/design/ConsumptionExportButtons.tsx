import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import type { DesignRequest, DesignYarnBreakdown } from "@/services/linkin-api"
import { messageOf } from "../budget/budget-format"
import {
  consumptionExport,
  consumptionPdf,
  consumptionZip,
  downloadConsumption,
  type ConsumptionExport,
} from "./consumption-export"

export function ConsumptionPdfButton({
  label,
  build,
}: {
  label: string
  build: () => ConsumptionExport[]
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const sheets = build()
          const bytes = await consumptionPdf(sheets)
          downloadConsumption(bytes, `${sheets[0].name}.pdf`, "application/pdf")
        } catch (error) {
          toast.error(messageOf(error, "The PDF could not be generated."))
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? "Generating PDF…" : label}
    </Button>
  )
}

export function ConsumptionExportButtons({ ids }: { ids: number[] }) {
  const [busy, setBusy] = useState(false)
  const run = async (zip: boolean) => {
    if (!ids.length || ids.length > 50) {
      toast.error("Select between 1 and 50 consumption sheets.")
      return
    }
    setBusy(true)
    try {
      const sheets: ConsumptionExport[] = []
      for (const id of ids) {
        const request = (await api.get(`/design-requests/${id}`)).data
          .data as DesignRequest
        const breakdowns = (await api.get(`/design-requests/${id}/breakdowns`))
          .data.data as DesignYarnBreakdown[]
        if (!request.lines.length)
          throw new Error(
            `Design has not prepared ${request.style_no ?? "this sheet"} yet.`
          )
        if (breakdowns.length)
          for (const breakdown of breakdowns)
            sheets.push(consumptionExport(request, breakdown))
        else sheets.push(consumptionExport(request))
      }
      const bytes = zip
        ? await consumptionZip(sheets)
        : await consumptionPdf(sheets)
      downloadConsumption(
        bytes,
        `consumption-${ids.length}-sheets.${zip ? "zip" : "pdf"}`,
        zip ? "application/zip" : "application/pdf"
      )
      toast.success(
        `${sheets.length} saved sheet(s) exported.${zip ? " ZIP contains PDF and Excel files." : ""}`
      )
    } catch (error) {
      toast.error(
        messageOf(
          error,
          error instanceof Error ? error.message : "Export failed."
        )
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm">{ids.length} selected</span>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || !ids.length}
        onClick={() => void run(false)}
      >
        Export PDF
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || !ids.length}
        onClick={() => void run(true)}
      >
        Export ZIP (PDF + Excel)
      </Button>
    </div>
  )
}
