import { Factory, Layers, Link2, Package, Palette, Ship, Sparkles, type LucideIcon } from "lucide-react"

/**
 * The departments an order is sent between, in the floor's order, with the
 * status code the server moves it to and the colour each is drawn in.
 */
export type Department = {
  code: string
  label: string
  icon: LucideIcon
  /** A word in the order's status that says it is with this department. */
  match: RegExp
  tone: string
  here: string
}

export const DEPARTMENTS: Department[] = [
  {
    code: "SENT_TO_DESIGN",
    label: "Design",
    icon: Palette,
    match: /sent to design/i,
    tone: "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200",
    here: "bg-sky-600 text-white",
  },
  {
    code: "SENT_TO_YARN",
    label: "Yarn",
    icon: Layers,
    match: /yarn/i,
    tone: "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-200",
    here: "bg-emerald-600 text-white",
  },
  {
    code: "SENT_TO_STORE",
    label: "Store",
    icon: Package,
    match: /store/i,
    tone: "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200",
    here: "bg-amber-500 text-white",
  },
  {
    code: "SENT_TO_KNITTING",
    label: "Knitting",
    icon: Factory,
    match: /knitting/i,
    tone: "border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100 dark:border-violet-400/30 dark:bg-violet-400/10 dark:text-violet-200",
    here: "bg-violet-600 text-white",
  },
  {
    code: "SENT_TO_LINKING",
    label: "Linking",
    icon: Link2,
    match: /linking/i,
    tone: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800 hover:bg-fuchsia-100 dark:border-fuchsia-400/30 dark:bg-fuchsia-400/10 dark:text-fuchsia-200",
    here: "bg-fuchsia-600 text-white",
  },
  {
    code: "SENT_TO_FINISHING",
    label: "Finishing",
    icon: Sparkles,
    match: /finishing/i,
    tone: "border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-200",
    here: "bg-rose-600 text-white",
  },
  {
    code: "READY_TO_SHIP",
    label: "Shipment",
    icon: Ship,
    match: /ship/i,
    tone: "border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 dark:border-teal-400/30 dark:bg-teal-400/10 dark:text-teal-200",
    here: "bg-teal-600 text-white",
  },
]

/** Which department an order's status says it is with, if any. */
export function departmentOf(status: string | undefined): Department | undefined {
  return DEPARTMENTS.find((department) => department.match.test(status ?? ""))
}

