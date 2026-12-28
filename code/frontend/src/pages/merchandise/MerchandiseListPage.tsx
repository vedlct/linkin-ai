import { CheckCircle2, ClipboardList, Eye, Factory, FileUp, Globe2, PackageCheck, Pencil, Send, Trash2 } from "lucide-react"
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useForm } from "react-hook-form"
import { useNavigate, useSearchParams } from "react-router"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { DataTable } from "@/components/shared/data-table"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { cn } from "@/lib/utils"
import type { ModalFormField } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { useAuth } from "@/hooks/use-auth"
import { DepartmentUpdateButton } from "@/components/shared/department-progress"
import { SendToMenu } from "@/components/shared/send-to"
import { companyForFactory, factoryLabel, useCompanySwitch } from "@/lib/company"
import { sendPending } from "@/lib/send-pending"
import { UnsentEditsPanel } from "@/pages/merchandise/UnsentEditsPanel"
import { withFormColumns } from "@/lib/po-list-form-columns"
import {
  getPurchaseOrderWorkflowColumns,
  getOrderDisplayNo,
  purchaseOrderWorkflowHeaderRows,
  merchandiserWorkflowColumnKeys,
} from "@/lib/purchase-order-table-columns"
import {
  getPurchaseOrderDisplayStyle,
} from "@/lib/purchase-orders"
import { purchaseOrderWorkflowMetrics } from "@/lib/purchase-order-workflow-metrics"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import {
  WORKED_OUT_COLUMNS,
  emptyOrderForm,
  getCreateFromStyleFormValues,
  messageOf,
  toOrderRequest as buildOrderRequest,
  type PurchaseOrderFormValues,
} from "@/lib/po-entry"
import {
  useCreateMerchandiseOrderMutation,
  useGetMerchandiseOrdersQuery,
  useGetPoFormQuery,
  useGetReferenceDataQuery,
  useWithdrawMerchandiseOrderMutation,
  useGetMyPendingEditsQuery,
  useSendMyPendingEditsMutation,
  useSendOrdersToScheduleMutation,
  type PoFormField,
  type ReferenceData,
  type ReferenceOption,
} from "@/services/linkin-api"
import type { PurchaseOrder } from "@/types/modules"

/**
 * The purchase order form — one catalogue, wherever it is filled in.
 *
 * The fields come from the server, not from this file. They are the same rows
 * the review screen draws when a buyer's document has been read, so an order
 * typed by hand and an order read off a PDF ask for the same things in the same
 * order under the same headings. Before this, the two screens disagreed about
 * what a purchase order was: one had fifteen boxes, the other thirty-one, and a
 * buyer's floorset date could be recorded on one and not the other.
 *
 * Buyer and style are added on top rather than taken from the catalogue: the
 * rest of the system joins on them, so they are references chosen from a list
 * and not text a person types.
 */
function buildPurchaseOrderFields(
  form: PoFormField[] | undefined,
  reference: ReferenceData | undefined
): ModalFormField[] {
  const asOptions = (options: ReferenceOption[] | undefined) =>
    (options ?? []).map((option) => ({
      label: option.name ?? option.code ?? String(option.id),
      value: String(option.id),
    }))

  const references: ModalFormField[] = [
    {
      name: "buyerId",
      label: "Buyer",
      type: "select",
      options: asOptions(reference?.buyers),
      required: true,
      section: SECTION_TITLES.order,
      hint: "The order is filed under this buyer everywhere else in the system.",
    },
    {
      name: "styleId",
      label: "Style",
      type: "select",
      options: asOptions(reference?.styles),
      required: false,
      section: SECTION_TITLES.style,
      hint: "Leave empty only while the style is still being set up.",
    },
  ]

  const fromCatalogue = (form ?? [])
    .filter((field) => !field.is_line_field)
    .map<ModalFormField>((field) => {
      const options = field.options
      // A list is picked from; compose builds a schedule cell from its parts;
      // suggest offers what the orders already say. See migration 082.
      const list = Array.isArray(options) ? options : undefined
      const compose = options && !Array.isArray(options) && "compose" in options ? options.compose : undefined
      const suggestions = options && !Array.isArray(options) && "suggest" in options ? options.suggest : undefined

      return {
        name: field.field_key,
        label: field.label,
        // A money or number field is still typed as a number; a longtext is the
        // one that needs room.
        type: compose
          ? "compose"
          : list
            ? "select"
            : field.data_type === "longtext"
              ? "textarea"
              : field.data_type === "date"
                ? "date"
                : field.data_type === "number" || field.data_type === "money"
                  ? "number"
                  : "text",
        required: field.is_required,
        section: SECTION_TITLES[field.section] ?? field.section,
        hint: field.help_text ?? undefined,
        options: list,
        compose,
        suggestions,
        // Worked out by the database; shown so the form says what the sheet says.
        readOnly: field.maps_to_column !== null && WORKED_OUT_COLUMNS.has(field.maps_to_column),
      }
    })

  return [...references, ...fromCatalogue]
}

