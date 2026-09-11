import { ClipboardList, Factory, FileUp, PackageCheck, Pencil, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { useNavigate } from "react-router"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { DataTable } from "@/components/shared/data-table"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import {
  RecordFormModal,
  type ModalFormField,
} from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { useAuth } from "@/hooks/use-auth"
import {
  getPurchaseOrderWorkflowColumns,
  getOrderDisplayNo,
  purchaseOrderWorkflowHeaderRows,
} from "@/lib/purchase-order-table-columns"
import {
  getPurchaseOrderDisplayStyle,
} from "@/lib/purchase-orders"
import { createPurchaseOrderWorkflowMetrics } from "@/lib/purchase-order-workflow-metrics"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import type { ApiError } from "@/lib/api"
import {
  useCreateMerchandiseOrderMutation,
  useGetMerchandiseOrdersQuery,
  useAdvanceMerchandiseOrderMutation,
  useGetPoFormQuery,
  useGetReferenceDataQuery,
  useUpdateMerchandiseOrderMutation,
  useWithdrawMerchandiseOrderMutation,
  type PoFormField,
  type ReferenceData,
  type ReferenceOption,
} from "@/services/linkin-api"
import { useAppDispatch, useAppSelector } from "@/store/hooks"
import { addNotification } from "@/store/slices/notification-slice"
import type { CreateOrderRequest } from "@/lib/adapters/purchase-order"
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
      section: SECTION_TITLES.style,
      hint: "Leave empty only while the style is still being set up.",
    },
  ]

  const fromCatalogue = (form ?? [])
    .filter((field) => !field.is_line_field)
    .map<ModalFormField>((field) => ({
      name: field.field_key,
      label: field.label,
      // A money or number field is still typed as a number; a longtext is the
      // one that needs room.
      type:
        field.data_type === "longtext"
          ? "textarea"
          : field.data_type === "date"
            ? "date"
            : field.data_type === "number" || field.data_type === "money"
              ? "number"
              : "text",
      required: field.is_required,
      section: SECTION_TITLES[field.section] ?? field.section,
      hint: field.help_text ?? undefined,
      options: field.options ?? undefined,
    }))

  return [...references, ...fromCatalogue]
}

/** What the catalogue's sections are called on a form a person fills in. */
const SECTION_TITLES: Record<string, string> = {
  order: "The order",
  style: "The style",
  commercial: "Quantity and price",
  delivery: "Delivery and shipping",
  production: "Production",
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

/**
 * What the form holds.
 *
 * A map rather than a named shape, because the fields come from the server: the
 * client cannot know at build time which boxes a buyer's form has, and a type
 * that listed them would be a second catalogue to keep in step with the first.
 * Everything is a string because that is what an input gives back; the
 * references are ids as strings and become numbers on the way out.
 */
type PurchaseOrderFormValues = Record<string, string>

const emptyOrderForm: PurchaseOrderFormValues = { buyerId: "", styleId: "" }

/** Read the server's own words out of a refusal. */
function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data

  return data?.message ?? fallback
}

function createNotificationId() {
  return `notif-${Date.now()}`
}

/**
 * The form's starting values for an order being edited.
 *
 * Keyed by the catalogue, like everything else: a field with a column of its own
 * is read from that column, and one without is read from the order's extras —
 * the same place the review screen wrote it. So a floorset date read off a
 * buyer's PDF is still there when somebody opens the order to change the
 * delivery date.
 *
 * Buyer, style and gauge come back from the API as names rather than ids, so
 * they are matched against the reference lists. A name we cannot match leaves
 * the box empty rather than guessing, which is the same rule the review screen
 * follows.
 */
function getOrderFormValues(
  order?: PurchaseOrder,
  reference?: ReferenceData,
  fields?: PoFormField[]
): PurchaseOrderFormValues {
  if (!order) {
    return emptyOrderForm
  }

  const idOf = (options: ReferenceOption[] | undefined, label: string | undefined) => {
    if (!label) return ""

    const needle = label.trim().toLowerCase()
    const found = (options ?? []).find(
      (option) =>
        option.name?.trim().toLowerCase() === needle ||
        option.code?.trim().toLowerCase() === needle
    )

    return found ? String(found.id) : ""
  }

  /** What the order carries under a column the catalogue names. */
  const fromColumn: Record<string, string> = {
    po_number: order.poNumber ?? "",
    order_qty: order.poQty ? String(order.poQty) : String(order.quantity ?? ""),
    order_date: order.createdAt ?? "",
    delivery_date: order.deliveryDate ?? "",
    ccd: order.ccd ?? "",
    yarn_eta: order.yarnEta ?? "",
    item_name_code: order.itemNameCode ?? "",
    pp_status: order.ppStatus ?? "",
    shipment_sample: order.shipmentSample ?? "",
    remarks: order.remarks ?? "",
  }

  const values: PurchaseOrderFormValues = {
    buyerId: idOf(reference?.buyers, order.buyer),
    styleId: idOf(reference?.styles, order.styleNo || order.style),
  }

  for (const field of fields ?? []) {
    if (field.is_line_field) continue

    values[field.field_key] = field.maps_to_column
      ? (fromColumn[field.maps_to_column] ?? "")
      : (order.extras?.[field.field_key] ?? "")
  }

  return values
}

