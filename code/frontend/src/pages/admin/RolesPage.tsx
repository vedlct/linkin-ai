import {
  ChevronDown,
  ChevronRight,
  Eye,
  Minus,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  useCreateRoleMutation,
  useDeleteRoleMutation,
  useGetRolesQuery,
  useUpdateRoleMutation,
  type AdminModule,
  type AdminRole,
  type AdminScreen,
} from "@/services/linkin-api"

/**
 * Roles, and what each one opens.
 *
 * Two questions, one screen, in the order they are asked. The grid answers the
 * coarse one — which modules does this role get — and is comparative on purpose:
 * "what does a merchandiser see that a designer does not?" is answered by
 * looking across a row, not by remembering the last page.
 *
 * Opening a role answers the fine one. Merchandise is thirteen menu items, and
 * the client's real question was never "who gets merchandising?" but "who gets
 * the PO list and not Settings?".
 *
 * Module cells have three states rather than two checkboxes. Read-without-write
 * is a real and common answer — management sees every module and moves nothing —
 * and two checkboxes allow a fourth state, write-without-read, that no screen
 * can be in.
 */

type Level = "none" | "read" | "write"

function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

const LEVELS: Record<Level, { label: string; short: string; className: string }> = {
  none: {
    label: "Cannot open",
    short: "—",
    className: "text-muted-foreground/40 hover:bg-accent",
  },
  read: {
    label: "See only",
    short: "See",
    className: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 hover:brightness-95",
  },
  write: {
    label: "See and change",
    short: "Edit",
    className:
      "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 hover:brightness-95",
  },
}

/** none → read → write → none. One click, three states, no illegal fourth. */
const NEXT: Record<Level, Level> = { none: "read", read: "write", write: "none" }

