export type ReportExportTable = {
  title: string
  columns: string[]
  rows: Array<Array<string | number | null | undefined>>
}

function normalizeCell(value: string | number | null | undefined) {
  if (value == null || value === "") {
    return "-"
  }

  return String(value)
}

function escapeHtml(value: string | number | null | undefined) {
  return normalizeCell(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function sanitizeFileName(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function escapeXml(value: string | number | null | undefined) {
  return normalizeCell(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function sanitizeSheetName(value: string, fallback: string) {
  const name = value.replace(/[\\/?*:[\]]/g, " ").trim()
  return (name || fallback).slice(0, 31)
}

function getUniqueSheetName(value: string, index: number, usedNames: Set<string>) {
  const fallback = `Report ${index + 1}`
  const baseName = sanitizeSheetName(value, fallback)
  let sheetName = baseName
  let suffix = 2

  while (usedNames.has(sheetName.toLowerCase())) {
    const suffixText = ` (${suffix})`
    sheetName = `${baseName.slice(0, 31 - suffixText.length)}${suffixText}`
    suffix += 1
  }

  usedNames.add(sheetName.toLowerCase())
  return sheetName
}

type ExcelPalette =
  | "Slate"
  | "Cyan"
  | "Indigo"
  | "Emerald"
  | "Amber"
  | "Violet"
  | "Sky"
  | "Rose"
  | "Lime"
  | "Orange"

function getExcelColumnPalette(table: ReportExportTable, columnIndex: number): ExcelPalette {
  const title = table.title.toLowerCase()
  const column = String(table.columns[columnIndex] ?? "").toLowerCase()
  const lastIndex = table.columns.length - 1

  if (title.includes("production summary") || title.includes("production report summary")) {
    if (column.includes("knitting")) return column.includes("total") ? "Orange" : "Cyan"
    if (column.includes("linking")) return column.includes("total") ? "Orange" : "Indigo"
    if (column.includes("pack")) return column.includes("total") ? "Orange" : "Emerald"
    if (column.includes("remarks")) return "Amber"
    return "Slate"
  }

  if (title.includes("initial booking") || title.includes("cfmd") || title.includes("balance")) {
    if (column === "sl" || column === "sl.") return "Violet"
    if (column.includes("buyer")) return "Amber"
    if (column.includes("gauge")) return "Cyan"
    if (column.includes("total")) return "Rose"
    if (column.includes("remarks") || column.includes("type") || column.includes("label")) return "Slate"

    const firstMonthIndex = title.includes("summary") ? 1 : 4
    return (columnIndex - firstMonthIndex) % 2 === 0 ? "Sky" : "Emerald"
  }

  if (title.includes("monthly order status")) {
    if (column.includes("qty/month")) return "Cyan"
    if (column.includes("min/month")) return "Indigo"
    if (column.includes("left/over")) return "Rose"
    if (column.includes("/inv")) return "Lime"
    return "Slate"
  }

  if (title.includes("month/gauge")) {
    if (columnIndex === 0) return "Violet"
    if (columnIndex === lastIndex - 1) return "Amber"
    if (columnIndex === lastIndex) return "Cyan"
    return "Slate"
  }

  if (title.includes("buyer wise")) {
    if (column.includes("yearly total")) return "Amber"
    if (column.includes("yearly average")) return "Cyan"
    return "Slate"
  }

  if (title.includes("slot wise")) {
    if (columnIndex === 0) return "Slate"
    if (columnIndex >= 1 && columnIndex <= 3) return "Cyan"
    if (columnIndex >= 4 && columnIndex <= 6) return "Violet"
    return "Amber"
  }

  if (title.includes("capacity per month")) {
    if (columnIndex === 0 || columnIndex === lastIndex) return "Slate"
    if (columnIndex >= 1 && columnIndex <= 4) return "Cyan"
    if (columnIndex === 5) return "Violet"
    if (columnIndex === 6) return "Amber"
    return "Rose"
  }

  if (column.includes("qty")) return "Cyan"
  if (column.includes("minute") || column.includes(" min")) return "Indigo"
  if (column.includes("balance") || column.includes("left")) return "Rose"
  if (column.includes("remarks")) return "Amber"
  return "Slate"
}

function getExcelBodyStyle(
  table: ReportExportTable,
  columnIndex: number,
  rowIndex: number,
  isNumber: boolean
) {
  const column = String(table.columns[columnIndex] ?? "").toLowerCase()
  const title = table.title.toLowerCase()
  const suffix = isNumber ? "Number" : ""

  if (title.includes("monthly order status") && column.includes("/inv")) {
    return `LimeBody${suffix}`
  }

  if (
    (title.includes("production summary") || title.includes("production report summary")) &&
    column.includes("total")
  ) {
    return `OrangeBody${suffix}`
  }

  return `${rowIndex % 2 === 0 ? "Even" : "Odd"}${suffix}`
}

function buildExcelXml(reportTitle: string, tables: ReportExportTable[]) {
  const usedSheetNames = new Set<string>()
  const worksheets = tables
    .map((table, tableIndex) => {
      const sheetName = getUniqueSheetName(table.title, tableIndex, usedSheetNames)
      const columnCount = Math.max(table.columns.length, 1)
      const columns = table.columns
        .map((column) => {
          const width = Math.min(Math.max(String(column).length * 8 + 24, 90), 220)
          return `<Column ss:AutoFitWidth="0" ss:Width="${width}"/>`
        })
        .join("")
      const headerCells = table.columns
        .map(
          (column, columnIndex) =>
            `<Cell ss:StyleID="Header${getExcelColumnPalette(table, columnIndex)}"><Data ss:Type="String">${escapeXml(column)}</Data></Cell>`
        )
        .join("")
      const dataRows = table.rows
        .map((row, rowIndex) => {
          const cells = table.columns
            .map((_, columnIndex) => {
              const value = row[columnIndex]
              const isNumber = typeof value === "number" && Number.isFinite(value)
              const type = isNumber ? "Number" : "String"
              const style = getExcelBodyStyle(table, columnIndex, rowIndex, isNumber)
              return `<Cell ss:StyleID="${style}"><Data ss:Type="${type}">${escapeXml(value)}</Data></Cell>`
            })
            .join("")
          return `<Row ss:AutoFitHeight="1">${cells}</Row>`
        })
        .join("")
      const emptyRow = `<Row><Cell ss:StyleID="Empty" ss:MergeAcross="${columnCount - 1}"><Data ss:Type="String">No data</Data></Cell></Row>`

      return `
        <Worksheet ss:Name="${escapeXml(sheetName)}">
          <Table>
            ${columns || '<Column ss:AutoFitWidth="0" ss:Width="120"/>'}
            <Row ss:Height="28">
              <Cell ss:StyleID="Title" ss:MergeAcross="${columnCount - 1}"><Data ss:Type="String">${escapeXml(reportTitle)}</Data></Cell>
            </Row>
            <Row ss:Height="22">
              <Cell ss:StyleID="Section" ss:MergeAcross="${columnCount - 1}"><Data ss:Type="String">${escapeXml(table.title)}</Data></Cell>
            </Row>
            <Row ss:Height="22">${headerCells}</Row>
            ${dataRows || emptyRow}
          </Table>
          <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
            <FreezePanes/><FrozenNoSplit/><SplitHorizontal>3</SplitHorizontal><TopRowBottomPane>3</TopRowBottomPane>
            <Selected/>
          </WorksheetOptions>
          <AutoFilter x:Range="R3C1:R${Math.max(table.rows.length + 3, 3)}C${columnCount}" xmlns="urn:schemas-microsoft-com:office:excel"/>
        </Worksheet>`
    })
    .join("")

  return `<?xml version="1.0"?>
    <?mso-application progid="Excel.Sheet"?>
    <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
      xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:x="urn:schemas-microsoft-com:office:excel"
      xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
      <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
        <Title>${escapeXml(reportTitle)}</Title>
      </DocumentProperties>
      <Styles>
        <Style ss:ID="Default" ss:Name="Normal">
          <Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10"/>
        </Style>
        <Style ss:ID="Title">
          <Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D8D3C9"/></Borders><Font ss:FontName="Calibri" ss:Size="16" ss:Bold="1" ss:Color="#0F172A"/><Interior ss:Color="#FAF9F6" ss:Pattern="Solid"/>
        </Style>
        <Style ss:ID="Section">
          <Alignment ss:Horizontal="Left" ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1" ss:Color="#0F172A"/><Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
        </Style>
        ${[
          ["Slate", "#F1F5F9", "#1E293B"],
          ["Cyan", "#ECFEFF", "#0E7490"],
          ["Indigo", "#EEF2FF", "#4338CA"],
          ["Emerald", "#ECFDF5", "#047857"],
          ["Amber", "#FFFBEB", "#B45309"],
          ["Violet", "#F5F3FF", "#6D28D9"],
          ["Sky", "#F0F9FF", "#0369A1"],
          ["Rose", "#FFF1F2", "#BE123C"],
          ["Lime", "#ECFCCB", "#365314"],
          ["Orange", "#FFF7ED", "#C2410C"],
        ]
          .map(
            ([name, fill, color]) =>
              `<Style ss:ID="Header${name}"><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/></Borders><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="${color}"/><Interior ss:Color="${fill}" ss:Pattern="Solid"/></Style>`
          )
          .join("")}
        <Style ss:ID="Even"><Alignment ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D7E2F0"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D7E2F0"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D7E2F0"/></Borders><Interior ss:Color="#EAF3FF" ss:Pattern="Solid"/></Style>
        <Style ss:ID="Odd"><Alignment ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D7E2F0"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D7E2F0"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#D7E2F0"/></Borders><Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/></Style>
        <Style ss:ID="EvenNumber" ss:Parent="Even"><Alignment ss:Horizontal="Right" ss:Vertical="Center"/><NumberFormat ss:Format="#,##0.00"/></Style>
        <Style ss:ID="OddNumber" ss:Parent="Odd"><Alignment ss:Horizontal="Right" ss:Vertical="Center"/><NumberFormat ss:Format="#,##0.00"/></Style>
        <Style ss:ID="LimeBody" ss:Parent="Even"><Interior ss:Color="#F7FEE7" ss:Pattern="Solid"/><Font ss:Bold="1" ss:Color="#0F172A"/></Style>
        <Style ss:ID="LimeBodyNumber" ss:Parent="LimeBody"><Alignment ss:Horizontal="Right" ss:Vertical="Center"/><NumberFormat ss:Format="#,##0.00"/></Style>
        <Style ss:ID="OrangeBody" ss:Parent="Even"><Interior ss:Color="#FFF7ED" ss:Pattern="Solid"/><Font ss:Bold="1" ss:Color="#9A3412"/></Style>
        <Style ss:ID="OrangeBodyNumber" ss:Parent="OrangeBody"><Alignment ss:Horizontal="Right" ss:Vertical="Center"/><NumberFormat ss:Format="#,##0.00"/></Style>
        <Style ss:ID="Empty" ss:Parent="Even"><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Font ss:Italic="1" ss:Color="#64748B"/></Style>
      </Styles>
      ${worksheets}
    </Workbook>`
}

function buildTableHtml(table: ReportExportTable) {
  const headerCells = table.columns
    .map((column) => `<th>${escapeHtml(column)}</th>`)
    .join("")
  const bodyRows = table.rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`
    )
    .join("")

  return `
    <section>
      <h2>${escapeHtml(table.title)}</h2>
      <table>
        <thead><tr>${headerCells}</tr></thead>
        <tbody>${bodyRows || `<tr><td colspan="${table.columns.length}">No data</td></tr>`}</tbody>
      </table>
    </section>
  `
}

function buildReportHtml(reportTitle: string, tables: ReportExportTable[]) {
  return `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(reportTitle)}</title>
        <style>
          body { font-family: Arial, sans-serif; color: #111827; }
          h1 { font-size: 22px; margin: 0 0 16px; }
          h2 { font-size: 16px; margin: 22px 0 8px; }
          table { border-collapse: collapse; width: 100%; margin-bottom: 18px; }
          th, td { border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 11px; vertical-align: top; }
          th { background: #f1f5f9; font-weight: 700; }
          @media print {
            body { margin: 12mm; }
            section { break-inside: avoid; }
          }
        </style>
      </head>
      <body>
        <h1>${escapeHtml(reportTitle)}</h1>
        ${tables.map(buildTableHtml).join("")}
      </body>
    </html>`
}

export function downloadReportExcel(reportTitle: string, tables: ReportExportTable[]) {
  const xml = buildExcelXml(reportTitle, tables)
  const blob = new Blob(["\ufeff", xml], {
    type: "application/vnd.ms-excel",
  })
  const link = document.createElement("a")
  const url = URL.createObjectURL(blob)

  link.href = url
  link.download = `${sanitizeFileName(reportTitle) || "report"}.xls`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function downloadReportPdf(reportTitle: string, tables: ReportExportTable[]) {
  const printWindow = window.open("", "_blank")

  if (!printWindow) {
    return
  }

  printWindow.document.open()
  printWindow.document.write(buildReportHtml(reportTitle, tables))
  printWindow.document.close()
  printWindow.focus()
  printWindow.setTimeout(() => {
    printWindow.print()
  }, 250)
}
