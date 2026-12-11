import type { AppModuleKey } from "@/types/auth"

/**
 * The sheets a person types into and comes back to, kept in their own browser.
 *
 * Deliberately short. This list once named thirty-odd keys — a parallel,
 * make-believe version of work the real modules now do: a stock receipt typed
 * here went into the typist's own browser and never reached the store. Those
 * screens and their keys are gone.
 *
 * What is left is genuinely a draft: a sheet somebody is part-way through,
 * where losing it on a refresh would be the only harm. Anything the rest of the
 * building has to see goes to the server instead.
 */
export const moduleFormStorageKeys: Record<
  Exclude<AppModuleKey, "dashboard">,
  string[]
> = {
  design: ["form-design-reports"],

  // The floor's own sheets: the requisitions and progress notes a supervisor
  // types in across a shift.
  production: ["form-linking-store-requisition", "form-finishing-daily-update"],

  // Everything else holds its work on the server, where a second person can
  // see it.
  merchandise: [],
  yarn: [],
  store: [],
  reports: [],
  sample: [],
  sourcing: [],
  budget: [],
  commercial: [],
  quality: [],
  capacity: [],
  schedule: [],

  // Administration keeps nothing in browser storage: a half-typed account is
  // not a draft worth restoring.
  admin: [],
}

export const allFormStorageKeys = Object.values(moduleFormStorageKeys).flat()
