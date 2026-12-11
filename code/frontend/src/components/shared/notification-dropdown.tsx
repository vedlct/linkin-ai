import { BellRing, Users, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useClearAllNotificationsMutation,
  useClearNotificationMutation,
  useGetNotificationCountQuery,
  useGetNotificationsQuery,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  type AppNotification,
} from "@/services/linkin-api"

/**
 * The bell.
 *
 * Every alert behind it was written by a database trigger at the moment the
 * thing it reports actually happened, so the bell and the records cannot
 * disagree. Nothing here raises one.
 *
 * The count is fetched separately from the list and polled; the list is fetched
 * only when the dropdown is opened. A badge that costs fifty rows to draw gets
 * drawn less often than it should.
 *
 * An alert addressed to a role is marked as such, because somebody else may
 * answer it first and a reader deserves to know that before they drop what they
 * are doing.
 */

const toneDot: Record<AppNotification["type"], string> = {
  info: "bg-sky-500",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
}

/** How long ago, in the words somebody would actually use. */
function ago(value: string | null) {
  if (!value) return ""

  const then = new Date(value).getTime()

  if (Number.isNaN(then)) return ""

  const minutes = Math.floor((Date.now() - then) / 60000)

  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`

  const hours = Math.floor(minutes / 60)

  if (hours < 24) return `${hours}h ago`

  const days = Math.floor(hours / 24)

  return days < 7 ? `${days}d ago` : new Date(value).toLocaleDateString("en-GB")
}

export function NotificationDropdown() {
  const navigate = useNavigate()
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // Every minute is often enough for something a person reacts to in minutes,
  // and rare enough not to be a second application talking to the server.
  const count = useGetNotificationCountQuery(undefined, {
    pollingInterval: 60_000,
  })
  // Fetched afresh each time the bell is opened, so what it shows is now.
  const list = useGetNotificationsQuery(
    { limit: 50 },
    { skip: !isOpen, refetchOnMountOrArgChange: true }
  )

  const [markRead] = useMarkNotificationReadMutation()
  const [markAllRead, markingAll] = useMarkAllNotificationsReadMutation()
  const [clearOne] = useClearNotificationMutation()
  const [clearAll, clearingAll] = useClearAllNotificationsMutation()

  const unreadCount = count.data?.unread ?? 0
  const urgentCount = count.data?.urgent ?? 0
  const notifications = list.data ?? []

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false)
      }
    }

    document.addEventListener("mousedown", handlePointerDown)
    document.addEventListener("keydown", handleEscape)

    return () => {
      document.removeEventListener("mousedown", handlePointerDown)
      document.removeEventListener("keydown", handleEscape)
    }
  }, [])

  const open = async (notification: AppNotification) => {
    if (!notification.is_read) {
      await markRead(notification.id)
    }

    if (notification.link_url) {
      setIsOpen(false)
      navigate(notification.link_url)
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-expanded={isOpen}
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : "Notifications"
        }
        onClick={() => setIsOpen((current) => !current)}
      >
        <BellRing className="size-4" />
      </Button>
      {unreadCount > 0 ? (
        <span
          className={cn(
            "absolute -top-2 -right-2 inline-flex min-w-6 justify-center rounded-full px-2 py-1 text-[11px] font-semibold",
            // Red only for what is actually wrong. A badge that is always red
            // is a badge nobody reads twice.
            urgentCount > 0
              ? "bg-rose-600 text-white"
              : "bg-primary text-primary-foreground"
          )}
        >
          {unreadCount}
        </span>
      ) : null}
      {isOpen ? (
        <div className="fixed inset-x-4 top-[5.75rem] z-50 max-h-[calc(100vh-7rem)] overflow-hidden rounded-[1.5rem] border border-border/70 bg-card p-3 shadow-xl sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:max-h-none sm:w-[24rem]">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BellRing className="size-4 text-muted-foreground" />
              <p className="text-sm font-semibold">Notifications</p>
              {unreadCount > 0 ? (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-primary">
                  {unreadCount} unread
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={markingAll.isLoading}
                  onClick={() => markAllRead(undefined)}
                >
                  Mark all read
                </Button>
              ) : null}
              {notifications.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                  disabled={clearingAll.isLoading}
                  onClick={() => clearAll(undefined)}
                  title="Clear every notification from your bell. Nobody else's is touched."
                >
                  Clear all
                </Button>
              ) : null}
            </div>
          </div>

          <div className="max-h-[calc(100vh-11rem)] space-y-2 overflow-y-auto pr-1 sm:max-h-96">
            {list.isLoading ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                Reading…
              </p>
            ) : list.error ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                The notifications could not be read.
              </p>
            ) : notifications.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                Nothing needs you. Cleared notifications stay in the record, not
                on your bell.
              </p>
            ) : (
              notifications.map((notification) => (
                <div key={notification.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => open(notification)}
                    className={cn(
                      "w-full rounded-2xl border px-3 py-3 pr-9 text-left transition hover:border-border",
                      notification.is_read
                        ? "border-border/60 bg-muted/30"
                        : "border-primary/30 bg-background shadow-sm"
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p
                        className={cn(
                          "text-sm",
                          notification.is_read
                            ? "text-muted-foreground"
                            : "font-medium"
                        )}
                      >
                        {notification.title}
                      </p>
                      {notification.is_read ? null : (
                        <span
                          className={cn(
                            "mt-1.5 size-2 shrink-0 rounded-full",
                            toneDot[notification.type]
                          )}
                        />
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {notification.message}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="tracking-[0.18em] uppercase">
                        {notification.category ?? "system"}
                      </span>
                      <span>· {ago(notification.created_at)}</span>
                      {notification.to_role ? (
                        <span
                          className="inline-flex items-center gap-1"
                          title="Addressed to your role — somebody else may answer it first."
                        >
                          <Users className="size-3" />
                          your role
                        </span>
                      ) : null}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => clearOne(notification.id)}
                    className="absolute top-2 right-2 rounded-full p-1 text-muted-foreground opacity-60 transition group-hover:opacity-100 hover:bg-muted hover:text-foreground hover:opacity-100"
                    aria-label={`Clear "${notification.title}"`}
                    title="Clear from your bell"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
