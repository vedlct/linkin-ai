import { useEffect } from "react"

import { setSession } from "@/features/auth/auth-slice"
import { useGetMeQuery } from "@/services/linkin-api"
import { useAppDispatch, useAppSelector } from "@/store/hooks"

/**
 * Bring the stored session back in step with the server.
 *
 * The session lives in browser storage and used to be written only at sign-in,
 * so anything an administrator changed — a module added to a role, a menu item
 * taken away — reached somebody only after they signed out and in again. Nobody
 * signs out. This asks the server on every load, and again whenever something
 * tagged "Auth" is invalidated, which is what changing a role does.
 */
export function useSessionRefresh() {
  const dispatch = useAppDispatch()
  const isAuthenticated = useAppSelector((state) => state.auth.isAuthenticated)

  const { data } = useGetMeQuery(undefined, { skip: !isAuthenticated })

  useEffect(() => {
    if (data) {
      dispatch(setSession(data))
    }
  }, [data, dispatch])
}
