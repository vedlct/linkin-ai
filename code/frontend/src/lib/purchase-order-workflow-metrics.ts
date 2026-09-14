import type { PurchaseOrder } from "@/types/modules"

/**
 * The yarn and accessories columns beside every order on the PO workflow table.
 *
 * These used to be worked out here, in the browser, from a pile of mock
 * deliveries and stock movements — two of them read out of the viewer's own
 * localStorage. That made them one person's numbers: a second merchandiser at
 * the next desk saw different figures for the same order, and neither matched
 * what yarn and the store were looking at on their own screens.
 *
 * They now arrive on the order itself, counted by the database from the rows
 * those departments work on. What is left here is presentation: turning a set
 * of quantities into the one word a merchandiser reads down the column.
 */

export type PurchaseOrderWorkflowMetrics = {
  yarnSupplierByPo: Record<string, string | undefined>
  yarnEtaByPo: Record<string, string | undefined>
  yarnInspectionDateByPo: Record<string, string | undefined>
  yarnInspectionStatusByPo: Record<string, string | undefined>
  yarnIssuedQtyByPo: Record<string, number>
  yarnReceivedQtyByPo: Record<string, number>
  yarnStockBalanceByPo: Record<string, number>
  /** Whether the yarn for this order can be knitted with yet. */
  inventoryStatusByPo: Record<string, string | undefined>
  /** The same question about its trims. */
  storeInventoryStatusByPo: Record<string, string | undefined>
  storeInspectionDateByPo: Record<string, string | undefined>
  storeInspectionStatusByPo: Record<string, string | undefined>
  storeReceivedQtyByPo: Record<string, number>
  storeIssuedQtyByPo: Record<string, number>
  storeStockBalanceByPo: Record<string, number>
  storeSupplierByPo: Record<string, string | undefined>
  storeEtaByPo: Record<string, string | undefined>
}

/**
 * Is there enough, and can it be used?
 *
 * Read in the order somebody would ask it. A rejected lot is rejected however
 * much of it there is; nothing received is not the same as nothing left; and
 * stock that has not cleared inspection is not stock anybody may knit with,
 * which is why "Under Inspection" is a separate word from "Available".
 */
function resolveInventoryStatus(input: {
  requiredQty: number
  orderStatus?: string | null
  inspectionStatus?: string | null
  receivedQty: number
  issuedQty: number
  stockBalance: number
}) {
  const { requiredQty, orderStatus, inspectionStatus, receivedQty, issuedQty, stockBalance } =
    input

  if (inspectionStatus === "Rejected") {
    return "Rejected"
  }

  if (receivedQty <= 0) {
    // Bought and on its way is a different answer from nobody having bought it.
    return orderStatus === "Ordered" || orderStatus === "In Transit"
      ? "In Transit"
      : "Pending Receipt"
  }

  if (stockBalance <= 0 && issuedQty > 0) {
    return "Issued to Production"
  }

  if (stockBalance <= 0) {
    return "No Stock"
  }

  if (requiredQty > 0 && stockBalance < requiredQty) {
    return "Partial Stock"
  }

  if (inspectionStatus === "Received" || inspectionStatus === "Pending") {
    return "Under Inspection"
  }

  return "Available"
}

/**
 * The same question about accessories.
 *
 * Nobody orders trims through the yarn module, so there is no "In Transit"
 * here: the store's first record of a delivery is the delivery arriving.
 */
function resolveStoreInventoryStatus(input: {
  requiredQty: number
  inspectionStatus?: string | null
  receivedQty: number
  issuedQty: number
  stockBalance: number
}) {
  const { requiredQty, inspectionStatus, receivedQty, issuedQty, stockBalance } = input

  if (inspectionStatus === "Rejected") {
    return "Rejected"
  }

  if (receivedQty <= 0) {
    return "Pending Receipt"
  }

  if (stockBalance <= 0 && issuedQty > 0) {
    return "Issued to Production"
  }

  if (stockBalance <= 0) {
    return "No Stock"
  }

  if (requiredQty > 0 && stockBalance < requiredQty) {
    return "Partial Stock"
  }

  if (
    inspectionStatus === "Received" ||
    inspectionStatus === "Inspected" ||
    inspectionStatus === "Pending"
  ) {
    return "Under Inspection"
  }

  return "Available"
}

/**
 * The columns' lookup tables, built from what each order arrived carrying.
 *
 * Orders fetched without `with_materials` simply have no entry, and the table
 * draws those cells empty — which is the honest answer to "we did not ask".
 */
export function purchaseOrderWorkflowMetrics(
  orders: PurchaseOrder[]
): PurchaseOrderWorkflowMetrics {
  const metrics: PurchaseOrderWorkflowMetrics = {
    yarnSupplierByPo: {},
    yarnEtaByPo: {},
    yarnInspectionDateByPo: {},
    yarnInspectionStatusByPo: {},
    yarnIssuedQtyByPo: {},
    yarnReceivedQtyByPo: {},
    yarnStockBalanceByPo: {},
    inventoryStatusByPo: {},
    storeInventoryStatusByPo: {},
    storeInspectionDateByPo: {},
    storeInspectionStatusByPo: {},
    storeReceivedQtyByPo: {},
    storeIssuedQtyByPo: {},
    storeStockBalanceByPo: {},
    storeSupplierByPo: {},
    storeEtaByPo: {},
  }

  orders.forEach((order) => {
    const materials = order.materials

    if (!materials) {
      return
    }

    const { yarn, accessories } = materials

    metrics.yarnSupplierByPo[order.id] = yarn.supplier ?? undefined
    metrics.yarnEtaByPo[order.id] = yarn.eta ?? undefined
    metrics.yarnInspectionStatusByPo[order.id] = yarn.inspectionStatus ?? undefined
    metrics.yarnInspectionDateByPo[order.id] = yarn.inspectionDate ?? undefined
    metrics.yarnReceivedQtyByPo[order.id] = yarn.receivedQty
    metrics.yarnIssuedQtyByPo[order.id] = yarn.issuedQty
    metrics.yarnStockBalanceByPo[order.id] = yarn.stockBalance
    metrics.inventoryStatusByPo[order.id] = resolveInventoryStatus({
      requiredQty: order.totalYarnKg ?? order.requiredYarnQty ?? 0,
      orderStatus: yarn.orderStatus,
      inspectionStatus: yarn.inspectionStatus,
      receivedQty: yarn.receivedQty,
      issuedQty: yarn.issuedQty,
      stockBalance: yarn.stockBalance,
    })

    metrics.storeSupplierByPo[order.id] = accessories.supplier ?? undefined
    metrics.storeEtaByPo[order.id] = accessories.eta ?? undefined
    metrics.storeInspectionStatusByPo[order.id] = accessories.inspectionStatus ?? undefined
    metrics.storeInspectionDateByPo[order.id] = accessories.inspectionDate ?? undefined
    metrics.storeReceivedQtyByPo[order.id] = accessories.receivedQty
    metrics.storeIssuedQtyByPo[order.id] = accessories.issuedQty
    metrics.storeStockBalanceByPo[order.id] = accessories.stockBalance

    metrics.storeInventoryStatusByPo[order.id] = resolveStoreInventoryStatus({
      requiredQty: order.totalAccessoriesQty ?? 0,
      inspectionStatus: accessories.inspectionStatus,
      receivedQty: accessories.receivedQty,
      issuedQty: accessories.issuedQty,
      stockBalance: accessories.stockBalance,
    })
  })

  return metrics
}
