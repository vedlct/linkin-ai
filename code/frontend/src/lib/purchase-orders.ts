import type { PurchaseOrder } from "@/types/modules"

/**
 * What a cell says about an order.
 *
 * Pure lookups over an order the API handed over. The client's sheets carry the
 * same fact under more than one heading — a style is "styleName" on one and
 * "style" on another — and each of these answers with the first one filled in,
 * so a screen asks the question once rather than spelling out the fallbacks
 * everywhere it draws a cell.
 *
 * This file used to be three times as long. The rest was a copy of the order
 * book kept in the viewer's own browser storage, seeded from demo data, with
 * its own create and save: a second, private order book that no colleague and
 * no report could see. Every screen reads the real one now.
 */

export function getPurchaseOrderDisplayNo(order: PurchaseOrder) {
  return order.poNumber
}

export function getPurchaseOrderDisplayStyle(order: PurchaseOrder) {
  return order.styleName || order.style
}

export function getPurchaseOrderDisplayGauge(order: PurchaseOrder) {
  return order.gauge || ""
}

export function getPurchaseOrderDisplayYarn(order: PurchaseOrder) {
  return order.yarn || order.quality || ""
}

export function getPurchaseOrderDisplayQty(order: PurchaseOrder) {
  return order.poQty ?? order.quantity
}

export function getPurchaseOrderDisplayCcd(order: PurchaseOrder) {
  return order.ccd || order.deliveryDate
}

export function getPurchaseOrderDisplayItemNameCode(order: PurchaseOrder) {
  return order.itemNameCode || ""
}

export function getPurchaseOrderDisplayItemName(order: PurchaseOrder) {
  const itemNameCode = getPurchaseOrderDisplayItemNameCode(order)
  if (!itemNameCode) {
    return ""
  }

  const [itemName] = itemNameCode.split("/").map((value) => value.trim())
  return itemName || itemNameCode
}

export function getPurchaseOrderDisplayItemCode(order: PurchaseOrder) {
  const itemNameCode = getPurchaseOrderDisplayItemNameCode(order)
  if (!itemNameCode || !itemNameCode.includes("/")) {
    return ""
  }

  const segments = itemNameCode.split("/").map((value) => value.trim()).filter(Boolean)
  return segments.at(-1) || ""
}

export function getPurchaseOrderDisplayAccessories(order: PurchaseOrder) {
  return order.accessories || ""
}

export function getPurchaseOrderDisplayProductionUnit(order: PurchaseOrder) {
  return order.productionUnit || ""
}

export function getPurchaseOrderDisplayPpStatus(order: PurchaseOrder) {
  return order.ppStatus || ""
}

export function getPurchaseOrderDisplayShipmentSample(order: PurchaseOrder) {
  return order.shipmentSample || ""
}
