import type { User } from "@/types/auth"

/**
 * The demonstration accounts that exist in the database.
 *
 * These are no longer mock credentials checked in the browser — sign-in goes to
 * the API now. What this list is for is the row of buttons on the login screen
 * that fills the form in, so a demonstration does not depend on anyone
 * remembering ten addresses.
 *
 * The password is whatever `php artisan erp:set-password --all-demo` was run
 * with. It exists only on demonstration data: the schema ships a deliberately
 * unusable placeholder hash, so a fresh install has no way in until someone
 * chooses one.
 */
export const DEMO_PASSWORD = "Passw0rd!"

/**
 * Which modules each role opens.
 *
 * A copy of what `role_modules` holds, kept here only so the login screen can
 * show what a role will see before signing in. The server decides for real —
 * this list being out of step would mislead a viewer, not grant them anything.
 */
const rolePermissions: Record<User["role"], User["permissions"]> = {
  super_admin: [
    "dashboard",
    "merchandise",
    "design",
    "yarn",
    "store",
    "reports",
    "sample",
    "sourcing",
    "budget",
    "commercial",
    "quality",
    "capacity",
  ],
  merchandising_user: ["dashboard", "merchandise", "sample", "sourcing", "capacity"],
  design_user: ["dashboard", "design"],
  yarn_user: ["dashboard", "yarn"],
  store_user: ["dashboard", "store"],
  management_user: ["dashboard", "reports"],
  gm_boss: ["dashboard", "budget", "reports"],
  commercial_user: ["dashboard", "commercial"],
  qc_user: ["dashboard", "quality"],
  sourcing_user: ["dashboard", "sourcing"],
}

type DemoAccount = {
  employeeCode: string
  name: string
  email: string
  role: User["role"]
  department: string
}

const accounts: DemoAccount[] = [
  { employeeCode: "EMP-001", name: "System Admin", email: "admin@linkin.ai", role: "super_admin", department: "Administration" },
  { employeeCode: "EMP-002", name: "Merchandising User", email: "merch@linkin.ai", role: "merchandising_user", department: "Merchandising" },
  { employeeCode: "EMP-003", name: "Design User", email: "design@linkin.ai", role: "design_user", department: "Design" },
  { employeeCode: "EMP-004", name: "Yarn User", email: "yarn@linkin.ai", role: "yarn_user", department: "Yarn" },
  { employeeCode: "EMP-005", name: "Store User", email: "store@linkin.ai", role: "store_user", department: "Store" },
  { employeeCode: "EMP-006", name: "Management User", email: "management@linkin.ai", role: "management_user", department: "Management" },
  { employeeCode: "EMP-008", name: "GM Boss", email: "gm@linkin.ai", role: "gm_boss", department: "Management" },
  { employeeCode: "EMP-009", name: "Commercial User", email: "commercial@linkin.ai", role: "commercial_user", department: "Commercial" },
  { employeeCode: "EMP-010", name: "QC User", email: "qc@linkin.ai", role: "qc_user", department: "Quality" },
  { employeeCode: "EMP-011", name: "Sourcing User", email: "sourcing@linkin.ai", role: "sourcing_user", department: "Sourcing" },
]

export const mockUsers: Array<User & { password: string }> = accounts.map(
  (account, index) => ({
    id: `usr-${String(index + 1).padStart(3, "0")}`,
    name: account.name,
    email: account.email,
    password: DEMO_PASSWORD,
    role: account.role,
    department: account.department,
    avatar: "",
    permissions: rolePermissions[account.role],
    // Filled in by the server on sign-in; unknown until then.
    companies: [],
    actingCompanyId: null,
    mustChangePassword: false,
  })
)