/** What the catalogue's sections are called on a form a person fills in. */
const SECTION_TITLES: Record<string, string> = {
  order: "The order",
  style: "The style",
  commercial: "Quantity and price",
  delivery: "Delivery and shipping",
  production: "Production",
  // The GM's sheet: every column of it, as fields of this order.
  schedule: "Master Schedule",
}

const styleCreateReadOnlyFieldNames = new Set([
  "buyer",
  "styleName",
  "styleNo",
  "gauge",
  "quality",
  "accessories",
  "productionUnit",
  "ppStatus",
  "shipmentSample",
])

const styleCreateBlankFieldNames = new Set([
  "poNumber",
  "poQty",
  "ccd",
  "color",
  "itemNameCode",
  "remarks",
])

/** How many orders the table draws at once. */
const PAGE_SIZE = 100

const ALL_MONTHS = "all"
const NO_MONTH = "none"

/**
 * One tab per month sheet the orders sit on, earliest first, the way the GM's
 * workbook runs; then any order on no month sheet at all.
 */
function scheduleMonthTabs(orders: PurchaseOrder[], active: string) {
  const counts = new Map<string, number>()

  // The tab being looked at stays, even when a search leaves nothing on it.
  if (active !== ALL_MONTHS) counts.set(active, 0)

  orders.forEach((po) => {
    const key = po.schedule?.month?.slice(0, 7) ?? NO_MONTH
    counts.set(key, (counts.get(key) ?? 0) + 1)
  })

  const months = [...counts.keys()].filter((key) => key !== NO_MONTH).sort()

  return [
    { key: ALL_MONTHS, label: "All months", count: orders.length },
    ...months.map((key) => ({
      key,
      label: new Date(key + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
      count: counts.get(key) ?? 0,
    })),
    ...(counts.has(NO_MONTH) ? [{ key: NO_MONTH, label: "No month", count: counts.get(NO_MONTH) ?? 0 }] : []),
  ]
}

function getStyleCreateFields(fields: ModalFormField[]): ModalFormField[] {
  return fields.map((field) => {
    if (styleCreateReadOnlyFieldNames.has(field.name)) {
      return {
        ...field,
        readOnly: true,
      }
    }

    if (styleCreateBlankFieldNames.has(field.name)) {
      return {
        ...field,
        placeholder:
          field.name === "poNumber"
            ? "Enter new PO number"
            : field.placeholder,
      }
    }

    return field
  })
}

export function MerchandiseListPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  // The department blocks this person keeps. Each department keeps its own
  // from its own page; Admin and the GM may keep any of them from here.
  const updatableBlocks = useMemo(() => {
    const writable = user?.writable ?? []
    return (["design", "yarn", "store"] as const).filter(
      (block) => writable.includes("schedule") || writable.includes(block)
    )
  }, [user?.writable])
  const [isCreateFromStyleModalOpen, setIsCreateFromStyleModalOpen] = useState(false)
  const [selectedStyleName, setSelectedStyleName] = useState("")
  const [styleSourceOrder, setStyleSourceOrder] = useState<PurchaseOrder | null>(null)
  const [orderPendingDelete, setOrderPendingDelete] =
    useState<PurchaseOrder | null>(null)
  /**
   * The orders, from the server.
   *
   * They used to come from the browser's own storage, which is why an order
   * confirmed off a buyer's document never appeared here: it was written to the
   * database and this screen was reading somewhere else entirely.
   */
  const {
    data: apiOrders,
    isLoading: isLoadingOrders,
    error: ordersError,
    // With the yarn and accessories columns: this is the screen that draws
    // them, and they cost five extra queries nobody else wants.
  } = useGetMerchandiseOrdersQuery({ withMaterials: true })

  const { data: reference } = useGetReferenceDataQuery("buyers,styles,gauges")

  // The catalogue the review screen uses, so both screens ask the same things.
  // Scoped to the buyer being edited, so their own fields appear on their own
  // orders and on nobody else's.
  const { data: poForm } = useGetPoFormQuery(undefined)

  const [createOrder] = useCreateMerchandiseOrderMutation()
  const [withdrawOrder] = useWithdrawMerchandiseOrderMutation()
  // Edits typed on My PO and not sent: sent from here as from the sheet.
  const { data: pending } = useGetMyPendingEditsQuery(undefined)
  const [sendEdits, sendingEdits] = useSendMyPendingEditsMutation()
  // An old link to read a buyer PO here: reading happens on the order form now.
  const [searchParams] = useSearchParams()
  const readHere = searchParams.get("upload") === "1"
  useEffect(() => {
    if (readHere) navigate("/merchandise/orders/new?upload=1", { replace: true })
  }, [readHere, navigate])
  // Orders ticked on the list, to send to the master schedule together.
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [toSchedule, sendingToSchedule] = useSendOrdersToScheduleMutation()
  const togglePick = (id: string, on: boolean) =>
    setPicked((now) => {
      const next = new Set(now)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  // The administrator's list is both factories': an order of the other one is
  // marked, and worked on after switching to it, so it runs in its own books.
  const { switchTo, switching } = useCompanySwitch()
  const showFactory = user?.role === "super_admin"
  const elsewhere = useCallback(
    (po: PurchaseOrder) => {
      const acting = user?.companies.find((company) => company.id === user.actingCompanyId)
      const factory = po.schedule?.factory
      return showFactory && acting && factory && factory !== factoryLabel(acting)
        ? companyForFactory(user, factory) ?? null
        : null
    },
    [showFactory, user]
  )
  const pendingByOrder = useMemo(
    () => new Map((pending?.orders ?? []).map((order) => [String(order.po_id), order])),
    [pending]
  )

  const purchaseOrders = useMemo(() => apiOrders ?? [], [apiOrders])
  const [activeFilter, setActiveFilter] = useState("All POs")
  const [searchQuery, setSearchQuery] = useState("")
  const [activeMonth, setActiveMonth] = useState(ALL_MONTHS)
  // Shown a hundred at a time: the search and the counts cover every order,
  // the table draws one page of them.
  const [pageIndex, setPageIndex] = useState(0)
  const {
    register: registerStyleCreate,
    handleSubmit: handleStyleCreateSubmit,
    reset: resetStyleCreate,
  } = useForm<PurchaseOrderFormValues>({
    defaultValues: emptyOrderForm,
  })

  const defaultFormValues = emptyOrderForm
  const purchaseOrderFields = useMemo(
    () => buildPurchaseOrderFields(poForm?.fields, reference),
    [poForm?.fields, reference]
  )
  const styleCreateFields = useMemo(
    () => getStyleCreateFields(purchaseOrderFields),
    [purchaseOrderFields]
  )
  const styleOptions = useMemo(() => {
    const styleMap = new Map<string, PurchaseOrder>()

    purchaseOrders.forEach((order) => {
      const styleName = getPurchaseOrderDisplayStyle(order).trim()
      if (!styleName) {
        return
      }

      const normalizedStyleName = styleName.toLowerCase()
      if (!styleMap.has(normalizedStyleName)) {
        styleMap.set(normalizedStyleName, order)
      }
    })

    return Array.from(styleMap.entries())
      .map(([normalizedStyleName, order]) => ({
        normalizedStyleName,
        label: getPurchaseOrderDisplayStyle(order),
        order,
      }))
      .sort((left, right) => left.label.localeCompare(right.label))
  }, [purchaseOrders])

  // Filter POs based on active filter
  const filteredOrders = purchaseOrders.filter((po) => {
    if (activeFilter === "All POs") return true
    if (activeFilter === "Created") return po.status === "Created"
    if (activeFilter === "Sent to Design")
      return po.status === "Sent to Design"
    if (activeFilter === "Yarn Check")
      return ["Sent to Yarn", "Yarn Processing", "Yarn Ready"].includes(po.status)
    if (activeFilter === "Sent to Knitting")
      return po.status === "Sent to Knitting"
    if (activeFilter === "Yarn Processing")
      return po.status === "Yarn Processing"
    return true
  })
  const searchedOrders = filteredOrders.filter((po) => {
    const normalizedSearch = searchQuery.trim().toLowerCase()

    if (!normalizedSearch) {
      return true
    }

    const searchableValues = [
      po.poNumber,
      getPurchaseOrderDisplayStyle(po),
      po.styleNo,
      po.color,
      po.supplier,
      po.status,
      po.buyer,
      po.itemNameCode,
      po.schedule?.buyer_label,
    ]

    return searchableValues.some((value) =>
      String(value ?? "").toLowerCase().includes(normalizedSearch)
    )
  })

  // The month sheets of the master schedule, as tabs: each with the orders on
  // it that the search and the status filter leave.
  const monthTabs = scheduleMonthTabs(searchedOrders, activeMonth)
  const displayedOrders =
    activeMonth === ALL_MONTHS
      ? // Newest added first, so an order just saved is at the top — not
        // somewhere down the list by the date on the buyer's PO.
        [...searchedOrders].sort((a, b) => Number(b.id) - Number(a.id))
      : searchedOrders
          .filter((po) => (po.schedule?.month?.slice(0, 7) ?? NO_MONTH) === activeMonth)
          // A month reads in the order the GM's sheet has it.
          .sort((a, b) => (a.schedule?.line ?? Infinity) - (b.schedule?.line ?? Infinity))

  const pageCount = Math.max(1, Math.ceil(displayedOrders.length / PAGE_SIZE))
  // A new search or filter can leave fewer pages than the one being looked at.
  const safePage = Math.min(pageIndex, pageCount - 1)
  const pagedOrders = displayedOrders.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
  // Sent to the master schedule from the factory they are in.
  const pickable = pagedOrders.filter((po) => elsewhere(po) === null)

  // Creating and editing an order are a page of their own, laid out as the
  // GM's field sheet; see PoEntryPage.
  const openCreateModal = () => navigate("/merchandise/orders/new")

  const openCreateFromStyleModal = () => {
    setSelectedStyleName("")
    setStyleSourceOrder(null)
    resetStyleCreate(defaultFormValues)
    setIsCreateFromStyleModalOpen(true)
  }

  const openEditModal = (order: PurchaseOrder) => navigate(`/merchandise/orders/${order.id}/edit`)

  const handleStyleSelection = (nextStyleName: string) => {
    setSelectedStyleName(nextStyleName)
    const matchedStyle = styleOptions.find(
      (styleOption) =>
        styleOption.label.trim().toLowerCase() === nextStyleName.trim().toLowerCase()
    )?.order

    setStyleSourceOrder(matchedStyle ?? null)
    resetStyleCreate(
      matchedStyle
        ? getCreateFromStyleFormValues(matchedStyle, reference, poForm?.fields)
        : defaultFormValues
    )
  }

  /** The form's answers as the API takes them, or why not, said out loud. */
  const toOrderRequest = (values: PurchaseOrderFormValues) => {
    const outcome = buildOrderRequest(values, poForm?.fields ?? [])

    if ("problem" in outcome) {
      toast.error(outcome.problem)
      return null
    }

    return outcome.request
  }

  const handleCreateFromStyle = async (values: Record<string, string>) => {
    if (!styleSourceOrder) {
      toast.error("Please select a style name first.")

      return
    }

    const payload = toOrderRequest(values)

    if (!payload) return

    const result = await createOrder(payload)

    if ("error" in result || !result.data) {
      toast.error(messageOf("error" in result ? result.error : null, "The order could not be created."))

      return
    }

    toast.success(`Purchase order ${result.data.poNumber} created.`)
    setIsCreateFromStyleModalOpen(false)
    setSelectedStyleName("")
    setStyleSourceOrder(null)
    resetStyleCreate(defaultFormValues)
  }

  // Derive quick metric counts
  const draftCount = purchaseOrders.filter((p) => p.status === "Created").length
  const yarnCheckCount = purchaseOrders.filter((p) =>
    ["Sent to Yarn", "Yarn Processing", "Yarn Ready"].includes(p.status)
  ).length
  const productionCount = purchaseOrders.filter(
    (p) => p.status === "Sent to Knitting"
  ).length
  // Read off the orders themselves, which arrived carrying them.
  const workflowMetrics = useMemo(
    () => purchaseOrderWorkflowMetrics(purchaseOrders),
    [purchaseOrders]
  )
  const purchaseOrderWorkflowColumns = useMemo(
    () =>
      getPurchaseOrderWorkflowColumns(workflowMetrics).map((column) =>
        column.key === "sl"
          ? {
            ...column,
            render: (row: PurchaseOrder, rowIndex: number) => (
              <div className="flex flex-col items-start gap-1">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    className="size-3.5 accent-indigo-600"
                    checked={picked.has(String(row.id))}
                    disabled={elsewhere(row) !== null}
                    onChange={(event) => togglePick(String(row.id), event.target.checked)}
                    aria-label={`Select ${row.poNumber}`}
                  />
                  {String(rowIndex + 1).padStart(2, "0")}
                </label>
                {row.scheduleState ? (
                  <span
                    title="Master schedule"
                    className={cn(
                      "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                      row.scheduleState === "not_sent" && "bg-slate-100 text-slate-600 dark:bg-slate-400/15 dark:text-slate-300",
                      row.scheduleState === "waiting" && "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200",
                      row.scheduleState === "on_schedule" && "bg-emerald-100 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200"
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        row.scheduleState === "not_sent" && "bg-slate-400",
                        row.scheduleState === "waiting" && "bg-amber-500",
                        row.scheduleState === "on_schedule" && "bg-emerald-500"
                      )}
                    />
                    {row.scheduleState === "not_sent" ? "Not sent" : row.scheduleState === "waiting" ? "Waiting for GM" : "On schedule"}
                  </span>
                ) : null}
                {showFactory && row.schedule?.factory ? (
                  <span
                    title="Factory"
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold tracking-wide",
                      row.schedule.factory === "DSIL"
                        ? "bg-violet-100 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200"
                        : "bg-sky-100 text-sky-800 dark:bg-sky-400/15 dark:text-sky-200"
                    )}
                  >
                    <Factory className="size-3" aria-hidden />
                    {row.schedule.factory}
                  </span>
                ) : null}
              </div>
            ),
          }
          : column
      ),
    [workflowMetrics, picked, showFactory, elsewhere]
  )

  // The columns as the order form names them, grouped by its sections, in
  // place of the old Merchandiser and Master Schedule groups.
  const listed = useMemo(
    () =>
      withFormColumns(purchaseOrderWorkflowColumns, purchaseOrderWorkflowHeaderRows, [
        ...merchandiserWorkflowColumnKeys,
        "scheduleMonth",
        "inspectionDate",
        "yarnLocal",
        "yarnImport",
        "trimsEta",
        "productionStatus",
      ]),
    [purchaseOrderWorkflowColumns]
  )

  /** Send the ticked orders to the master schedule, and any edits on them not yet sent. */
  const sendPicked = async () => {
    const ids = [...picked].map(Number)
    const result = await toSchedule(ids)
    if ("error" in result) {
      toast.error(messageOf(result.error, "The orders could not be sent to the master schedule."))
      return
    }
    const done = result.data
    const withEdits = ids.filter((id) => pendingByOrder.has(String(id)))
    if (withEdits.length) await sendPending(sendEdits, withEdits)
    if (done && done.placed.length) {
      toast.success(
        `${done.placed.length} order${done.placed.length === 1 ? "" : "s"} sent to the master schedule.`,
        { description: done.approval ? "The GM and the administrator are notified to approve them." : "They are on the sheet now." }
      )
    }
    if (done && done.reminded) {
      toast.info(
        `${done.reminded} order${done.reminded === 1 ? " was" : "s were"} already waiting for approval.`,
        { description: "The GM and the administrator are reminded." }
      )
    } else if (done && !done.placed.length && !withEdits.length) {
      toast.info("Those orders are already on the master schedule, with nothing waiting to send.")
    }
    setPicked(new Set())
  }

  if (isLoadingOrders) {
    return <LoadingState />
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase Order Workflow"
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              className="rounded-2xl"
              onClick={() => navigate("/merchandise/orders/new?upload=1")}
            >
              <FileUp className="mr-1.5 size-4" />
              Read a buyer PO
            </Button>
            <Button
              type="button"
              className="rounded-2xl"
              onClick={openCreateModal}
            >
              Create PO
            </Button>
            <Button
              type="button"
              variant="outline"
              className="rounded-2xl"
              onClick={openCreateFromStyleModal}
            >
              Create PO from Existing Style
            </Button>
            <Button
              type="button"
              className="rounded-2xl bg-indigo-600 text-white hover:bg-indigo-700"
              disabled={sendingToSchedule.isLoading}
              onClick={() => {
                if (picked.size === 0) {
                  toast.info("Tick the orders to send first.", {
                    description: "Each row has a tick box beside its SL number, or use Select all shown above the table.",
                    duration: 7000,
                  })
                  return
                }
                void sendPicked()
              }}
              title="Send the ticked orders to the master schedule"
            >
              <Send className="size-4" />
              Send to Master Schedule{picked.size ? ` (${picked.size})` : ""}
            </Button>
          </>
        }
      />

      {/* Quick Metric Strip */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-8">
        <MetricCard
          label="Total POs"
          value={String(purchaseOrders.length)}
          tone="default"
          icon={ClipboardList}
        />
        <MetricCard
          label="Created"
          value={String(draftCount)}
          tone="default"
          icon={PackageCheck}
        />
        <MetricCard
          label="Yarn Check"
          value={String(yarnCheckCount)}
          tone="warning"
          icon={PackageCheck}
        />
        <MetricCard
          label="Sent to Knitting"
          value={String(productionCount)}
          tone="success"
          icon={Factory}
        />
      </section>

      {/* Search and quick filters */}
      <SearchFilterBar
        filters={[
          "All POs",
          "Created",
          "Sent to Design",
          "Yarn Check",
          "Sent to Knitting",
          "Yarn Processing",
        ]}
        activeFilter={activeFilter}
        onFilterChange={(value: string) => {
          setActiveFilter(value)
          setPageIndex(0)
        }}
        searchPlaceholder="Search PO, style, style number, color"
        searchValue={searchQuery}
        onSearchChange={(value: string) => {
          setSearchQuery(value)
          setPageIndex(0)
        }}
        compact
      />
      <nav
        aria-label="Schedule month"
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {monthTabs.map((tab) => {
          const active = tab.key === activeMonth

          return (
            <button
              key={tab.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setActiveMonth(tab.key)
                setPageIndex(0)
              }}
              className={cn(
                "-mb-px inline-flex shrink-0 items-center gap-1.5 rounded-t-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition",
                active
                  ? "border-border border-b-card bg-card text-foreground shadow-sm"
                  : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              {tab.label}
              <span
                className={cn(
                  "rounded-full px-1.5 text-[10px] tabular-nums",
                  active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                )}
              >
                {tab.count.toLocaleString()}
              </span>
            </button>
          )
        })}
      </nav>

      {ordersError ? (
        <EmptyState
          title="Could not load the purchase orders"
          description={messageOf(ordersError, "The server did not answer.")}
        />
      ) : null}

      <UnsentEditsPanel pending={pending} />

      <div
        className={cn(
          "flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs",
          picked.size ? "border-indigo-300 bg-indigo-50 dark:border-indigo-400/30 dark:bg-indigo-400/10" : "border-border bg-card"
        )}
      >
        <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
          <input
            type="checkbox"
            className="size-3.5 accent-indigo-600"
            checked={pickable.length > 0 && pickable.every((po) => picked.has(String(po.id)))}
            onChange={(event) =>
              setPicked((now) => {
                const next = new Set(now)
                for (const po of pickable) {
                  if (event.target.checked) next.add(String(po.id))
                  else next.delete(String(po.id))
                }
                return next
              })
            }
          />
          Select all shown ({pickable.length})
        </label>
        {picked.size ? (
          <>
            <span className="text-muted-foreground">· {picked.size} selected</span>
            <Button
              type="button"
              size="sm"
              className="h-7 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
              disabled={sendingToSchedule.isLoading}
              onClick={() => void sendPicked()}
            >
              <Send className="size-3.5" />
              {sendingToSchedule.isLoading ? "Sending…" : `Send ${picked.size} to master schedule`}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 rounded-lg" onClick={() => setPicked(new Set())}>
              Clear
            </Button>
          </>
        ) : (
          <span className="text-muted-foreground">Tick orders to send them to the master schedule together.</span>
        )}
      </div>

      {/* Ticked orders: what to do with them, at the foot of the screen wherever the list is scrolled to. */}
      {picked.size ? (
        <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-indigo-300 bg-background px-3 py-1.5 text-xs shadow-xl dark:border-indigo-400/40">
          <span className="font-semibold text-indigo-800 dark:text-indigo-200">{picked.size} selected</span>
          <Button
            type="button"
            size="sm"
            className="h-7 rounded-full bg-indigo-600 text-white hover:bg-indigo-700"
            disabled={sendingToSchedule.isLoading}
            onClick={() => void sendPicked()}
          >
            <Send className="size-3.5" />
            {sendingToSchedule.isLoading ? "Sending…" : "Send to master schedule"}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 rounded-full" onClick={() => setPicked(new Set())}>
            Clear
          </Button>
        </div>
      ) : null}

      <DataTable searchable={false} fitToScreen
        columns={[
          ...listed.columns,
          {
            key: "action",
            header: "Actions",
            className: "w-[13rem] min-w-[13rem]",
            stickyClassName: "sticky right-0 border-l border-border bg-card",
            stickyShadowClassName:
              "shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.35)]",
            render: (row) => {
              const po = row as PurchaseOrder
              const there = elsewhere(po)
              if (there) {
                return (
                  <div className="grid gap-1.5">
                    <p className="text-[11px] text-muted-foreground">
                      A {factoryLabel(there)} order — its buttons are in {factoryLabel(there)}.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 w-full gap-1.5 rounded-lg border-violet-200 text-xs font-semibold text-violet-700 dark:border-violet-400/30 dark:text-violet-200"
                      disabled={switching}
                      onClick={async () => {
                        if (await switchTo(there)) toast.success(`Now working in ${factoryLabel(there)}.`)
                      }}
                    >
                      <Factory className="size-3.5" />
                      Work on it in {factoryLabel(there)}
                    </Button>
                  </div>
                )
              }
              const secondary =
                "h-8 w-full justify-start gap-1.5 rounded-lg px-2 text-xs"
              const primary =
                "col-span-2 h-8 w-full gap-1.5 rounded-lg text-xs font-semibold text-white shadow-sm"

              // Sending it anywhere is the Send to menu. The one thing on top
              // is what that menu cannot do: approve the sheet Design sent.
              const unsent = pendingByOrder.get(String(po.id))
              const unsentCount = unsent ? unsent.cells.length + (unsent.remove ? 1 : 0) : 0
              const send: ReactNode = unsent ? (
                <Button
                  type="button"
                  size="sm"
                  className={cn(primary, "bg-amber-600 hover:bg-amber-700")}
                  disabled={sendingEdits.isLoading}
                  onClick={() => void sendPending(sendEdits, [unsent.po_id])}
                  title={unsent.cells.map((cell) => `${cell.head}: ${cell.was ?? "(blank)"} → ${cell.now ?? "(blank)"}`).join(" · ")}
                >
                  <Send className="size-3.5" />
                  Send {unsentCount} edit{unsentCount === 1 ? "" : "s"} to schedule
                </Button>
              ) : null
              const next: ReactNode =
                po.status === "Design Completed" && po.consumptionSheet?.status === "Submitted" ? (
                  <Button
                    type="button"
                    size="sm"
                    className={cn(primary, "bg-emerald-600 hover:bg-emerald-700")}
                    onClick={() => navigate("/merchandise/consumption")}
                    title="Design has sent the consumption sheet. Approve it and the order goes to Yarn."
                  >
                    <CheckCircle2 className="size-3.5" />
                    Approve Sheet
                  </Button>
                ) : null

              return (
                <div className="grid grid-cols-2 gap-1.5">
                  {send}
                  {next}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={cn(secondary, "border-indigo-200 font-semibold text-indigo-700 dark:border-indigo-400/30 dark:text-indigo-200")}
                    onClick={() => navigate(`/merchandise/orders/${po.id}`)}
                    title="See the whole order"
                  >
                    <Eye className="size-3.5" />
                    View
                  </Button>
                  <SendToMenu poId={Number(po.id)} poNumber={po.poNumber} status={po.status} className={secondary} />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={secondary}
                    onClick={() => openEditModal(po)}
                    title="Edit the order"
                  >
                    <Pencil className="size-3.5" />
                    Edit
                  </Button>
                  <DepartmentUpdateButton order={po} blocks={updatableBlocks} className={secondary} />
                  {/*
                    What this buyer's order carries beyond the colour and size
                    grid — the countries it splits into, who is named on it, the
                    numbers they call it by.
                  */}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={secondary}
                    onClick={() => navigate(`/merchandise/orders/${po.id}/structure`)}
                    title="Countries, parties and the buyer's own numbers"
                  >
                    <Globe2 className="size-3.5" />
                    Structure
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={cn(secondary, "text-destructive hover:text-destructive")}
                    onClick={() => setOrderPendingDelete(po)}
                    title="Withdraw the order"
                  >
                    <Trash2 className="size-3.5" />
                    Delete
                  </Button>
                </div>
              )
            },
          },
        ]}
        data={pagedOrders}
        headerRows={listed.headerRows}
        compact
      />

      {displayedOrders.length > PAGE_SIZE && (
        <div className="flex items-center justify-end gap-3 text-sm text-muted-foreground">
          <span>
            {(safePage * PAGE_SIZE + 1).toLocaleString()}–
            {Math.min((safePage + 1) * PAGE_SIZE, displayedOrders.length).toLocaleString()} of{" "}
            {displayedOrders.length.toLocaleString()} orders
          </span>
          <Button variant="outline" size="sm" disabled={safePage === 0} onClick={() => setPageIndex(safePage - 1)}>
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={safePage >= pageCount - 1} onClick={() => setPageIndex(safePage + 1)}>
            Next
          </Button>
        </div>
      )}

      {isCreateFromStyleModalOpen ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 px-4 py-6">
          <div className="max-h-[90vh] w-full max-w-6xl overflow-y-auto rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-2xl font-semibold">Create PO from Existing Style</h2>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  Select an existing style, review the read-only fields, then enter the new PO-specific values.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="rounded-2xl"
                onClick={() => {
                  setIsCreateFromStyleModalOpen(false)
                  setSelectedStyleName("")
                  setStyleSourceOrder(null)
                  resetStyleCreate(defaultFormValues)
                }}
              >
                Close
              </Button>
            </div>

            <div className="mt-6 space-y-2">
              <label htmlFor="existing-style-name" className="text-sm font-medium">
                Style Name
              </label>
              <input
                id="existing-style-name"
                list="existing-style-options"
                value={selectedStyleName}
                onChange={(event) => handleStyleSelection(event.target.value)}
                placeholder="Search and select a style name"
                className="w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
              />
              <datalist id="existing-style-options">
                {styleOptions.map((styleOption) => (
                  <option key={styleOption.normalizedStyleName} value={styleOption.label} />
                ))}
              </datalist>
            </div>

            <form
              onSubmit={handleStyleCreateSubmit(handleCreateFromStyle)}
              className="mt-6 grid gap-4 md:grid-cols-2"
            >
              {styleCreateFields.map((field) => {
                const commonClassName =
                  "w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"

                return (
                  <div
                    key={field.name}
                    className={
                      field.type === "textarea" ? "space-y-2 md:col-span-2" : "space-y-2"
                    }
                  >
                    <label htmlFor={`style-create-${field.name}`} className="text-sm font-medium">
                      {field.label}
                    </label>
                    {field.type === "textarea" ? (
                      <textarea
                        id={`style-create-${field.name}`}
                        {...registerStyleCreate(field.name as keyof PurchaseOrderFormValues, {
                          required: field.required,
                        })}
                        placeholder={field.placeholder}
                        rows={4}
                        readOnly={field.readOnly}
                        className={`${commonClassName} ${field.readOnly
                            ? "cursor-not-allowed bg-muted text-muted-foreground"
                            : ""
                          }`}
                      />
                    ) : field.type === "select" ? (
                      <select
                        id={`style-create-${field.name}`}
                        {...registerStyleCreate(field.name as keyof PurchaseOrderFormValues, {
                          required: field.required,
                        })}
                        disabled={field.readOnly}
                        className={`${commonClassName} ${field.readOnly
                            ? "cursor-not-allowed bg-muted text-muted-foreground"
                            : ""
                          }`}
                      >
                        <option value="">— choose —</option>
                        {(field.options ?? []).map((option) => {
                          const value = typeof option === "string" ? option : option.value
                          const label = typeof option === "string" ? option : option.label

                          return (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          )
                        })}
                      </select>
                    ) : (
                      <input
                        id={`style-create-${field.name}`}
                        type={field.type ?? "text"}
                        {...registerStyleCreate(field.name as keyof PurchaseOrderFormValues, {
                          required: field.required,
                        })}
                        placeholder={field.placeholder}
                        readOnly={field.readOnly}
                        className={`${commonClassName} ${field.readOnly
                            ? "cursor-not-allowed bg-muted text-muted-foreground"
                            : ""
                          }`}
                      />
                    )}
                  </div>
                )
              })}

              <div className="flex items-center justify-end gap-3 md:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-2xl"
                  onClick={() => {
                    if (styleSourceOrder) {
                      resetStyleCreate(getCreateFromStyleFormValues(styleSourceOrder))
                      return
                    }

                    resetStyleCreate(defaultFormValues)
                  }}
                >
                  Reset
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-2xl"
                  onClick={() => {
                    setIsCreateFromStyleModalOpen(false)
                    setSelectedStyleName("")
                    setStyleSourceOrder(null)
                    resetStyleCreate(defaultFormValues)
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="rounded-2xl"
                  disabled={!styleSourceOrder}
                >
                  Create PO
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Delete Confirmation Dialog */}
      {orderPendingDelete ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 px-4">
          <div className="w-full max-w-md rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl">
            <h3 className="text-lg font-semibold">Withdraw purchase order?</h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              PO{" "}
              <span className="font-medium text-foreground">
                {getOrderDisplayNo(orderPendingDelete)}
              </span>{" "}
              leaves the list. It is archived rather than destroyed — an order a buyer disputes
              six months from now still has to be there to look at.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-2xl"
                onClick={() => setOrderPendingDelete(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="rounded-2xl"
                onClick={async () => {
                  const result = await withdrawOrder({ id: orderPendingDelete.id })

                  if ("error" in result) {
                    toast.error(
                      messageOf(result.error, "The order could not be withdrawn.")
                    )

                    return
                  }

                  toast.success(
                    `Purchase order ${getOrderDisplayNo(orderPendingDelete)} withdrawn.`
                  )
                  setOrderPendingDelete(null)
                }}
              >
                Withdraw
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}


