import { ModuleSettingsPage } from "@/pages/shared/ModuleSettingsPage"

export function MerchandiseSettingsPage() {
  return (
    <ModuleSettingsPage
      title="Merchandise Settings"
      description="Configure the merchandising workspace structure, notifications, and reporting preferences when this module expands."
      sections={[
        {
          title: "Workflow Alerts",
          description:
            "Keep intake, yarn-check, and release notifications grouped by PO priority and buyer commitment.",
        },
        {
          title: "PO Data Rules",
          description:
            "Define which merchandising fields are mandatory before a PO can move into supplier and production follow-up.",
        },
        {
          title: "Report Preferences",
          description:
            "Set the default report views for production follow-up, shipment visibility, and management sharing.",
        },
      ]}
    />
  )
}


