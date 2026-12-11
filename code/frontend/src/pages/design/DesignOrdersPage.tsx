import { DepartmentOrderBoard } from "@/components/shared/department-progress"
import { PageHeader } from "@/components/shared/page-header"

/**
 * Design's orders, and the Design block of the PO list beside each: the yarn,
 * fabric and trims the whole order takes. Submitting a consumption sheet fills
 * these in; they can be put right here.
 */
export function DesignOrdersPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Design PO list"
        description="The orders with Design, and the totals the PO list shows for each."
      />
      <DepartmentOrderBoard block="design" />
    </div>
  )
}
