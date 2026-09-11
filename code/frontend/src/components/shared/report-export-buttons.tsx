import { FileSpreadsheet, FileText } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  downloadReportExcel,
  downloadReportPdf,
  type ReportExportTable,
} from "@/lib/report-export"

type ReportExportButtonsProps = {
  reportTitle: string
  tables: ReportExportTable[]
}

export function ReportExportButtons({ reportTitle, tables }: ReportExportButtonsProps) {
  const disabled = tables.length === 0

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => downloadReportExcel(reportTitle, tables)}
      >
        <FileSpreadsheet data-icon="inline-start" />
        Excel
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => downloadReportPdf(reportTitle, tables)}
      >
        <FileText data-icon="inline-start" />
        PDF
      </Button>
    </div>
  )
}
