import type { AppModuleKey } from "@/types/auth"

export const moduleFormStorageKeys: Record<
  Exclude<AppModuleKey, "dashboard">,
  string[]
> = {
  merchandise: [
    "form-merchandise-fetch-po",
    "form-merchandise-yarn-request",
    "form-merchandise-supplier-follow-up",
    "form-merchandise-production-updates",
    "form-merchandise-management-report",
  ],
  design: [
    "form-design-request",
    "form-design-consumption",
    "form-design-reports",
  ],
  yarn: [
    "form-yarn-po-intake",
    "form-yarn-supplier-receipt",
    "form-yarn-inspection",
    "form-yarn-floor-delivery",
    "form-yarn-management-report",
  ],
  store: [
    "form-store-accessories-po",
    "form-store-stock-receipt",
    "form-store-inspection",
    "form-store-floor-delivery",
    "form-store-status-report",
  ],
  reports: ["form-report-po-tracker"],

  // Modules added with the Rev 3 work. Their forms are held on the server
  // rather than in browser storage, so they have no keys here.
  sample: [],
  sourcing: [],
  budget: [],
  commercial: [],
  quality: [],
  capacity: [],

  // The floor's own sheets. Kept here because these are the requisitions and
  // progress notes a supervisor types in and comes back to.
  production: [
    "form-linking-store-requisition",
    "form-finishing-daily-update",
  ],

  // Administration keeps nothing in browser storage: a half-typed account is
  // not a draft worth restoring.
  admin: [],
}

export const allFormStorageKeys = Object.values(moduleFormStorageKeys).flat()


