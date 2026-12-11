import { MasterDataPage } from "@/pages/merchandise/MasterDataPage"

/**
 * Suppliers, on a screen of their own.
 *
 * Under Sourcing rather than Merchandise, because that is the module the server
 * checks before it will add one: the people who negotiated the lead time are
 * the people who know it. See {@link BuyersSettingsPage}.
 */
export function SuppliersSettingsPage() {
  return <MasterDataPage only="Suppliers" />
}
