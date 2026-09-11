import { useMemo, useState } from "react"

import { DataTable, type DataTableColumn } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { StatusBadge } from "@/components/shared/status-badge"
import { mockUsers } from "@/mock/auth"
import { poStatusToStage } from "@/components/shared/stage-tracker"
import {
  getOrderDisplayNo,
  getOrderDisplayStyle,
} from "@/lib/purchase-order-table-columns"
import {
  getPurchaseOrderDisplayCcd,
  getPurchaseOrderDisplayItemNameCode,
  getPurchaseOrderDisplayPpStatus,
  getPurchaseOrderDisplayQty,
  getPurchaseOrderDisplayShipmentSample,
} from "@/lib/purchase-orders"
import { createPurchaseOrderWorkflowMetrics } from "@/lib/purchase-order-workflow-metrics"
import { workflowProgressByStatus } from "@/lib/workflow-status"
import { useAppSelector } from "@/store/hooks"
import type { ManagementReportRow, ReportPageProps } from "@/types/reports"

function normalizeText(value: string | undefined) {
  return value?.trim().toLowerCase() ?? ""
}

function formatNumber(value: number | undefined) {
  return new Intl.NumberFormat("en-US").format(value ?? 0)
}

function buildCurrentStage(status: string) {
  return poStatusToStage(status)
}

function getProgress(status: string) {
  return workflowProgressByStatus[status as keyof typeof workflowProgressByStatus] ?? 0
}

function isStoreStageStatus(status: string) {
  return [
    "Store Processing",
    "Store Ready",
    "Sent to Knitting",
    "Knitting In Progress",
    "Knitting Completed",
    "Sent to Linking",
    "Linking In Progress",
    "Linking Completed",
    "Sent to Finishing",
    "Finishing In Progress",
    "Ready to Ship",
    "Completed",
  ].includes(status)
}

function selectOptions(values: string[], label: string) {
  return [
    label,
    ...Array.from(new Set(values.filter(Boolean))).sort((a, b) =>
      a.localeCompare(b)
    ),
  ]
}

const demoMerchandiseNames = [
  "Showmik Roy",
  "Showmik Roy",
  "Naiem hossain",
  "Naiem hossain",
  "Naiem hossain",
] as const

