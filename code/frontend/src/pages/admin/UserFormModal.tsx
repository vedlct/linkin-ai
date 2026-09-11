import { Check, Minus, X } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  useCreateUserMutation,
  useGetReferenceDataQuery,
  useGetRolesQuery,
  useGetUserQuery,
  useUpdateUserMutation,
  type AdminRole,
  type AdminUser,
} from "@/services/linkin-api"

/**
 * Adding somebody, or changing what they are.
 *
 * Three questions in the order they are asked: who they are, what they do, and
 * the exceptions. Most people have no exceptions, so that part stays folded
 * away — a form that opens with a twelve-row permission grid makes adding a
 * starter look like a configuration exercise.
 *
 * What the person will actually see is worked out and shown as it is edited,
 * because "merchandising role, minus quality, plus read-only budget" is not
 * something anybody should have to hold in their head.
 */

type Access = "inherit" | "read" | "write" | "none"

function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

export function UserFormModal({
  user,
  roles,
  onClose,
  onCreated,
}: {
  user: AdminUser | null
  roles: AdminRole[]
  onClose: () => void
  onCreated: (name: string, password: string) => void
}) {
  const isEditing = user !== null

  const { data: detail } = useGetUserQuery(user?.user_id ?? 0, { skip: !user })
  const { data: reference } = useGetReferenceDataQuery("companies")
  const { data: roleData } = useGetRolesQuery(undefined)

  const [createUser, { isLoading: isCreating }] = useCreateUserMutation()
  const [updateUser, { isLoading: isSaving }] = useUpdateUserMutation()

  const modules = useMemo(() => roleData?.modules ?? [], [roleData?.modules])
  const companies = reference?.companies ?? []

  const [form, setForm] = useState({
    full_name: user?.full_name ?? "",
    email: user?.email ?? "",
    employee_code: user?.employee_code ?? "",
    department: user?.department ?? "",
    designation: user?.designation ?? "",
    phone: user?.phone ?? "",
    role_id: String(user?.role_id ?? ""),
  })

  const [companyIds, setCompanyIds] = useState<number[]>(
    user?.companies.map((c) => c.company_id) ?? []
  )
  /** The one they land in when they sign in. */
  const [defaultCompanyId, setDefaultCompanyId] = useState<number | null>(
    user?.companies.find((c) => c.is_default)?.company_id ?? null
  )
  const [showExceptions, setShowExceptions] = useState(false)

  /** module_id → what this person gets, regardless of their role. */
  const [access, setAccess] = useState<Record<number, Access>>({})
  const [reasons, setReasons] = useState<Record<number, string>>({})

  // The person's saved companies and exceptions arrive after the form opens.
  const [loadedFor, setLoadedFor] = useState<number | null>(null)

  if (detail && loadedFor !== detail.user_id) {
    setLoadedFor(detail.user_id)
    setCompanyIds(detail.companies.map((c) => c.company_id))
    setDefaultCompanyId(detail.companies.find((c) => c.is_default)?.company_id ?? null)

    const next: Record<number, Access> = {}
    const why: Record<number, string> = {}

    for (const override of detail.overrides) {
      next[override.module_id] = !override.is_granted
        ? "none"
        : override.can_write
          ? "write"
          : "read"

      if (override.reason) why[override.module_id] = override.reason
    }

    setAccess(next)
    setReasons(why)
    setShowExceptions(detail.overrides.length > 0)
  }

  const role = roles.find((r) => String(r.role_id) === form.role_id)

  /**
   * What the role gives, before any exception.
   *
   * @returns module_id → "write" | "read" | "none"
   */
  const fromRole = useMemo(() => {
    const map: Record<number, "write" | "read" | "none"> = {}

    for (const module of modules) {
      const grant = role?.modules.find((m) => m.module_id === module.module_id)

      map[module.module_id] = !grant ? "none" : grant.can_write ? "write" : "read"
    }

    return map
  }, [modules, role])

  const effective = (moduleId: number) => {
    const own = access[moduleId] ?? "inherit"

    return own === "inherit" ? fromRole[moduleId] : own
  }

  async function save() {
    if (!form.full_name.trim() || !form.email.trim() || !form.role_id) {
      toast.error("A name, an e-mail address and a role are the least the system needs.")

      return
    }

    if (companyIds.length === 0) {
      toast.error("Choose at least one company. Somebody who belongs to neither sees nothing.")

      return
    }

    const overrides = Object.entries(access)
      .filter(([, value]) => value !== "inherit")
      .map(([moduleId, value]) => ({
        module_id: Number(moduleId),
        is_granted: value !== "none",
        can_write: value === "write",
        reason: reasons[Number(moduleId)]?.trim() || null,
      }))

    const payload = {
      full_name: form.full_name.trim(),
      email: form.email.trim(),
      role_id: Number(form.role_id),
      employee_code: form.employee_code.trim() || null,
      department: form.department.trim() || null,
      designation: form.designation.trim() || null,
      phone: form.phone.trim() || null,
      company_ids: companyIds,
      default_company_id: defaultCompanyId ?? companyIds[0],
      overrides,
    }

    if (isEditing && user) {
      const result = await updateUser({ id: user.user_id, ...payload })

      if ("error" in result || !result.data) {
        toast.error(messageOf("error" in result ? result.error : null, "The changes were not saved."))

        return
      }

      toast.success(`${result.data.full_name} updated.`)
      onClose()

      return
    }

    const result = await createUser(payload)

    if ("error" in result || !result.data) {
      toast.error(messageOf("error" in result ? result.error : null, "The account was not created."))

      return
    }

    toast.success(`${result.data.user.full_name} added.`)

    if (result.data.temporaryPassword) {
      onCreated(result.data.user.full_name, result.data.temporaryPassword)
    }

    onClose()
  }

  const field =
    "w-full rounded-2xl border border-input bg-background px-4 py-2.5 text-sm outline-none transition focus:border-ring"

  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/45 px-4 py-10">
      <div className="w-full max-w-3xl rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">
              {isEditing ? user?.full_name : "Add someone"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {isEditing
                ? "Their details, what they do, and anything that differs from their role."
                : "They are given a temporary password to sign in with once, and asked to choose their own."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1.5 text-muted-foreground transition hover:bg-accent"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-5 space-y-6">
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Who they are
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-medium">Full name *</span>
                <input
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  className={field}
                  placeholder="Md. Shazal Ahmed"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium">E-mail *</span>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className={field}
                  placeholder="shazal@bestwool.com"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium">Employee code</span>
                <input
                  value={form.employee_code}
                  onChange={(e) => setForm({ ...form, employee_code: e.target.value })}
                  className={field}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium">Phone</span>
                <input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className={field}
                />
              </label>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              What they do
            </h3>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="space-y-1">
                <span className="text-xs font-medium">Role *</span>
                <select
                  value={form.role_id}
                  onChange={(e) => setForm({ ...form, role_id: e.target.value })}
                  className={field}
                >
                  <option value="">Choose a role</option>
                  {roles.map((r) => (
                    <option key={r.role_id} value={r.role_id}>
                      {r.role_name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium">Department</span>
                <input
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  className={field}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium">Designation</span>
                <input
                  value={form.designation}
                  onChange={(e) => setForm({ ...form, designation: e.target.value })}
                  className={field}
                />
              </label>
            </div>

            <div className="space-y-1">
              <span className="text-xs font-medium">Companies *</span>
              <div className="flex flex-wrap gap-2">
                {companies.map((company) => {
                  const id = Number(company.id)
                  const chosen = companyIds.includes(id)
                  const isDefault = chosen && (defaultCompanyId ?? companyIds[0]) === id

                  return (
                    <div
                      key={company.id}
                      className={cn(
                        "flex items-center gap-2 rounded-2xl border px-3 py-2 text-sm transition",
                        chosen ? "border-primary bg-primary/10" : "border-input"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCompanyIds((current) =>
                            chosen ? current.filter((c) => c !== id) : [...current, id]
                          )

                          // Taking away the default leaves nobody holding it.
                          if (chosen && defaultCompanyId === id) setDefaultCompanyId(null)
                        }}
                        className={cn(chosen && "font-medium")}
                      >
                        {chosen ? <Check className="mr-1 inline size-3.5" /> : null}
                        {company.code ?? company.name}
                      </button>

                      {chosen ? (
                        isDefault ? (
                          <span className="rounded-full bg-primary/15 px-2 py-px text-[10px] font-semibold">
                            opens here
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDefaultCompanyId(id)}
                            className="text-[10px] text-muted-foreground underline-offset-2 hover:underline"
                          >
                            open here
                          </button>
                        )
                      ) : null}
                    </div>
                  )
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                The two companies are kept entirely apart. Somebody in both switches between them
                from the menu, and starts in the one marked <em>opens here</em>.
              </p>
            </div>
          </section>

          {/* Folded away, because most people are simply their role. */}
          <section className="space-y-3">
            <button
              type="button"
              onClick={() => setShowExceptions((v) => !v)}
              className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase underline-offset-2 hover:text-foreground hover:underline"
            >
              {showExceptions ? "Hide" : "Show"} exceptions to the role
              {Object.values(access).filter((v) => v !== "inherit").length > 0
                ? ` (${Object.values(access).filter((v) => v !== "inherit").length})`
                : ""}
            </button>

            {showExceptions ? (
              <div className="overflow-hidden rounded-2xl border border-border/70">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">
                        Module
                      </th>
                      <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">
                        From the role
                      </th>
                      <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">
                        This person
                      </th>
                      <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">
                        Why
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {modules.map((module) => {
                      const inherited = fromRole[module.module_id]
                      const own = access[module.module_id] ?? "inherit"
                      const result = effective(module.module_id)

                      return (
                        <tr
                          key={module.module_id}
                          className={cn(
                            "border-t border-border/60",
                            own !== "inherit" && "bg-amber-50/60 dark:bg-amber-500/5"
                          )}
                        >
                          <td className="px-3 py-2">
                            <p className="font-medium">{module.module_name}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {result === "none"
                                ? "cannot open"
                                : result === "read"
                                  ? "can see, cannot change"
                                  : "can see and change"}
                            </p>
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {inherited === "none"
                              ? "—"
                              : inherited === "read"
                                ? "read only"
                                : "read and write"}
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={own}
                              onChange={(e) =>
                                setAccess({
                                  ...access,
                                  [module.module_id]: e.target.value as Access,
                                })
                              }
                              className="rounded-xl border border-input bg-background px-2 py-1 text-xs outline-none focus:border-ring"
                            >
                              <option value="inherit">Same as the role</option>
                              <option value="read">See only</option>
                              <option value="write">See and change</option>
                              <option value="none">Cannot open</option>
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            {own !== "inherit" ? (
                              <input
                                value={reasons[module.module_id] ?? ""}
                                onChange={(e) =>
                                  setReasons({ ...reasons, [module.module_id]: e.target.value })
                                }
                                placeholder="Covers for the QC manager"
                                className="w-full rounded-xl border border-input bg-background px-2 py-1 text-xs outline-none focus:border-ring"
                              />
                            ) : (
                              <Minus className="size-3 text-muted-foreground/40" />
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" className="rounded-2xl" onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="rounded-2xl"
            disabled={isCreating || isSaving}
            onClick={() => void save()}
          >
            {isCreating || isSaving ? "Saving…" : isEditing ? "Save" : "Add and issue a password"}
          </Button>
        </div>
      </div>
    </div>
  )
}
