import type { LucideIcon } from "lucide-react"

import type { AppModuleKey, UserRole } from "@/types/auth"

export type NavigationChildItem = {
  label: string
  to: string
  icon?: LucideIcon
  children?: NavigationChildItem[]
  /**
   * The screen exists in the design but is not yet on live data.
   *
   * It stays in the menu so the reach of the system is visible, but it cannot
   * be opened: demonstration figures sitting beside real ones is how a
   * demonstration turns into a misunderstanding.
   */
  comingSoon?: boolean
}

export type NavigationItem = {
  label: string
  to: string
  icon: LucideIcon
  module: AppModuleKey
  allowedRoles: UserRole[]
  children?: NavigationChildItem[]
  /** See NavigationChildItem.comingSoon. */
  comingSoon?: boolean
}
