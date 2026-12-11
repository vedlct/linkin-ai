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

const localDemoPassword = import.meta.env.DEV
  ? import.meta.env.VITE_LOCAL_DEMO_PASSWORD
  : undefined

export const DEMO_PASSWORD = localDemoPassword || "12345678"

export type DemoAccount = {
  email: string
  /** What this account is for, shown under the address. */
  role: string
}

function withLocalDemoEmail(account: DemoAccount): DemoAccount {
  if (!localDemoPassword) return account

  const name = account.role.toLowerCase().replace(/[^a-z0-9]/g, "")
  return { ...account, email: `${name}@gmail.com` }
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
].map(withLocalDemoEmail)

/**
 * One account for each merchandiser the master schedule names after the dash
 * in BYR NAME — ONLY- UZZAL is Uzzal's. Signed in, My PO shows each of them
 * their own orders and nobody else's.
 */
export const merchandiserAccounts: DemoAccount[] = [
  { email: "uzzal@linkin.ai", role: "Uzzal" },
  { email: "nagliton@linkin.ai", role: "Nag Liton" },
  { email: "fakrul@linkin.ai", role: "Fakrul" },
  { email: "mahbub@linkin.ai", role: "Mahbub" },
  { email: "shupnil@linkin.ai", role: "Shupnil" },
  { email: "shazal@linkin.ai", role: "Shazal" },
  { email: "mushfiq@linkin.ai", role: "Mushfiq" },
  { email: "mahmud@linkin.ai", role: "Mahmud" },
  { email: "farouk@linkin.ai", role: "Farouk" },
  { email: "faisal@linkin.ai", role: "Faisal" },
  { email: "atiq@linkin.ai", role: "Atiq" },
  { email: "arnob@linkin.ai", role: "Arnob" },
  { email: "zia@linkin.ai", role: "Zia" },
  { email: "shafiq@linkin.ai", role: "Shafiq" },
  { email: "rumon@linkin.ai", role: "Rumon" },
  { email: "imtiaj@linkin.ai", role: "Imtiaj" },
  { email: "mizan@linkin.ai", role: "Mizan" },
].map(withLocalDemoEmail)