function ManagementPoDetailTrackerReport({
  title,
  includeDemoRows = false,
}: ReportPageProps) {
  const purchaseOrders = useAppSelector(
    (state) => state.merchandise.purchaseOrders
  )
  const deliveryBatches = useAppSelector(
    (state) => state.yarnCheck.deliveryBatches
  )
  const stockMovements = useAppSelector((state) => state.yarnCheck.stockMovements)
  const supplierOrders = useAppSelector((state) => state.yarnCheck.supplierOrders)
  const [searchQuery, setSearchQuery] = useState("")
  const [activeStatusFilter, setActiveStatusFilter] = useState("All Status")
  const defaultMerchandiseName =
    mockUsers.find((user) => user.role === "merchandising_user")?.name ??
    "Merchandising Team"

  const workflowMetrics = useMemo(
    () =>
      createPurchaseOrderWorkflowMetrics({
        purchaseOrders,
        deliveryBatches,
        stockMovements,
        supplierOrders,
      }),
    [deliveryBatches, purchaseOrders, stockMovements, supplierOrders]
  )

  const reportRows = useMemo<ManagementReportRow[]>(
    () => {
      const buildReportRow = (
        order: ManagementReportRow,
        merchandiseName: string,
        rowId?: string
      ): ManagementReportRow => ({
        ...order,
        id: rowId ?? order.id,
        merchandiseName,
        materialSummary: {
          yarnKg: order.totalYarnKg ?? 0,
          fabricKg: order.totalFabricKg ?? 0,
          accessoriesQty: order.totalAccessoriesQty ?? 0,
        },
        eta: isStoreStageStatus(order.status)
          ? workflowMetrics.storeEtaByPo[order.id] ?? ""
          : workflowMetrics.yarnEtaByPo[order.id] ?? order.yarnEta ?? "",
        inventoryStatus:
          workflowMetrics.inventoryStatusByPo[order.id] ?? "Pending Receipt",
        inspectionStatus: isStoreStageStatus(order.status)
          ? workflowMetrics.storeInspectionStatusByPo[order.id] ?? "Pending"
          : workflowMetrics.yarnInspectionStatusByPo[order.id] ?? "Pending",
        progress: getProgress(order.status),
        currentStage: buildCurrentStage(order.status),
      })

      const baseRows = purchaseOrders.map((order) =>
        buildReportRow(order as ManagementReportRow, defaultMerchandiseName)
      )

      const demoRows = demoMerchandiseNames.flatMap((merchandiseName, index) => {
        const sourceOrder = purchaseOrders[index % purchaseOrders.length]

        if (!sourceOrder) {
          return []
        }

        return [
          buildReportRow(
            sourceOrder as ManagementReportRow,
            merchandiseName,
            `${sourceOrder.id}-management-demo-${index + 1}`
          ),
        ]
      })

      return includeDemoRows ? [...baseRows, ...demoRows] : baseRows
    },
    [defaultMerchandiseName, includeDemoRows, purchaseOrders, workflowMetrics]
  )

  const filterOptions = useMemo(
    () => selectOptions(reportRows.map((row) => row.status), "All Status"),
    [reportRows]
  )

  const filteredRows = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase()

    return reportRows.filter((row) => {
      const matchesSearch =
        !normalizedSearch ||
        [
          getOrderDisplayNo(row),
          row.merchandiseName,
          row.buyer,
          getOrderDisplayStyle(row),
          row.styleNo,
          row.color,
          getPurchaseOrderDisplayItemNameCode(row),
        ].some((value) =>
          normalizeText(String(value ?? "")).includes(normalizedSearch)
        )

      if (!matchesSearch) {
        return false
      }

      if (activeStatusFilter === "All Status") {
        return true
      }

      return normalizeText(row.status) === normalizeText(activeStatusFilter)
    })
  }, [activeStatusFilter, reportRows, searchQuery])

  const columns = useMemo<DataTableColumn<ManagementReportRow>[]>(
    () => [
      {
        key: "sl",
        header: "SL",
        className: "min-w-[2.75rem] whitespace-nowrap",
        render: (_row: ManagementReportRow, rowIndex: number) =>
          String(rowIndex + 1).padStart(2, "0"),
      },
      {
        key: "poNumber",
        header: "PO Number",
        className: "min-w-[5.75rem]",
        render: (row) => getOrderDisplayNo(row),
      },
      {
        key: "merchandiseName",
        header: "Merchandise Name",
        className: "min-w-[7rem]",
        render: (row) => row.merchandiseName || "-",
      },
      {
        key: "buyer",
        header: "Buyer",
        className: "min-w-[5.5rem]",
        render: (row) => row.buyer || "-",
      },
      {
        key: "styleName",
        header: "Style Name",
        className: "min-w-[7rem]",
        render: (row) => getOrderDisplayStyle(row),
      },
      {
        key: "styleNo",
        header: "Style Number",
        className: "min-w-[5.75rem]",
        render: (row) => row.styleNo || "-",
      },
      {
        key: "quantity",
        header: "Quantity",
        className: "min-w-[5rem]",
        render: (row) => formatNumber(getPurchaseOrderDisplayQty(row)),
      },
      {
        key: "colors",
        header: "Colors",
        className: "min-w-[5.5rem]",
        render: (row) => row.color || "-",
      },
      {
        key: "ccd",
        header: "CCD",
        className: "min-w-[5.75rem]",
        render: (row) => getPurchaseOrderDisplayCcd(row) || "-",
      },
      {
        key: "materialSummary",
        header: "Material Summary",
        className: "min-w-[8rem]",
        render: (row) => (
          <div className="space-y-0.5 text-[10px] leading-4">
            <p>Yarn: {formatNumber(row.materialSummary.yarnKg)} kg</p>
            <p>Fabric: {formatNumber(row.materialSummary.fabricKg)} kg</p>
            <p>Accessories: {formatNumber(row.materialSummary.accessoriesQty)} pcs</p>
          </div>
        ),
      },
      {
        key: "eta",
        header: "ETA",
        className: "min-w-[5.75rem]",
        render: (row) => row.eta || "-",
      },
      {
        key: "inventoryStatus",
        header: "Inventory Status",
        className: "min-w-[6.5rem]",
        render: (row) => <StatusBadge value={row.inventoryStatus} />,
      },
      {
        key: "inspectionStatus",
        header: "Inspection Status",
        className: "min-w-[6.25rem]",
        render: (row) => <StatusBadge value={row.inspectionStatus} />,
      },
      {
        key: "ppStatus",
        header: "PP Status",
        className: "min-w-[5.75rem]",
        render: (row) => getPurchaseOrderDisplayPpStatus(row) || "-",
      },
      {
        key: "shipmentSample",
        header: "Shipment Sample",
        className: "min-w-[6.25rem]",
        render: (row) => getPurchaseOrderDisplayShipmentSample(row) || "-",
      },
      {
        key: "progress",
        header: "Progress (%)",
        className: "min-w-[6.5rem]",
        render: (row) => (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
              <span>{row.progress}%</span>
            </div>
            <div className="h-2 rounded-full bg-muted">
              <div
                className="h-2 rounded-full bg-primary transition-all"
                style={{ width: `${row.progress}%` }}
              />
            </div>
          </div>
        ),
      },
      {
        key: "currentStage",
        header: "Current Stage",
        className: "min-w-[6.5rem]",
      },
      {
        key: "status",
        header: "Status",
        className: "min-w-[6.25rem]",
        render: (row) => <StatusBadge value={row.status} />,
      },
    ],
    []
  )
  const exportTables = useMemo(
    () => [
      {
        title,
        columns: [
          "SL",
          "PO Number",
          "Merchandise Name",
          "Buyer",
          "Style Name",
          "Style Number",
          "Quantity",
          "Colors",
          "CCD",
          "Material Summary",
          "ETA",
          "Inventory Status",
          "Inspection Status",
          "PP Status",
          "Shipment Sample",
          "Progress (%)",
          "Current Stage",
          "Status",
        ],
        rows: filteredRows.map((row, index) => [
          String(index + 1).padStart(2, "0"),
          getOrderDisplayNo(row),
          row.merchandiseName || "-",
          row.buyer || "-",
          getOrderDisplayStyle(row),
          row.styleNo || "-",
          formatNumber(getPurchaseOrderDisplayQty(row)),
          row.color || "-",
          getPurchaseOrderDisplayCcd(row) || "-",
          `Yarn: ${formatNumber(row.materialSummary.yarnKg)} kg; Fabric: ${formatNumber(row.materialSummary.fabricKg)} kg; Accessories: ${formatNumber(row.materialSummary.accessoriesQty)} pcs`,
          row.eta || "-",
          row.inventoryStatus,
          row.inspectionStatus,
          getPurchaseOrderDisplayPpStatus(row) || "-",
          getPurchaseOrderDisplayShipmentSample(row) || "-",
          `${row.progress}%`,
          row.currentStage,
          row.status,
        ]),
      },
    ],
    [filteredRows, title]
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        actions={<ReportExportButtons reportTitle={title} tables={exportTables} />}
      />

      <SearchFilterBar
        filters={filterOptions}
        activeFilter={activeStatusFilter}
        onFilterChange={setActiveStatusFilter}
        searchPlaceholder="Search PO, merchandise, buyer, style, style number, colors, item name"
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        compact
      />

      {filteredRows.length === 0 ? (
        <EmptyState
          title="No report rows found"
          description="Try another search or adjust the management filters."
        />
      ) : (
        <DataTable searchable={false} columns={columns} data={filteredRows} compact />
      )}
    </div>
  )
}

export function MerchandiseManagementReportPage() {
  return <ManagementPoDetailTrackerReport title="Merchandise Management Report" />
}

export function ManagementPoDetailTrackerPage() {
  return (
    <ManagementPoDetailTrackerReport
      title="PO Detail Tracker"
      includeDemoRows
    />
  )
}


