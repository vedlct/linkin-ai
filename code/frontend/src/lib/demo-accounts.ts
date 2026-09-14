/**
 * The demonstration accounts, for the row of buttons on the sign-in screen.
 *
 * These are real accounts in the database; sign-in goes to the API like anybody
 * else's. What this list is for is filling the form in, so a demonstration does
 * not depend on somebody remembering ten addresses.
 *
 * Nothing here decides anything. It used to also carry a hand-written copy of
 * which modules each role opens — and that copy had drifted: it had a
 * merchandiser without the production module and management without budget or
 * capacity, none of which was true. A second copy of a permission table is a
 * copy that will be wrong, so this one is gone and the sign-in screen shows
 * what the server sends back.
 */

/**
 * Whatever `php artisan erp:set-password --all-demo` was last run with.
 *
 * Demonstration data only: the schema ships a deliberately unusable placeholder
 * hash, so a fresh install has no way in until somebody chooses a password.
 */
export const DEMO_PASSWORD = "Passw0rd!"

export type DemoAccount = {
  email: string
  /** What this account is for, shown under the address. */
  role: string
}

export const demoAccounts: DemoAccount[] = [
  { email: "admin@linkin.ai", role: "Administrator" },
  { email: "merch@linkin.ai", role: "Merchandising" },
  { email: "design@linkin.ai", role: "Design" },
  { email: "yarn@linkin.ai", role: "Yarn" },
  { email: "store@linkin.ai", role: "Store" },
  { email: "management@linkin.ai", role: "Management" },
  { email: "gm@linkin.ai", role: "GM Boss" },
  { email: "commercial@linkin.ai", role: "Commercial" },
  { email: "qc@linkin.ai", role: "Quality" },
  { email: "sourcing@linkin.ai", role: "Sourcing" },
]