export function RolesPage() {
  const { data, isLoading, error } = useGetRolesQuery(undefined)

  const [updateRole, { isLoading: isSaving }] = useUpdateRoleMutation()
  const [createRole] = useCreateRoleMutation()
  const [deleteRole] = useDeleteRoleMutation()

  /** `roleId:moduleId` → the level being set. */
  const [draft, setDraft] = useState<Record<string, Level>>({})
  /** `roleId:screenId` → whether this menu item is allowed. */
  const [screenDraft, setScreenDraft] = useState<Record<string, boolean>>({})

  const [openRole, setOpenRole] = useState<number | null>(null)
  const [isAdding, setAdding] = useState(false)
  const [newRole, setNewRole] = useState({ role_name: "", description: "" })

  const roles = useMemo(() => data?.roles ?? [], [data?.roles])
  const modules = useMemo(() => data?.modules ?? [], [data?.modules])
  const screens = useMemo(() => data?.screens ?? [], [data?.screens])

  const cell = (roleId: number, moduleId: number) => `${roleId}:${moduleId}`
  const tick = (roleId: number, screenId: number) => `${roleId}:${screenId}`

  const storedLevel = (role: AdminRole, moduleId: number): Level => {
    const grant = role.modules.find((m) => m.module_id === moduleId)

    return !grant ? "none" : grant.can_write ? "write" : "read"
  }

  const level = (role: AdminRole, module: AdminModule): Level =>
    draft[cell(role.role_id, module.module_id)] ?? storedLevel(role, module.module_id)

  /** A menu item is open unless the role has been kept off it. */
  const storedAllowed = (role: AdminRole, screenId: number) =>
    !role.blocked_screens.includes(screenId)

  const allowed = (role: AdminRole, screenId: number) =>
    screenDraft[tick(role.role_id, screenId)] ?? storedAllowed(role, screenId)

  /**
   * The roles whose settings no longer match what is stored.
   *
   * Clicking a cell four times returns it to where it started, so a role is
   * dirty only when something actually differs — not merely because it was
   * touched.
   */
  const dirtyRoles = useMemo(() => {
    const touched = new Set<number>()

    for (const key of Object.keys(draft)) touched.add(Number(key.split(":")[0]))
    for (const key of Object.keys(screenDraft)) touched.add(Number(key.split(":")[0]))

    return [...touched].filter((roleId) => {
      const role = roles.find((r) => r.role_id === roleId)

      if (!role) return false

      const moduleChanged = modules.some((module) => {
        const before = storedLevel(role, module.module_id)

        return (draft[`${roleId}:${module.module_id}`] ?? before) !== before
      })

      const screenChanged = screens.some((screen) => {
        const before = !role.blocked_screens.includes(screen.screen_id)

        return (screenDraft[`${roleId}:${screen.screen_id}`] ?? before) !== before
      })

      return moduleChanged || screenChanged
    })
  }, [draft, screenDraft, roles, modules, screens])

  async function save() {
    for (const roleId of dirtyRoles) {
      const role = roles.find((r) => r.role_id === roleId)

      if (!role) continue

      const permissions = modules
        .map((module) => ({ module, value: level(role, module) }))
        .filter(({ value }) => value !== "none")
        .map(({ module, value }) => ({
          module_id: module.module_id,
          can_read: true,
          can_write: value === "write",
        }))

      const result = await updateRole({
        id: roleId,
        permissions,
        screens: screens.map((screen) => ({
          screen_id: screen.screen_id,
          is_allowed: allowed(role, screen.screen_id),
        })),
      })

      if ("error" in result) {
        toast.error(messageOf(result.error, `${role.role_name} was not saved.`))

        return
      }
    }

    toast.success(dirtyRoles.length === 1 ? "Saved." : `Saved ${dirtyRoles.length} roles.`)
    setDraft({})
    setScreenDraft({})
  }

  async function add() {
    if (!newRole.role_name.trim()) return

    const result = await createRole({
      role_name: newRole.role_name.trim(),
      description: newRole.description.trim() || undefined,
    })

    if ("error" in result) {
      toast.error(messageOf(result.error, "The role was not created."))

      return
    }

    toast.success(`${newRole.role_name} added. Now say what it opens.`)
    setNewRole({ role_name: "", description: "" })
    setAdding(false)
  }

  if (isLoading) return <LoadingState />

  if (error) {
    return (
      <EmptyState
        title="Could not load the roles"
        description={messageOf(error, "The server did not answer.")}
      />
    )
  }

  /** The menu items of one module, in menu order. */
  const screensOf = (moduleId: number) =>
    screens.filter((screen) => screen.module_id === moduleId)

  const renderMenuItems = (role: AdminRole) => {
    const held = modules.filter((module) => level(role, module) !== "none")

    if (held.length === 0) {
      return (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          {role.role_name} opens no modules yet. Set some on the grid above, and their menu
          items will appear here.
        </p>
      )
    }

    return (
      <div className="grid gap-5 px-4 py-4 md:grid-cols-2 xl:grid-cols-3">
        {held.map((module) => {
          const items = screensOf(module.module_id)

          if (items.length === 0) return null

          const off = items.filter((s) => !allowed(role, s.screen_id)).length

          return (
            <div key={module.module_id} className="rounded-2xl border border-border/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold tracking-wide uppercase">
                  {module.module_name}
                </p>
                <div className="flex items-center gap-2">
                  {off > 0 ? (
                    <span className="rounded-full bg-amber-100 px-2 py-px text-[10px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                      {off} off
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      setScreenDraft((current) => {
                        const next = { ...current }
                        const turningOn = off > 0

                        for (const item of items) {
                          next[tick(role.role_id, item.screen_id)] = turningOn
                        }

                        return next
                      })
                    }
                    className="text-[10px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    {off > 0 ? "all on" : "all off"}
                  </button>
                </div>
              </div>

              <ul className="mt-2 space-y-1">
                {items.map((screen: AdminScreen) => {
                  const on = allowed(role, screen.screen_id)
                  const changed = on !== storedAllowed(role, screen.screen_id)

                  return (
                    <li key={screen.screen_id}>
                      <label
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm transition hover:bg-accent",
                          screen.parent_route && "ml-4",
                          changed && "ring-1 ring-primary/50"
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={(e) =>
                            setScreenDraft({
                              ...screenDraft,
                              [tick(role.role_id, screen.screen_id)]: e.target.checked,
                            })
                          }
                          className="size-4 rounded border-input"
                        />
                        <span className={cn(!on && "text-muted-foreground line-through")}>
                          {screen.screen_name}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles and Permissions"
        actions={
          <div className="flex flex-wrap gap-2">
            {dirtyRoles.length > 0 ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setDraft({})
                    setScreenDraft({})
                  }}
                >
                  Discard
                </Button>
                <Button onClick={() => void save()} disabled={isSaving}>
                  {isSaving
                    ? "Saving…"
                    : `Save ${dirtyRoles.length} role${dirtyRoles.length === 1 ? "" : "s"}`}
                </Button>
              </>
            ) : (
              <Button onClick={() => setAdding(true)}>
                <Plus data-icon="inline-start" />
                Add a role
              </Button>
            )}
          </div>
        }
      />

      <p className="text-sm text-muted-foreground">
        Click a cell to move it between <span className="font-medium">cannot open</span>,{" "}
        <span className="font-medium">see only</span> and{" "}
        <span className="font-medium">see and change</span>. Click a role&apos;s name to choose
        which of its menu items it gets. A role is what everybody on it gets; the exceptions for
        one person live on that person.
      </p>

      <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-sm">
        <table className="min-w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="bg-muted/40">
              <th className="sticky left-0 z-10 bg-muted/40 px-4 py-3 text-left text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Role
              </th>
              {modules.map((module) => (
                <th
                  key={module.module_id}
                  className="border-b border-border/70 px-2 py-3 text-center text-[11px] font-semibold text-muted-foreground"
                >
                  {module.module_name}
                </th>
              ))}
              <th className="border-b border-border/70 px-3 py-3" />
            </tr>
          </thead>
          <tbody>
            {roles.map((role, index) => {
              const isOpen = openRole === role.role_id
              const off = screens.filter(
                (s) =>
                  !allowed(role, s.screen_id) &&
                  modules.some(
                    (m) => m.module_id === s.module_id && level(role, m) !== "none"
                  )
              ).length

              return [
                <tr key={role.role_id} className={index % 2 === 0 ? "bg-background/60" : ""}>
                  <th
                    scope="row"
                    className={cn(
                      "sticky left-0 z-10 border-b border-border/60 px-4 py-2.5 text-left font-normal",
                      index % 2 === 0 ? "bg-background/95" : "bg-card"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenRole(isOpen ? null : role.role_id)}
                      className="flex w-full items-start gap-1.5 text-left"
                      aria-expanded={isOpen}
                    >
                      {isOpen ? (
                        <ChevronDown className="mt-0.5 size-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span>
                        <span className="font-medium">{role.role_name}</span>
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Users className="size-3" />
                          {role.user_count}
                          {role.is_system_role ? (
                            <span className="ml-1 inline-flex items-center gap-0.5">
                              <ShieldCheck className="size-3" />
                              built in
                            </span>
                          ) : null}
                          {off > 0 ? (
                            <span className="ml-1 text-amber-700 dark:text-amber-400">
                              · {off} menu item{off === 1 ? "" : "s"} off
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  </th>

                  {modules.map((module) => {
                    const value = level(role, module)
                    const changed = value !== storedLevel(role, module.module_id)

                    return (
                      <td
                        key={module.module_id}
                        className="border-b border-border/60 px-1 py-1 text-center"
                      >
                        <button
                          type="button"
                          title={`${role.role_name} · ${module.module_name}: ${LEVELS[value].label}`}
                          aria-label={`${role.role_name}, ${module.module_name}: ${LEVELS[value].label}`}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              [cell(role.role_id, module.module_id)]: NEXT[value],
                            })
                          }
                          className={cn(
                            "w-full rounded-lg px-2 py-1.5 text-[11px] font-medium transition",
                            LEVELS[value].className,
                            changed && "ring-2 ring-primary/60"
                          )}
                        >
                          {LEVELS[value].short}
                        </button>
                      </td>
                    )
                  })}

                  <td className="border-b border-border/60 px-3 py-2 text-right">
                    {!role.is_system_role && role.user_count === 0 ? (
                      <button
                        type="button"
                        aria-label={`Delete ${role.role_name}`}
                        onClick={async () => {
                          const result = await deleteRole(role.role_id)

                          if ("error" in result) {
                            toast.error(messageOf(result.error, "The role was not deleted."))

                            return
                          }

                          toast.success(`${role.role_name} deleted.`)
                        }}
                        className="rounded p-1.5 text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : (
                      <Minus className="ml-auto size-3 text-muted-foreground/30" />
                    )}
                  </td>
                </tr>,

                isOpen ? (
                  <tr key={`${role.role_id}-menu`}>
                    <td
                      colSpan={modules.length + 2}
                      className="border-b border-border/60 bg-muted/20 p-0"
                    >
                      <p className="px-4 pt-4 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                        Menu items {role.role_name} gets
                      </p>
                      {renderMenuItems(role)}
                    </td>
                  </tr>
                ) : null,
              ]
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className={cn("rounded px-2 py-0.5", LEVELS.write.className)}>Edit</span>
          can see and change
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn("rounded px-2 py-0.5", LEVELS.read.className)}>See</span>
          can see, cannot change
        </span>
        <span className="flex items-center gap-1.5">
          <Eye className="size-3.5" />
          the administrator role cannot give up Administration, or its menu items
        </span>
      </div>

      {isAdding ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 px-4">
          <div className="w-full max-w-md rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <h3 className="text-lg font-semibold">Add a role</h3>
              <button
                type="button"
                onClick={() => setAdding(false)}
                aria-label="Close"
                className="rounded p-1.5 text-muted-foreground hover:bg-accent"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              It starts with nothing open. Set what it sees on the grid afterwards.
            </p>

            <div className="mt-4 space-y-3">
              <label className="space-y-1">
                <span className="text-xs font-medium">Name</span>
                <input
                  autoFocus
                  value={newRole.role_name}
                  onChange={(e) => setNewRole({ ...newRole, role_name: e.target.value })}
                  placeholder="Sample Room Supervisor"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none focus:border-ring"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium">What they do</span>
                <input
                  value={newRole.description}
                  onChange={(e) => setNewRole({ ...newRole, description: e.target.value })}
                  placeholder="Makes the samples, sees nothing else"
                  className="w-full rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none focus:border-ring"
                />
              </label>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <Button variant="outline" className="rounded-2xl" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button className="rounded-2xl" onClick={() => void add()}>
                Add
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
