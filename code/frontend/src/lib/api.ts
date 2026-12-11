import axios, { AxiosError } from "axios"

import { loadSession, saveSession, clearSession } from "@/lib/session"

/**
 * The one way this application talks to the server.
 *
 * Every request carries the bearer token from the stored session. The acting
 * company is deliberately NOT sent as a header: it lives on the session
 * server-side, so a caller cannot ask to be treated as being in the other
 * company simply by saying so. Switching company is its own endpoint.
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000/api/v1",
  timeout: 20000,
  headers: { Accept: "application/json" },
})

/**
 * How long to wait on a request that is doing real work.
 *
 * Twenty seconds is right for a list or a save: past that something is wrong
 * and saying so beats a spinner that never stops. Reading a purchase order is
 * not that kind of request — the document goes to the OCR service, and a
 * twenty-seven page order measured sixty-seven seconds. Under the ordinary
 * timeout the browser gave up while the server was still working, and the file
 * was read successfully into a queue the person had already been told had
 * failed.
 *
 * Passed per request rather than raised globally, so one slow operation does
 * not make every other screen hang before it admits defeat.
 */
export const READING_TIMEOUT = 300000

api.interceptors.request.use((config) => {
  const session = loadSession()

  if (session?.accessToken) {
    config.headers.Authorization = `Bearer ${session.accessToken}`
  }

  return config
})

/** The error shape the API always returns: a code to branch on, a message to read. */
export type ApiError = {
  code: string
  message: string
  details?: Record<string, string[]>
  requestId?: string
}

/**
 * Turn any failure into the same shape, so callers never have to guess whether
 * they are holding an axios error, a network failure or a server response.
 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof AxiosError) {
    const body = error.response?.data as
      | { error?: { code?: string; message?: string; details?: Record<string, string[]>; request_id?: string } }
      | undefined

    if (body?.error) {
      // A validation refusal carries its reasons per field. "Some of what was
      // sent could not be accepted" on its own leaves a person guessing which
      // box; the first reasons say it.
      const reasons = Object.values(body.error.details ?? {}).flat().slice(0, 3)

      return {
        code: body.error.code ?? "unknown",
        message:
          reasons.length > 0
            ? `${body.error.message ?? "Some of what was sent could not be accepted."} ${reasons.join(" ")}`
            : (body.error.message ?? "Something went wrong."),
        details: body.error.details,
        requestId: body.error.request_id,
      }
    }

    if (error.code === "ECONNABORTED") {
      return { code: "timeout", message: "The server took too long to answer." }
    }

    if (!error.response) {
      return {
        code: "network",
        message: "Could not reach the server. Check that the API is running.",
      }
    }

    return {
      code: `http_${error.response.status}`,
      message: error.message,
    }
  }

  return { code: "unknown", message: String(error) }
}

/**
 * A single retry of a failed access token, using the refresh token.
 *
 * Only one refresh runs at a time: several requests failing together should
 * not each start their own, or they would race and invalidate each other.
 */
let refreshing: Promise<string | null> | null = null

async function refreshAccessToken(): Promise<string | null> {
  const session = loadSession()

  if (!session?.refreshToken) {
    return null
  }

  try {
    const response = await axios.post(
      `${api.defaults.baseURL}/auth/refresh`,
      { refresh_token: session.refreshToken },
      { headers: { Accept: "application/json" } }
    )

    const accessToken = response.data?.data?.access_token as string | undefined

    if (!accessToken) {
      return null
    }

    saveSession({
      ...session,
      accessToken,
      expiresAt: response.data?.data?.expires_at ?? session.expiresAt,
    })

    return accessToken
  } catch {
    clearSession()
    return null
  }
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as (typeof error.config & { _retried?: boolean }) | undefined
    const code = (error.response?.data as { error?: { code?: string } } | undefined)?.error?.code

    const tokenExpired = error.response?.status === 401 && code === "invalid_token"

    if (!tokenExpired || !original || original._retried) {
      return Promise.reject(error)
    }

    original._retried = true

    refreshing ??= refreshAccessToken().finally(() => {
      refreshing = null
    })

    const token = await refreshing

    if (!token) {
      clearSession()
      return Promise.reject(error)
    }

    original.headers = original.headers ?? {}
    original.headers.Authorization = `Bearer ${token}`

    return api.request(original)
  }
)