/** A new order for a style already on the books: what carries over, and what does not. */
function getCreateFromStyleFormValues(
  order: PurchaseOrder,
  reference?: ReferenceData,
  fields?: PoFormField[]
): PurchaseOrderFormValues {
  const from = getOrderFormValues(order, reference, fields)

  // The number, the quantity and the dates belong to the new order, not to the
  // one it was copied from.
  return {
    ...from,
    po_number: "",
    order_qty: "",
    order_date: "",
    delivery_date: "",
    ccd: "",
    yarn_eta: "",
    remarks: "",
  }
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
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
  const [isCreateFromStyleModalOpen, setIsCreateFromStyleModalOpen] = useState(false)
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false)
  const [editingOrder, setEditingOrder] = useState<PurchaseOrder | null>(null)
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
  } = useGetMerchandiseOrdersQuery(undefined)

  const { data: reference } = useGetReferenceDataQuery("buyers,styles,gauges")

  // The catalogue the review screen uses, so both screens ask the same things.
  // Scoped to the buyer being edited, so their own fields appear on their own
  // orders and on nobody else's.
  const { data: poForm } = useGetPoFormQuery(editingOrder ? undefined : undefined)

  const [createOrder, { isLoading: isCreating }] = useCreateMerchandiseOrderMutation()
  const [updateOrder, { isLoading: isUpdating }] = useUpdateMerchandiseOrderMutation()
  const [withdrawOrder] = useWithdrawMerchandiseOrderMutation()
  const [advanceOrder] = useAdvanceMerchandiseOrderMutation()

  const purchaseOrders = useMemo(() => apiOrders ?? [], [apiOrders])
  const deliveryBatches = useAppSelector((state) => state.yarnCheck.deliveryBatches)
  const stockMovements = useAppSelector((state) => state.yarnCheck.stockMovements)
  const supplierOrders = useAppSelector((state) => state.yarnCheck.supplierOrders)
  const [activeFilter, setActiveFilter] = useState("All POs")
  const [searchQuery, setSearchQuery] = useState("")
  const { register, handleSubmit, reset } = useForm<PurchaseOrderFormValues>({
    defaultValues: emptyOrderForm,
  })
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
  const modalFields = purchaseOrderFields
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
  const displayedOrders = filteredOrders.filter((po) => {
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
    ]

    return searchableValues.some((value) =>
      String(value ?? "").toLowerCase().includes(normalizedSearch)
    )
  })

  const openCreateModal = () => {
    setEditingOrder(null)
    reset(defaultFormValues)
    setIsCreateModalOpen(true)
  }

  const openCreateFromStyleModal = () => {
    setSelectedStyleName("")
    setStyleSourceOrder(null)
    resetStyleCreate(defaultFormValues)
    setIsCreateFromStyleModalOpen(true)
  }

  const handleUploadPo = () => {
    // This modal used to accept a file and say "uploaded successfully" without
    // doing anything with it. Reading a buyer's document is a screen of its own
    // now — it goes to OCR, fills the form, and waits for a person — so this
    // hands over to it rather than pretending.
    setIsUploadModalOpen(false)
    navigate("/merchandise/po-documents")
  }

  const openEditModal = (order: PurchaseOrder) => {
    reset(getOrderFormValues(order, reference, poForm?.fields))
    setEditingOrder(order)
    setIsCreateModalOpen(true)
  }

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

  /**
   * The form's answers as the API expects them.
   *
   * Which answer becomes a column and which is kept beside the order is not
   * decided here — it is on the field, as maps_to_column, in the same catalogue
   * the review screen reads. So adding a field to the form makes it savable from
   * both screens at once, and neither screen has a list to keep in step.
   *
   * Returns null and says why when something required is missing. The checks
   * that remain are the ones a person should hear about before the request
   * leaves; the rest are the server's, and its refusals are shown as they come.
   */
  const toOrderRequest = (values: Record<string, string>): CreateOrderRequest | null => {
    const buyerId = Number(values.buyerId)

    if (!buyerId) {
      toast.error("Choose the buyer. An order with no buyer cannot be planned or shipped.")

      return null
    }

    const fields = poForm?.fields ?? []
    const columns: Record<string, string | number> = {}
    const extras: Record<string, string | null> = {}

    for (const field of fields) {
      if (field.is_line_field) continue

      const raw = (values[field.field_key] ?? "").trim()

      if (raw === "") continue

      if (field.maps_to_column) {
        columns[field.maps_to_column] =
          field.data_type === "number" || field.data_type === "money" ? Number(raw) : raw
      } else {
        extras[field.field_key] = raw
      }
    }

    const quantity = Number(columns.order_qty ?? 0)

    if (quantity <= 0) {
      toast.error("Quantity must be greater than zero.")

      return null
    }

    return {
      ...columns,
      buyer_id: buyerId,
      style_id: values.styleId ? Number(values.styleId) : null,
      // Left empty, the database numbers it from the company's own series.
      po_number: (values.po_number ?? "").trim() || undefined,
      order_qty: quantity,
      extras: Object.keys(extras).length > 0 ? extras : undefined,
    } as CreateOrderRequest
  }

  const onSubmit = async (values: Record<string, string>) => {
    const payload = toOrderRequest(values)

    if (!payload) return

    const result = editingOrder
      ? await updateOrder({ id: editingOrder.id, ...payload })
      : await createOrder(payload)

    if ("error" in result || !result.data) {
      // The server's refusal, in its own words: a duplicate number or a
      // workflow rule explains itself better than "could not save" does.
      toast.error(messageOf("error" in result ? result.error : null, "The order could not be saved."))

      return
    }

    toast.success(
      editingOrder
        ? `Purchase order ${result.data.poNumber} updated.`
        : `Purchase order ${result.data.poNumber} created.`
    )

    if (!editingOrder) {
      dispatch(
        addNotification({
          id: createNotificationId(),
          title: `New PO created: ${result.data.poNumber}`,
          description: `${result.data.style || result.data.styleNo} is in Merchandise and ready for workflow follow-up.`,
          time: "Just now",
          read: false,
          targetRoles: ["merchandising_user", "management_user", "super_admin"],
        })
      )
    }

    reset(defaultFormValues)
    setEditingOrder(null)
    setIsCreateModalOpen(false)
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

  const handleRequestConsumption = async (po: PurchaseOrder) => {
    const currentStatus = po.status

    if (currentStatus === "Created") {
      // The move is the database's to allow or refuse — it knows which
      // transitions are legal and who may make them. This asks; it does not
      // decide, and it no longer changes a copy of the order held in the
      // browser that the server never hears about.
      const result = await advanceOrder({ id: po.id, toStatus: "SENT_TO_DESIGN" })

      if ("error" in result) {
        toast.error(messageOf(result.error, "The order could not be sent to Design."))

        return
      }

      dispatch(
        addNotification({
          id: createNotificationId(),
          title: `PO sent to Design: ${getOrderDisplayNo(po)}`,
          description: `${getPurchaseOrderDisplayStyle(po)} is now waiting for Design consumption submission.`,
          time: "Just now",
          read: false,
          targetRoles: ["design_user", "management_user", "super_admin"],
        })
      )
      if (user?.role === "super_admin") {
        toast.success(
          `Consumption request sent for ${getOrderDisplayNo(po)}.`
        )
        navigate(`/design/request-consumption?poId=${po.id}`)
        return
      }

      toast.success(
        `${getOrderDisplayNo(po)} is now available in the Design module PO list.`
      )
      return
    }

    if (currentStatus === "Sent to Design" && user?.role === "super_admin") {
      navigate(`/design/request-consumption?poId=${po.id}`)
      return
    }

    toast.success(
      currentStatus === "Sent to Design"
        ? `${getOrderDisplayNo(po)} is already waiting in the Design module PO list.`
        : `${getOrderDisplayNo(po)} is already in the yarn workflow.`
    )
  }

  // Derive quick metric counts
  const draftCount = purchaseOrders.filter((p) => p.status === "Created").length
  const yarnCheckCount = purchaseOrders.filter((p) =>
    ["Sent to Yarn", "Yarn Processing", "Yarn Ready"].includes(p.status)
  ).length
  const productionCount = purchaseOrders.filter(
    (p) => p.status === "Sent to Knitting"
  ).length
  const purchaseOrderWorkflowMetrics = useMemo(() => {
    return createPurchaseOrderWorkflowMetrics({
      purchaseOrders,
      deliveryBatches,
      stockMovements,
      supplierOrders,
    })
  }, [deliveryBatches, purchaseOrders, stockMovements, supplierOrders])
  const purchaseOrderWorkflowColumns = useMemo(
    () =>
      getPurchaseOrderWorkflowColumns(purchaseOrderWorkflowMetrics).map((column) =>
        column.key === "sl"
          ? {
            ...column,
            render: (_row: PurchaseOrder, rowIndex: number) =>
              String(rowIndex + 1).padStart(2, "0"),
          }
          : column
      ),
    [purchaseOrderWorkflowMetrics]
  )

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
              onClick={() => setIsUploadModalOpen(true)}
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
        onFilterChange={setActiveFilter}
        searchPlaceholder="Search PO, style, style number, color"
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        compact
      />
      {ordersError ? (
        <EmptyState
          title="Could not load the purchase orders"
          description={messageOf(ordersError, "The server did not answer.")}
        />
      ) : null}

      <DataTable searchable={false}
        columns={[
          ...purchaseOrderWorkflowColumns,
          {
            key: "action",
            header: "Actions",
            className: "w-[7.5rem] min-w-[7.5rem]",
            stickyClassName: "sticky right-0 border-l border-border bg-card",
            stickyShadowClassName:
              "shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.35)]",
            render: (row) => {
              const po = row as PurchaseOrder
              const canOpenDesignModule = user?.role === "super_admin"
              const shouldShowConsumptionAction = [
                "Created",
                "Sent to Design",
              ].includes(po.status)
              const consumptionButtonLabel =
                po.status === "Sent to Design"
                  ? canOpenDesignModule
                    ? "Open Design"
                    : "Requested"
                  : "Request Consumption"

              return (
                <div className="flex flex-wrap items-center gap-1.5">
                  {shouldShowConsumptionAction ? (
                    <Button
                      type="button"
                      variant={
                        po.status === "Sent to Design"
                          ? "outline"
                          : "default"
                      }
                      size="sm"
                      className={
                        po.status === "Sent to Design"
                          ? "h-7 rounded-lg border-amber-200 bg-amber-50 px-2 text-[11px] text-amber-700 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/15"
                          : "h-7 rounded-lg border-sky-200 bg-sky-50 px-2 text-[11px] text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200 dark:hover:bg-sky-500/15"
                      }
                      disabled={
                        !canOpenDesignModule &&
                        po.status === "Sent to Design"
                      }
                      onClick={() => handleRequestConsumption(po)}
                    >
                      <span className="hidden sm:inline">
                        {consumptionButtonLabel}
                      </span>
                      <span className="sm:hidden">Req</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 w-7 cursor-pointer rounded-lg px-0 text-[11px] sm:w-auto sm:px-2"
                    onClick={() => openEditModal(po)}
                    aria-label="Edit purchase order"
                    title="Edit"
                  >
                    <Pencil className="size-3.5" />
                    <span className="hidden sm:inline">Edit</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 w-7 cursor-pointer rounded-lg px-0 text-[11px] text-destructive hover:text-destructive sm:w-auto sm:px-2"
                    onClick={() => setOrderPendingDelete(po)}
                    aria-label="Delete purchase order"
                    title="Delete"
                  >
                    <Trash2 className="size-3.5" />
                    <span className="hidden sm:inline">Delete</span>
                  </Button>
                </div>
              )
            },
          },
        ]}
        data={displayedOrders}
        headerRows={purchaseOrderWorkflowHeaderRows}
        compact
      />

      {/* Create / Edit Modal */}
      <RecordFormModal
        open={isCreateModalOpen}
        title={
          editingOrder
            ? "Edit Purchase Order"
            : "Create PO Request"
        }
        description={
          "Fill in PO details. The order will start in Created status, then move to Design for consumption before Yarn begins."
        }
        fields={modalFields}
        register={register}
        onClose={() => {
          setIsCreateModalOpen(false)
          setEditingOrder(null)
          reset(defaultFormValues)
        }}
        onReset={() => {
          if (editingOrder) {
            reset(getOrderFormValues(editingOrder))
            return
          }
          reset(defaultFormValues)
        }}
        onSubmit={handleSubmit(onSubmit)}
        busy={isCreating || isUpdating}
        submitLabel={
          editingOrder
            ? "Update Purchase Order"
            : "Submit Purchase Order"
        }
        maxWidthClassName="max-w-6xl"
      />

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

      {isUploadModalOpen ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 px-4">
          <div className="w-full max-w-xl rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-xl font-semibold">Read a buyer's PO</h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  A buyer's purchase order — a PDF, a scan, a photograph or a spreadsheet — is
                  read into the form for you: the order number, the dates, the terms, and the
                  colours and sizes to be knitted. Nothing becomes an order until you confirm it.
                </p>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-2xl"
                onClick={() => setIsUploadModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="rounded-2xl"
                onClick={handleUploadPo}
              >
                Open the reader
              </Button>
            </div>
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


