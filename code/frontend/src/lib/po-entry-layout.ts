import {
  ClipboardList,
  Factory,
  FileSpreadsheet,
  Layers,
  Package,
  ScrollText,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react"

/**
 * The order page, laid out the way the GM's field sheet reads.
 *
 * Order_Tracking_Field_Definitions.xlsx — "Confirmed quantity monthly input
 * form" — lists the master schedule's 25 columns: the abbreviation as the sheet
 * heads it, what it stands for, how it is filled in, and whether it comes off
 * the buyer's PO. The page shows each field under both names, numbered as the
 * sheet numbers them, grouped by who fills it and when.
 *
 * Only where things go and what they are called lives here. What a field holds
 * — its options, its column, whether it is required — is still the catalogue's.
 */

export type EntryField = {
  /** The catalogue's field_key, or buyerId / styleId for the two references. */
  key: string
  /** The number on the GM's field sheet; absent for fields the sheet does not list. */
  sl?: number
  /** The sheet's own heading, as written. */
  head?: string
  /** What it stands for, from the sheet. */
  full?: string
  /** "EXTRACTED FROM BUYER PO" on the sheet. */
  fromBuyerPo?: boolean
  /** Takes the whole row of its section. */
  wide?: boolean
}

export type EntryTone = "indigo" | "sky" | "emerald" | "amber" | "violet" | "teal" | "slate"

export type EntrySection = {
  id: string
  title: string
  blurb: string
  tone: EntryTone
  fields: EntryField[]
  /** The yarn section: local and imported side by side. */
  pairs?: { local: EntryField[]; imported: EntryField[] }
}

export const ENTRY_SECTIONS: EntrySection[] = [
  {
    id: "order",
    title: "Order",
    blurb: "The style, its order date, and which month sheet it sits on. Whose order it is goes in BYR NAME below.",
    tone: "indigo",
    // Only what the sheet's own columns below do not already say. The buyer,
    // the brand and the merchandiser are BYR NAME; the style's name is STYLE
    // DETAILS; the merchandiser is whoever is signed in.
    fields: [
      { key: "style_no", sl: 1, head: "STY/ART/ORD#", full: "Style / article / order number" },
      { key: "order_date", full: "Order date" },
      // The CCD a buyer PO gives is the shipment date the sheet plans by; it
      // is still kept on the order, but not asked for as a date of its own.
      { key: "delivery_date", full: "PO Shipment Date", fromBuyerPo: true },
      { key: "schedule_month", full: "Master schedule month" },
    ],
  },
  {
    id: "buyer-po",
    title: "Buyer PO",
    blurb: "What the buyer's purchase order says. A PO read by the reader fills these in.",
    tone: "sky",
    fields: [
      { key: "schedule_buyer_label", sl: 2, head: "BYR NAME", full: "Buyer name with merchandiser name" },
      { key: "gauge", sl: 3, head: "GG", full: "Gauge (knitwear machine gauge)", fromBuyerPo: true },
      { key: "order_qty", sl: 4, head: "ORDER QTY", full: "Order quantity", fromBuyerPo: true },
      { key: "inspection_date", sl: 5, head: "PRPSED INSP DT", full: "Proposed inspection date", fromBuyerPo: true },
      { key: "composition", sl: 17, head: "YARN COMPOSITION", full: "Yarn composition in %", fromBuyerPo: true, wide: true },
      { key: "style_details", sl: 18, head: "STYLE DETAILS", full: "Style name given by the buyer", fromBuyerPo: true, wide: true },
    ],
  },
  {
    id: "yarn",
    title: "Yarn",
    blurb: "Local and imported yarn: when it is in, which month, when it goes to production.",
    tone: "emerald",
    fields: [],
    pairs: {
      local: [
        { key: "yarn_local_status", sl: 6, head: "TEN. YRN IN-HOUSE DT LOC", full: "Tentative yarn in-house date (local)", wide: true },
        { key: "yarn_local_month", sl: 22, head: "LOC", full: "Local yarn month" },
        { key: "lead_time_local_days", sl: 15, head: "LT FOR LOC YRN", full: "Days from local yarn start to PO shipment" },
        { key: "projected_local_start", sl: 13, head: "PROJECTED LOC YRN PROD. START APPX", full: "Local yarn goes to production (approx.)", wide: true },
      ],
      imported: [
        { key: "yarn_import_status", sl: 7, head: "TEN. YRN IN-HOUSE DT IMP", full: "Tentative yarn in-house date (imported)", wide: true },
        { key: "yarn_import_month", sl: 23, head: "IMP", full: "Imported yarn month" },
        { key: "lead_time_import_days", sl: 16, head: "LT FOR IMP YRN", full: "Days from imported yarn start to PO shipment" },
        { key: "projected_import_start", sl: 14, head: "PROJECTED IMP YRN PROD. START APPX", full: "Imported yarn goes to production (approx.)", wide: true },
      ],
    },
  },
  {
    id: "trims",
    title: "Trims & accessories",
    blurb: "Sewing and packing trims, attachments and special yarns.",
    tone: "amber",
    fields: [
      { key: "trims_eta", sl: 8, head: "TEN. TRMS (SWING + PCKING) ETA DT", full: "Tentative trims (sewing + packing) ETA date", wide: true },
      { key: "attachment_note", sl: 9, head: "ATTACHMENT (ZIPPER/BUTTON/BADGE/FABRIC)", full: "Attachments and accessories", wide: true },
      { key: "elastic_note", sl: 10, head: "NYL-SPAN/LUREX/NYL/ELASTIC", full: "Nylon-spandex / Lurex / Nylon / Elastic", wide: true },
    ],
  },
  {
    id: "production",
    title: "Approval & production",
    blurb: "Sample phases before bulk, the factory, and the minutes the order books.",
    tone: "violet",
    fields: [
      { key: "pp_status", sl: 11, head: "PROD APPROVAL STATUS", full: "Production approval status", wide: true },
      { key: "production_status_note", sl: 12, head: "PROD STATUS", full: "Production status", wide: true },
      { key: "factory", sl: 25, head: "DSIL ORD", full: "Factory the order runs in" },
      { key: "costing_minutes", sl: 21, head: "SMPL/COSTING MIN", full: "Minutes to make one sample (SMV)" },
      { key: "total_minutes", sl: 24, head: "TTL MIN-ORD/STYLE", full: "Order qty × costing minutes — worked out" },
    ],
  },
  {
    id: "notes",
    title: "Certificates & remarks",
    blurb: "Every certificate the order needs, and anything else to say.",
    tone: "teal",
    fields: [
      { key: "certificate", sl: 20, head: "CRTFCTE", full: "Certificates — pick as many as apply", wide: true },
      { key: "remarks", sl: 19, head: "REMARKS", full: "Remarks", wide: true },
    ],
  },
  {
    id: "row",
    title: "Row on the sheet",
    blurb: "How the order's row looks on the master schedule.",
    tone: "slate",
    fields: [
      { key: "schedule_highlight", full: "Row colour" },
      { key: "schedule_awareness", full: "Red lettering — read before acting" },
    ],
  },
]

/** Every field the sections above place; the rest of the catalogue goes under "More". */
/**
 * Kept on the order but not asked for: worked out from BYR NAME (buyer, brand,
 * merchandiser) and STY/ART/ORD# (the style), or the same as STYLE DETAILS.
 */
export const DERIVED_KEYS = new Set([
  "buyerId",
  "styleId",
  "style_name",
  "brand",
  "merchandiser_name",
  // Numbered from the company's series when left out (or read off a buyer PO),
  // and BULK unless a sample order says otherwise.
  "po_number",
  "order_type",
])

export const PLACED_KEYS = new Set([
  ...ENTRY_SECTIONS.flatMap((section) => [
    ...section.fields,
    ...(section.pairs?.local ?? []),
    ...(section.pairs?.imported ?? []),
  ]).map((field) => field.key),
  ...DERIVED_KEYS,
])

/** The section colours, written out whole so Tailwind keeps every class. */
export const SECTION_TONES: Record<EntryTone, { band: string; icon: string; dot: string; chip: string; sl: string }> = {
  indigo: {
    band: "from-indigo-500/15 to-transparent dark:from-indigo-400/20",
    icon: "bg-indigo-600 text-white dark:bg-indigo-500",
    dot: "bg-indigo-500",
    chip: "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-400/10 dark:text-indigo-200",
    sl: "bg-indigo-100 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-200",
  },
  sky: {
    band: "from-sky-500/15 to-transparent dark:from-sky-400/20",
    icon: "bg-sky-600 text-white dark:bg-sky-500",
    dot: "bg-sky-500",
    chip: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200",
    sl: "bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-200",
  },
  emerald: {
    band: "from-emerald-500/15 to-transparent dark:from-emerald-400/20",
    icon: "bg-emerald-600 text-white dark:bg-emerald-500",
    dot: "bg-emerald-500",
    chip: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-200",
    sl: "bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-200",
  },
  amber: {
    band: "from-amber-500/20 to-transparent dark:from-amber-400/20",
    icon: "bg-amber-500 text-white dark:bg-amber-500",
    dot: "bg-amber-500",
    chip: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200",
    sl: "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200",
  },
  violet: {
    band: "from-violet-500/15 to-transparent dark:from-violet-400/20",
    icon: "bg-violet-600 text-white dark:bg-violet-500",
    dot: "bg-violet-500",
    chip: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-400/30 dark:bg-violet-400/10 dark:text-violet-200",
    sl: "bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-200",
  },
  teal: {
    band: "from-teal-500/15 to-transparent dark:from-teal-400/20",
    icon: "bg-teal-600 text-white dark:bg-teal-500",
    dot: "bg-teal-500",
    chip: "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-400/30 dark:bg-teal-400/10 dark:text-teal-200",
    sl: "bg-teal-100 text-teal-700 dark:bg-teal-400/15 dark:text-teal-200",
  },
  slate: {
    band: "from-slate-500/10 to-transparent dark:from-slate-400/15",
    icon: "bg-slate-600 text-white dark:bg-slate-500",
    dot: "bg-slate-500",
    chip: "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-400/30 dark:bg-slate-400/10 dark:text-slate-200",
    sl: "bg-slate-100 text-slate-700 dark:bg-slate-400/15 dark:text-slate-200",
  },
}

export type StatusTone = "good" | "progress" | "ordered" | "bad" | "neutral" | "special"

/** What a status word means, read by its colour: in, on the way, ordered, wrong, unknown. */
export function statusTone(word: string): StatusTone {
  const w = word.toUpperCase()

  if (/\bNOT\b/.test(w)) return "bad"
  if (/PARTIAL|PENDING|WAITING|ONGOING|RUNNING/.test(w)) return "progress"
  if (/IN-HOUSE|IN HOUSE|^OK\b|CLOSE/.test(w)) return "good"
  if (/ORDERED|SENT|WILL SEND|START/.test(w)) return "ordered"
  if (/REPEAT|FACTORY/.test(w)) return "special"
  return "neutral"
}

/** A status pill, picked and not picked. */
export const STATUS_TONES: Record<StatusTone, { on: string; off: string; dot: string }> = {
  good: {
    on: "border-emerald-600 bg-emerald-600 text-white shadow-sm shadow-emerald-600/30",
    off: "border-emerald-200 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-400/30 dark:text-emerald-200 dark:hover:bg-emerald-400/10",
    dot: "bg-emerald-500",
  },
  progress: {
    on: "border-amber-500 bg-amber-500 text-white shadow-sm shadow-amber-500/30",
    off: "border-amber-200 text-amber-800 hover:bg-amber-50 dark:border-amber-400/30 dark:text-amber-200 dark:hover:bg-amber-400/10",
    dot: "bg-amber-500",
  },
  ordered: {
    on: "border-blue-600 bg-blue-600 text-white shadow-sm shadow-blue-600/30",
    off: "border-blue-200 text-blue-800 hover:bg-blue-50 dark:border-blue-400/30 dark:text-blue-200 dark:hover:bg-blue-400/10",
    dot: "bg-blue-500",
  },
  bad: {
    on: "border-rose-600 bg-rose-600 text-white shadow-sm shadow-rose-600/30",
    off: "border-rose-200 text-rose-800 hover:bg-rose-50 dark:border-rose-400/30 dark:text-rose-200 dark:hover:bg-rose-400/10",
    dot: "bg-rose-500",
  },
  special: {
    on: "border-violet-600 bg-violet-600 text-white shadow-sm shadow-violet-600/30",
    off: "border-violet-200 text-violet-800 hover:bg-violet-50 dark:border-violet-400/30 dark:text-violet-200 dark:hover:bg-violet-400/10",
    dot: "bg-violet-500",
  },
  neutral: {
    on: "border-slate-600 bg-slate-600 text-white shadow-sm",
    off: "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-500/40 dark:text-slate-200 dark:hover:bg-slate-400/10",
    dot: "bg-slate-400",
  },
}

/** Each section's icon. */
export const SECTION_ICONS: Record<string, LucideIcon> = {
  order: ClipboardList,
  "buyer-po": ScrollText,
  yarn: Layers,
  trims: Package,
  production: Factory,
  notes: ShieldCheck,
  row: FileSpreadsheet,
  more: Sparkles,
}
