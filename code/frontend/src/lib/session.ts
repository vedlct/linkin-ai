import { appModuleKeys, userRoles, type Session } from "@/types/auth"

const SESSION_STORAGE_KEY = "linkin-ai-admin-session"

function isValidSession(session: unknown): session is Session {
  if (typeof session !== "object" || session === null) {
    return false
  }

  const candidate = session as Session

  if (
    typeof candidate.accessToken !== "string" ||
    typeof candidate.refreshToken !== "string" ||
    typeof candidate.expiresAt !== "string" ||
    typeof candidate.user !== "object" ||
    candidate.user === null
  ) {
    return false
  }

  return (
    userRoles.includes(candidate.user.role) &&
    Array.isArray(candidate.user.permissions) &&
    candidate.user.permissions.every((permission) =>
      appModuleKeys.includes(permission)
    )
  )
}

function read(storage: Storage): Session | null {
  const rawSession = storage.getItem(SESSION_STORAGE_KEY)

  if (!rawSession) {
    return null
  }

  try {
    const parsedSession = JSON.parse(rawSession)

    if (!isValidSession(parsedSession)) {
      storage.removeItem(SESSION_STORAGE_KEY)
      return null
    }

    return parsedSession
  } catch {
    storage.removeItem(SESSION_STORAGE_KEY)
    return null
  }
}

/**
 * Who this tab is signed in as.
 *
 * Each tab keeps its own sign-in, so two people — the merchandiser and the GM,
 * say — can work side by side in one browser. Kept in one place for the whole
 * browser, a sign-in in the second tab silently became the first tab's too:
 * its screen still named the merchandiser while everything it saved went to
 * the server as the GM.
 *
 * A tab opened fresh starts as whoever signed in last, so opening a link in a
 * new tab does not ask anybody to sign in again. And where another tab of the
 * same person has since renewed the tokens, this tab takes the renewed ones,
 * because renewing retires the old.
 */
export function loadSession() {
  const own = read(sessionStorage)
  const latest = read(localStorage)

  if (!own) {
    if (latest) sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(latest))

    return latest
  }

  if (latest && latest.user.id === own.user.id && Date.parse(latest.expiresAt) > Date.parse(own.expiresAt)) {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(latest))

    return latest
  }

  return own
}

export function saveSession(session: Session) {
  sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
  // The sign-in a new tab starts from.
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
}

/** Sign this tab out, leaving any other person's tab signed in as they were. */
export function clearSession() {
  const own = read(sessionStorage)
  const latest = read(localStorage)

  sessionStorage.removeItem(SESSION_STORAGE_KEY)

  if (!own || !latest || latest.user.id === own.user.id) {
    localStorage.removeItem(SESSION_STORAGE_KEY)
  }
}


