import { toast } from "sonner"

import { setSession } from "@/features/auth/auth-slice"
import { messageOf } from "@/lib/po-entry"
import { useSwitchCompanyMutation } from "@/services/linkin-api"
import { useAppDispatch, useAppSelector } from "@/store/hooks"
import type { Company, User } from "@/types/auth"

/**
 * The factory a person is working in: Best Wool or Dynamic.
 *
 * Every list is one factory's — an order whose DSIL ORD says DSIL lives in
 * Dynamic's books — so somebody who holds both picks which one they are in.
 */

/** The name the master schedule uses: DSIL, though Dynamic's company code is DISL. */
export const factoryLabel = (company: Pick<Company, "code">) =>
  company.code.toUpperCase() === "DISL" ? "DSIL" : company.code.toUpperCase()

/** The company an order's factory (BWSL or DSIL) is kept under, if this person holds it. */
export function companyForFactory(user: User | null | undefined, factory: string | null | undefined) {
  const wanted = (factory ?? "").toUpperCase()
  return wanted ? user?.companies.find((company) => factoryLabel(company) === wanted) : undefined
}

/** Move the session to another factory; every list is read again for it. */
export function useCompanySwitch() {
  const dispatch = useAppDispatch()
  const session = useAppSelector((state) => state.auth.session)
  const [switchCompany, { isLoading }] = useSwitchCompanyMutation()

  const switchTo = async (company: Company) => {
    const result = await switchCompany(company.id)
    if ("error" in result || !result.data) {
      toast.error(messageOf("error" in result ? result.error : null, `Could not switch to ${factoryLabel(company)}.`))
      return false
    }
    // At once, not when the session is next read: the top bar says where the lists are from.
    if (session) dispatch(setSession({ ...session, user: result.data }))
    return true
  }

  return { switchTo, switching: isLoading }
}
