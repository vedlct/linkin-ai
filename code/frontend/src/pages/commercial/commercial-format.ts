import type { LcExpiryFlag, PaymentStatus } from "@/services/linkin-api"

/**
 * How a credit's remaining life and a payment's state are coloured.
 *
 * The bands themselves are the server's. A credit that expires before the goods
 * ship is a discrepancy the bank can refuse to pay on, and nobody notices a date
 * passing — so "expiring soon" is worth a colour of its own rather than a date
 * somebody has to read and compare.
 */

export const expiryTone: Record<LcExpiryFlag, string> = {
  Open: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Expiring Soon": "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  Expired: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Closed: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  "No Date": "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
}

export const paymentTone: Record<PaymentStatus, string> = {
  Planned: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  Initiated: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  Paid: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Failed: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  Cancelled: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

/**
 * How a supplier is paid, in one word.
 *
 * Foreign suppliers under a letter of credit, local ones by transfer — the
 * client's Q23. The server decides it from the supplier's country; this only
 * says how it reads.
 */
export const methodLabel: Record<string, string> = {
  LC: "Letter of credit",
  RTGS: "Bank transfer",
  TT: "Telegraphic transfer",
  Cash: "Cash",
}
