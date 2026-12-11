// The sixteen roles the database defines. Adding one here without adding it in
// `roles` would let a user sign in and then be refused by every endpoint.
export const userRoles = [
  "super_admin",
  "merchandising_user",
  "design_user",
  "yarn_user",
  "store_user",
  "management_user",
  "gm_boss",
  "commercial_user",
  "qc_user",
  "sourcing_user",
  // The floors, the sample room and the planners — 059.
  "production_user",
  "knitting_user",
  "linking_user",
  "finishing_user",
  "sample_user",
  "planning_user",
] as const

export type UserRole = (typeof userRoles)[number]

// The modules the database defines, keyed exactly as `modules.module_key` so a
// permission from the API always matches one of these.
export const appModuleKeys = [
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
  "production",
  "schedule",
  "admin",
] as const

export type AppModuleKey = (typeof appModuleKeys)[number]

export type Company = {
  id: number
  code: string
  name: string
  isDefault: boolean
  isActing: boolean
}

export type User = {
  id: string
  name: string
  email: string
  role: UserRole
  department: string
  avatar: string
  permissions: AppModuleKey[]
  /**
   * The modules this person may change, not merely open.
   *
   * A subset of permissions. Read-without-write is a real grant the client
   * uses — management sees the floors' figures and does not move stock, and a
   * merchandiser sees production without recording a hand-over — so a screen
   * that offers the button anyway is offering something the server will refuse.
   */
  writable: AppModuleKey[]
  /** The companies this person may act in, and which one they are in now. */
  companies: Company[]
  actingCompanyId: number | null
  /** They are still on a password an administrator chose for them. */
  mustChangePassword: boolean
  /**
   * The menu items this person may open, as routes.
   *
   * Undefined on a session stored before screens existed — read through
   * `canOpenScreen`, which treats that as "the module decides", the way the
   * system behaved then.
   */
  screens?: string[]
}

export type Session = {
  accessToken: string
  refreshToken: string
  expiresAt: string
  user: User
}

export type LoginPayload = {
  email: string
  password: string
}

export type ForgotPasswordPayload = {
  email: string
}

export type ResetPasswordPayload = {
  token: string
  password: string
  confirmPassword: string
}
