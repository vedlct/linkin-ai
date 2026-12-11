import { MasterDataPage } from "@/pages/merchandise/MasterDataPage"

/**
 * Buyers, on a screen of their own.
 *
 * The four masters have always been one tabbed page. Somebody told to add a
 * buyer had to know that "master data" was where buyers lived and which tab
 * they were behind, which is two pieces of knowledge more than the job needs —
 * so each list is now also reachable directly, with its own place in the menu
 * and its own Add button. It is the same screen underneath: one list, one form,
 * one set of rules, named for what it holds.
 */
export function BuyersSettingsPage() {
  return <MasterDataPage only="Buyers" />
}
