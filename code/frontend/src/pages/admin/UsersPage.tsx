import {
  KeyRound,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  UserMinus,
  Users,
} from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  useDeactivateUserMutation,
  useGetRolesQuery,
  useGetUsersQuery,
  useResetUserPasswordMutation,
  useRestoreUserMutation,
  useRevokeUserSessionsMutation,
  useUnlockUserMutation,
  type AdminUser,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { UserFormModal } from "./UserFormModal"

/**
 * The people who use the system.
 *
 * The screen is built around the three things an administrator actually comes
 * here to do, in the order they come up: let somebody back in who locked
 * themselves out, give a starter an account, and take a leaver off. Everything
 * else is editing.
 *
 * Nothing here can lock the last administrator out. The database refuses that
 * outright; this screen simply does not offer the buttons that would try.
 */

const dash = "—"

function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

function shortDate(value: string | null) {
  if (!value) return dash

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) return value

  return parsed
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
    .replace(/ /g, "-")
}

const STATUS_STYLES: Record<string, string> = {
  active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  locked: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  inactive: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  suspended: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
}

export function UsersPage() {
  const [showRemoved, setShowRemoved] = useState(false)

  const { data, isLoading, error } = useGetUsersQuery({ includeRemoved: showRemoved })
  const { data: roleData } = useGetRolesQuery(undefined)

  const [unlock] = useUnlockUserMutation()
  const [resetPassword] = useResetUserPasswordMutation()
  const [deactivate] = useDeactivateUserMutation()
  const [restore] = useRestoreUserMutation()
  const [revokeSessions] = useRevokeUserSessionsMutation()

  const [editing, setEditing] = useState<AdminUser | null>(null)
  const [isCreating, setCreating] = useState(false)

  /**
   * A password nobody can ask for twice.
   *
   * Held on the screen until the administrator dismisses it, because it exists
   * nowhere else the moment this component unmounts.
   */
  const [issued, setIssued] = useState<{ name: string; password: string } | null>(null)

  const users = useMemo(() => data?.users ?? [], [data?.users])
  const roles = roleData?.roles ?? []

  async function run(
    action: () => Promise<{ error?: unknown } | { data?: unknown }>,
    ok: string,
    fallback: string
  ) {
    const result = await action()

    if ("error" in result && result.error) {
      toast.error(messageOf(result.error, fallback))

      return false
    }

    toast.success(ok)

    return true
  }

  async function handleResetPassword(user: AdminUser) {
    const result = await resetPassword({ id: user.user_id })

    if ("error" in result || !result.data) {
      toast.error(
        messageOf("error" in result ? result.error : null, "The password could not be reset.")
      )

      return
    }

    setIssued({ name: user.full_name, password: result.data.temporaryPassword })
  }

  const columns: DataTableColumn<AdminUser>[] = [
    {
      key: "full_name",
      header: "Name",
      // Searched by any of the three, because "who is EMP-014?" and "who has
      // that address?" are both questions asked of this screen.
      value: (user) =>
        [user.full_name, user.email, user.employee_code].filter(Boolean).join(" "),
      filterable: false,
      render: (user) => (
        <div className="min-w-0">
          <p className="truncate font-medium">
            {user.full_name}
            {user.is_you ? (
              <span className="ml-1.5 rounded bg-secondary px-1.5 py-px text-[10px] text-muted-foreground">
                you
              </span>
            ) : null}
          </p>
          <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
        </div>
      ),
    },
    {
      key: "role",
      header: "Role",
      render: (user) => (
        <div>
          <p>{user.role ?? dash}</p>
          {user.designation ? (
            <p className="text-[11px] text-muted-foreground">{user.designation}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "companies",
      header: "Companies",
      value: (user) => user.companies.map((c) => c.code).join(" "),
      render: (user) =>
        user.companies.length === 0 ? (
          <span className="text-amber-700 dark:text-amber-400">none</span>
        ) : (
          <span className="text-xs">
            {user.companies.map((c) => c.code).join(" · ")}
          </span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (user) => (
        <div className="space-y-1">
          <span
            className={cn(
              "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
              STATUS_STYLES[user.status] ?? STATUS_STYLES.inactive
            )}
          >
            {user.status}
          </span>
          {/* The two things that explain a "they cannot get in" call. */}
          {user.failed_login_count > 0 ? (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              {user.failed_login_count} failed sign-in
              {user.failed_login_count === 1 ? "" : "s"}
            </p>
          ) : null}
          {user.must_change_password ? (
            <p className="text-[11px] text-muted-foreground">temporary password</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "last_login_at",
      header: "Last In",
      // Sorted as a date, not as the "03-Jul-26" the cell shows.
      value: (user) => user.last_login_at ?? "",
      filterable: false,
      render: (user) => (
        <span className="text-xs tabular-nums">{shortDate(user.last_login_at)}</span>
      ),
    },
    {
      key: "actions",
      header: "",
      filterable: false,
      sortable: false,
      render: (user) => (
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {user.status === "locked" ? (
            <Button
              size="sm"
              onClick={() =>
                void run(
                  () => unlock(user.user_id),
                  `${user.full_name} can sign in again.`,
                  "The account could not be unlocked."
                )
              }
            >
              <LockOpen className="mr-1 size-3.5" />
              Unlock
            </Button>
          ) : null}

          {user.is_removed ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void run(
                  () => restore(user.user_id),
                  `${user.full_name} is back on the system.`,
                  "The account could not be restored."
                )
              }
            >
              <RotateCcw className="mr-1 size-3.5" />
              Restore
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" onClick={() => setEditing(user)}>
                <Pencil className="mr-1 size-3.5" />
                Edit
              </Button>

              <button
                type="button"
                title="Set a temporary password"
                aria-label={`Set a temporary password for ${user.full_name}`}
                onClick={() => void handleResetPassword(user)}
                className="rounded p-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground"
              >
                <KeyRound className="size-3.5" />
              </button>

              <button
                type="button"
                title="Sign them out everywhere"
                aria-label={`Sign ${user.full_name} out everywhere`}
                onClick={() =>
                  void run(
                    () => revokeSessions(user.user_id),
                    `${user.full_name} has been signed out everywhere.`,
                    "The sessions could not be ended."
                  )
                }
                className="rounded p-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground"
              >
                <Lock className="size-3.5" />
              </button>

              {/* Not offered on your own row: the database refuses it and the
                  button would only be there to be refused. */}
              {!user.is_you ? (
                <button
                  type="button"
                  title="Take off the system"
                  aria-label={`Take ${user.full_name} off the system`}
                  onClick={() =>
                    void run(
                      () => deactivate(user.user_id),
                      `${user.full_name} has been taken off the system.`,
                      "The account could not be removed."
                    )
                  }
                  className="rounded p-1.5 text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                >
                  <UserMinus className="size-3.5" />
                </button>
              ) : null}
            </>
          )}
        </div>
      ),
    },
  ]

  if (isLoading) return <LoadingState />

  return (
    <div className="space-y-6">
      <PageHeader
        title="People"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 rounded-2xl border border-input px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={showRemoved}
                onChange={(event) => setShowRemoved(event.target.checked)}
                className="size-4 rounded border-input"
              />
              Show people who have left
            </label>
            <Button onClick={() => setCreating(true)}>
              <Plus data-icon="inline-start" />
              Add someone
            </Button>
          </div>
        }
      />

      {/* A password exists in one place until this is dismissed. */}
      {issued ? (
        <div className="rounded-[1.75rem] border-2 border-primary/40 bg-primary/5 p-5">
          <p className="font-medium">Temporary password for {issued.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Pass this on. It is not stored anywhere and cannot be shown again — if it is lost,
            set another one. {issued.name.split(" ")[0]} is asked to choose their own at the next
            sign-in.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <code className="rounded-xl border border-border bg-background px-4 py-2 font-mono text-lg tracking-wider">
              {issued.password}
            </code>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(issued.password)
                toast.success("Copied.")
              }}
            >
              Copy
            </Button>
            <Button variant="outline" size="sm" onClick={() => setIssued(null)}>
              Done
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <EmptyState
          title="Could not load the people"
          description={messageOf(error, "The server did not answer.")}
        />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <MetricCard label="People" value={String(data?.totals.total ?? 0)} icon={Users} />
            <MetricCard
              label="Locked Out"
              value={String(data?.totals.locked ?? 0)}
              tone={(data?.totals.locked ?? 0) > 0 ? "danger" : "default"}
              icon={Lock}
            />
            <MetricCard label="Left" value={String(data?.totals.inactive ?? 0)} />
            <MetricCard label="Roles" value={String(roles.length)} icon={ShieldCheck} />
          </section>

          {users.length > 0 ? (
            <DataTable
              columns={columns}
              data={users}
              searchPlaceholder="Search by name, e-mail or code…"
              compact
            />
          ) : (
            <EmptyState
              title="Nobody yet"
              description="Add the people who will use the system, and give each of them a role."
            />
          )}
        </>
      )}

      {isCreating || editing ? (
        <UserFormModal
          user={editing}
          roles={roles}
          onClose={() => {
            setCreating(false)
            setEditing(null)
          }}
          onCreated={(name, password) => setIssued({ name, password })}
        />
      ) : null}
    </div>
  )
}
