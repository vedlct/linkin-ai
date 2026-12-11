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
  const session = useAppSelector((state) => state.auth.session)

  const { data } = useGetMeQuery(undefined, { skip: !session })

  useEffect(() => {
    // Only ever an update of who is signed in now. An answer left over from
    // somebody signed in earlier in this tab carries their tokens, and taking
    // it signed the new person in as the old one.
    if (!data || !session || data.user.id !== session.user.id) return

    // The person, from the server; the tokens, this tab's own — they may have
    // been renewed since the answer was asked for.
    if (JSON.stringify(data.user) !== JSON.stringify(session.user)) {
      dispatch(setSession({ ...session, user: data.user }))
    }
  }, [data, session, dispatch])
}
