import { PageHeader } from "@/components/shared/page-header"
import { ReportExportButtons } from "@/components/shared/report-export-buttons"
import { OrderSummaryBuyerWiseTable } from "@/components/reports/order-summary-buyer-wise-table"
import { OrderSummaryMonthGaugeTable } from "@/components/reports/order-summary-month-gauge-table"
import { OrderSummaryMonthlyStatusTable } from "@/components/reports/order-summary-monthly-status-table"
import {
  computedOrderSummaryMonthGaugeRows,
  computedOrderSummaryBuyerWiseRows,
  computedOrderSummaryBuyerWiseFooterRows,
} from "@/lib/unified-order-data"
import {
  orderSummaryMonthlyStatusCapacities,
  orderSummaryMonthlyStatusRows,
  orderSummaryMonthlyStatusTotals,
} from "@/mock/order-summary"
import { reportMonths } from "@/types/order-summary"

function getMonthlyStatusCapacity(index: number) {
  if (index < 5) {
    const capacity = orderSummaryMonthlyStatusCapacities[index]

    return [capacity?.label ?? "", capacity?.monthlyCapacity ?? ""]
  }

  if (index === 5) {
    return ["GG", "GG/Qty Wise Capacity Per Month"]
  }

  const capacity = orderSummaryMonthlyStatusCapacities[index - 6]

  return [capacity?.label ?? "", capacity?.qtyCapacity ?? ""]
}

export function OrderSummaryPage() {
  const exportTables = [
    {
      title: "Monthly Order Status 2026",
      columns: [
        "GG",
        "GG/MIN Wise Capacity/Month",
        "SL",
        "Month",
        "Qty/Month (CFMD+Pre-Booked)",
        "Min/Month (CFMD+Pre-Booked)",
        "Left/Over Min/Month",
        "Order Qty/Inv",
        "Shipped Qty/Inv",
        "Excess Qty/Inv",
        "Shipped Value/Inv",
      ],
      rows: [
        ...orderSummaryMonthlyStatusRows.map((row, index) => {
          const [capacityLabel, capacityValue] = getMonthlyStatusCapacity(index)

          return [
            capacityLabel,
            capacityValue,
            row.serial,
            row.month,
            row.totalQty,
            row.totalMin,
            row.leftOverMin,
            row.orderQtyInv,
            row.shippedQtyInv,
            row.excessQtyInv,
            row.shippedValueInv,
          ]
        }),
        [
          "G.T",
          orderSummaryMonthlyStatusCapacities.find((capacity) => capacity.label === "G.T")
            ?.qtyCapacity ?? "",
          "TOTAL",
          "",
          orderSummaryMonthlyStatusTotals.totalQty,
          orderSummaryMonthlyStatusTotals.totalMin,
          "",
          orderSummaryMonthlyStatusTotals.orderQtyInv,
          orderSummaryMonthlyStatusTotals.shippedQtyInv,
          orderSummaryMonthlyStatusTotals.excessQtyInv,
          orderSummaryMonthlyStatusTotals.shippedValueInv,
        ],
      ],
    },
    {
      title: "Month/Gauge Wise Qty + Minutes",
      columns: [
        "GG / Minute / Qty",
        ...reportMonths,
        "Yearly GG Wise Total Qty+Min",
        "Yearly Buyer/Brand Wise Average Min",
      ],
      rows: computedOrderSummaryMonthGaugeRows.map((row) => [
        row.label,
        ...reportMonths.map((month) => row.months[month] ?? "-"),
        row.yearlyTotal ?? "-",
        row.yearlyAverage ?? "-",
      ]),
    },
    {
      title: "Buyer Wise Qty/Min Per Month",
      columns: [
        "SL",
        "Buyer Name",
        "Type",
        ...reportMonths,
        "Yearly Total",
        "Yearly Average",
      ],
      rows: [
        ...computedOrderSummaryBuyerWiseRows.flatMap((row) => [
          [
            row.serial,
            row.buyerName,
            "Qty",
            ...reportMonths.map((month) => row.months[month]?.qty ?? ""),
            row.yearlyQty,
            row.yearlyAverage,
          ],
          [
            row.serial,
            row.buyerName,
            "Min",
            ...reportMonths.map((month) => row.months[month]?.min ?? ""),
            row.yearlyMin,
            row.yearlyAverage,
          ],
        ]),
        ...computedOrderSummaryBuyerWiseFooterRows.map((row) => [
          "",
          row.label,
          "",
          ...reportMonths.map((month) => row.months[month] ?? ""),
          row.yearlyTotal ?? "",
          row.yearlyAverage ?? "",
        ]),
      ],
    },
  ]

  return (
    <div className="space-y-16">
      <PageHeader
        title="Order Summary"
        actions={
          <ReportExportButtons
            reportTitle="Order Summary"
            tables={exportTables}
          />
        }
      />
      <OrderSummaryMonthlyStatusTable
        capacities={orderSummaryMonthlyStatusCapacities}
        rows={orderSummaryMonthlyStatusRows}
        totals={orderSummaryMonthlyStatusTotals}
      />
      <OrderSummaryMonthGaugeTable rows={computedOrderSummaryMonthGaugeRows} />
      <OrderSummaryBuyerWiseTable
        rows={computedOrderSummaryBuyerWiseRows}
        footerRows={computedOrderSummaryBuyerWiseFooterRows}
      />
    </div>
  )
}
