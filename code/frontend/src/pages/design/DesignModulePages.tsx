/**
 * The two design screens that are still scaffolding.
 *
 * Everything else this module does now goes through DesignRequestsPage, which
 * reads the consumption sheets from the server. These two are a form and a
 * settings page: they hold nothing the database knows about, and they are here
 * because the screens table names them.
 */

import { ModuleFormPage } from "@/pages/shared/ModuleFormPage"
import { ModuleSettingsPage } from "@/pages/shared/ModuleSettingsPage"

export function DesignReportsPage() {
  return (
    <ModuleFormPage
      title="Design Reports"
      description="Prepare design-side reporting for style readiness, revisions, and consumption assumptions."
      storageKey="form-design-reports"
      fields={[
        { name: "reportDate", label: "Report Date", type: "date" },
        { name: "openRequests", label: "Open Requests", placeholder: "08" },
        { name: "revisedStyles", label: "Revised Styles", placeholder: "03" },
        { name: "approvedLayouts", label: "Approved Layouts", placeholder: "05" },
        {
          name: "remarks",
          label: "Remarks",
          type: "textarea",
          placeholder: "Weekly design summary for management review.",
        },
      ]}
    />
  )
}

export function DesignSettingsPage() {
  return (
    <ModuleSettingsPage
      title="Design Settings"
      description="Control how the design workspace groups requests, style references, and internal reporting."
      sections={[
        {
          title: "Request Flow",
          description:
            "Set how design requests are categorized and prioritized by buyer, style, and urgency.",
        },
        {
          title: "Consumption Rules",
          description:
            "Define the default assumptions used when the design team records yarn or sample consumption estimates.",
        },
        {
          title: "Report Output",
          description:
            "Choose the default fields shown in design summaries and style / PO review exports.",
        },
      ]}
    />
  )
}




