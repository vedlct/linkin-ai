import { useCallback, useMemo } from "react"

import { getNavigationForUser, roleLabels } from "@/lib/permissions"
import { useAppSelector } from "@/store/hooks"
import type { AppModuleKey } from "@/types/auth"

export function useAuth() {
  const auth = useAppSelector((state) => state.auth)

  const navigation = useMemo(() => {
    if (!auth.user) {
      return []
    }

    return getNavigationForUser(
      auth.user.role,
      auth.user.permissions,
      auth.user.screens
    )
  }, [auth.user])

  /**
   * May this person change this module, or only look at it?
   *
   * Read-without-write is a real grant the client uses: management sees the
   * floors' figures without moving stock, and a merchandiser sees production
   * without recording a hand-over. A screen that shows the button anyway is
   * offering something the server will refuse, and the person clicking it
   * learns that from an error rather than from the screen.
   *
   * This decides what to draw, never what is allowed. The server decides that,
   * on every request, from the same grants — hiding a button is a courtesy, not
   * a control.
   */
  const canWrite = useCallback(
    (module: AppModuleKey) => auth.user?.writable.includes(module) ?? false,
    [auth.user]
  )

  return {
    ...auth,
    navigation,
    canWrite,
    roleLabel: auth.user ? roleLabels[auth.user.role] : null,
  }
}
