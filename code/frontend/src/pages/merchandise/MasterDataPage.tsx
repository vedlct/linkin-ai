import { Plus, Tag } from "lucide-react"
import { useMemo, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { PageHeader } from "@/components/shared/page-header"
import { RecordFormModal, type ModalFormField } from "@/components/shared/record-form-modal"
import { SearchFilterBar } from "@/components/shared/search-filter-bar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useCreateBuyerBrandMutation,
  useCreateMasterBuyerMutation,
  useCreateMasterMaterialMutation,
  useCreateMasterStyleMutation,
  useCreateMasterSupplierMutation,
  useDeactivateMasterBuyerMutation,
  useDeactivateMasterSupplierMutation,
  useGetMasterBuyersQuery,
  useGetMasterMaterialsQuery,
  useGetMasterStylesQuery,
  useGetMasterSuppliersQuery,
  useGetReferenceDataQuery,
  type MasterBuyer,
  type MasterMaterial,
  type MasterStyle,
  type MasterSupplier,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

import { dash, messageOf } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * The four things everything else points at.
 *
 * An order needs a buyer and a style; an invoice, a credit and every yarn order
 * need a supplier; a consumption sheet and every stock lot need a material.
 * Until these screens existed none of the four could be created without writing
 * SQL, which meant the system could run its demo data and nothing else.
 *
 * Two rules show up on every tab. A code cannot be renamed once it is in use —
 * it is what people write on paper and what half the other tables were matched
 * on. And nothing is deleted: a buyer with orders and a material with stock are
 * history somebody may need to read, so they are deactivated instead, which
 * takes them out of every picker and leaves the record alone.
 */

const tabs = ["Buyers", "Suppliers", "Styles", "Materials"] as const

export type Tab = (typeof tabs)[number]

const statusTone: Record<string, string> = {
  Active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  Inactive: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
}

/**
 * What each of the four is called on a screen of its own.
 *
 * The tabbed screen says "master data", which is the right name for all four
 * together and the wrong one for any single list — somebody sent to add a buyer
 * should land on a page headed Buyers, with a button that says so.
 *
 * The descriptions are handed to PageHeader the way every other screen hands it
 * one. It does not draw them today; they are kept short for that reason.
 */
const asItsOwnScreen: Record<Tab, { title: string; description: string; add: string }> = {
  Buyers: {
    title: "Buyers",
    description: "The houses that place the orders, and the brands they order under.",
    add: "Add a buyer",
  },
  Suppliers: {
    title: "Suppliers",
    description: "Who the yarn and the accessories are bought from.",
    add: "Add a supplier",
  },
  Styles: {
    title: "Styles",
    description: "Every order, sample and consumption sheet points at one.",
    add: "Add a style",
  },
  Materials: {
    title: "Materials",
    description: "The catalogue every stock lot and consumption sheet points at.",
    add: "Add a material",
  },
}

/**
 * @param only  Show one of the four on its own, without the tab bar. Left out,
 *              the screen is the four-tab master data page it has always been.
 */
export function MasterDataPage({ only }: { only?: Tab } = {}) {
  const [chosen, setChosen] = useState<Tab>("Buyers")
  const [search, setSearch] = useState("")
  const [formShown, setFormShown] = useState(false)
  const [brandFor, setBrandFor] = useState<MasterBuyer | null>(null)

  const tab = only ?? chosen

  // On a screen of its own, only that one list is asked for. It is not merely
  // waste: buyers and styles sit behind the merchandise module and suppliers
  // and materials behind sourcing, so a request for a list this person's role
  // does not hold would come back refused and be shown as a failure.
  const wanted = (which: Tab) => only === undefined || only === which

  const buyers = useGetMasterBuyersQuery(undefined, {
    // The style form picks a buyer from this list, so that screen needs it too.
    skip: !wanted("Buyers") && !wanted("Styles"),
  })
  const suppliers = useGetMasterSuppliersQuery(undefined, { skip: !wanted("Suppliers") })
  const styles = useGetMasterStylesQuery(undefined, { skip: !wanted("Styles") })
  const materials = useGetMasterMaterialsQuery(undefined, { skip: !wanted("Materials") })
  const reference = useGetReferenceDataQuery("units,colours,seasons,gauges,material_types", {
    // Only the style and material forms have dropdowns to fill.
    skip: only === "Buyers" || only === "Suppliers",
  })

  const [createBuyer, creatingBuyer] = useCreateMasterBuyerMutation()
  const [createSupplier, creatingSupplier] = useCreateMasterSupplierMutation()
  const [createStyle, creatingStyle] = useCreateMasterStyleMutation()
  const [createMaterial, creatingMaterial] = useCreateMasterMaterialMutation()
  const [createBrand, creatingBrand] = useCreateBuyerBrandMutation()
  const [deactivateBuyer] = useDeactivateMasterBuyerMutation()
  const [deactivateSupplier] = useDeactivateMasterSupplierMutation()

  const form = useForm<Record<string, string>>()
  const brandForm = useForm<{ brand_name: string; brand_code: string }>()

  const units = useMemo(() => reference.data?.units ?? [], [reference.data])
  const colours = useMemo(() => reference.data?.colours ?? [], [reference.data])
  const seasons = useMemo(() => reference.data?.seasons ?? [], [reference.data])
  const gauges = useMemo(() => reference.data?.gauges ?? [], [reference.data])
  const materialTypes = useMemo(() => reference.data?.material_types ?? [], [reference.data])

  const matches = (haystack: Array<string | null | undefined>) => {
    const query = search.trim().toLowerCase()

    return query === "" || haystack.filter(Boolean).join(" ").toLowerCase().includes(query)
  }

  // ---------------------------------------------------------------- buyers

  const buyerColumns: DataTableColumn<MasterBuyer>[] = [
    {
      key: "buyer_code",
      header: "Code",
      value: (row) => row.buyer_code,
      render: (row) => <span className="font-medium tabular-nums">{row.buyer_code}</span>,
    },
    { key: "buyer_name", header: "Buyer", render: (row) => row.buyer_name },
    { key: "country", header: "Country", render: (row) => row.country ?? dash },
    {
      key: "brands",
      header: "Brands",
      sortable: false,
      render: (row) =>
        row.brands.length === 0 ? (
          <span className="text-xs text-muted-foreground">none</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {row.brands.map((brand) => (
              <span
                key={brand.id}
                className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium"
              >
                {brand.brand_name}
              </span>
            ))}
          </div>
        ),
    },
    {
      key: "default_currency",
      header: "Currency",
      render: (row) => row.default_currency ?? dash,
    },
    {
      key: "order_count",
      header: "Orders",
      className: "text-right",
      value: (row) => row.order_count,
      render: (row) => <span className="tabular-nums">{row.order_count || dash}</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            statusTone[row.status] ?? statusTone.Active
          )}
        >
          {row.status}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) => (
        <div className="flex justify-end gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              brandForm.reset({ brand_name: "", brand_code: "" })
              setBrandFor(row)
            }}
          >
            <Tag />
            Brand
          </Button>
          {row.status === "Active" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={
                row.order_count > 0
                  ? `${row.order_count} order(s) are filed under this buyer — deactivating keeps them.`
                  : undefined
              }
              onClick={async () => {
                const result = await deactivateBuyer(row.id)

                if ("error" in result && result.error) {
                  toast.error(messageOf(result.error, "It was not deactivated."))
                  return
                }

                toast.success("Out of the pickers. The record is untouched.")
              }}
            >
              Deactivate
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  // ------------------------------------------------------------- suppliers

  const supplierColumns: DataTableColumn<MasterSupplier>[] = [
    {
      key: "supplier_code",
      header: "Code",
      value: (row) => row.supplier_code,
      render: (row) => <span className="font-medium tabular-nums">{row.supplier_code}</span>,
    },
    { key: "supplier_name", header: "Supplier", render: (row) => row.supplier_name },
    { key: "supplier_type", header: "Supplies", render: (row) => row.supplier_type },
    {
      key: "country",
      header: "Country",
      render: (row) => (
        <div>
          <p>{row.country ?? dash}</p>
          {row.is_foreign ? (
            <p
              className="text-[11px] text-amber-600"
              title="Money leaving the country goes out under a letter of credit rather than a local transfer."
            >
              foreign
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "lead_time_days",
      header: "Lead time",
      className: "text-right",
      value: (row) => row.lead_time_days ?? 0,
      render: (row) => (row.lead_time_days ? `${row.lead_time_days}d` : dash),
    },
    {
      key: "order_count",
      header: "Orders",
      className: "text-right",
      value: (row) => row.order_count,
      render: (row) => <span className="tabular-nums">{row.order_count || dash}</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold",
            statusTone[row.status] ?? statusTone.Active
          )}
        >
          {row.status}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      render: (row) =>
        row.status === "Active" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={async () => {
              const result = await deactivateSupplier(row.id)

              if ("error" in result && result.error) {
                toast.error(messageOf(result.error, "It was not deactivated."))
                return
              }

              toast.success("Out of the pickers. The record is untouched.")
            }}
          >
            Deactivate
          </Button>
        ) : null,
    },
  ]

  // ---------------------------------------------------------------- styles

  const styleColumns: DataTableColumn<MasterStyle>[] = [
    {
      key: "style_no",
      header: "Style",
      value: (row) => row.style_no,
      render: (row) => (
        <div>
          <p className="font-medium">{row.style_no}</p>
          <p className="text-xs text-muted-foreground">{row.style_name}</p>
        </div>
      ),
    },
    { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
    { key: "season", header: "Season", render: (row) => row.season ?? dash },
    { key: "gauge", header: "GG", render: (row) => row.gauge ?? dash },
    { key: "quality", header: "Quality", render: (row) => row.quality ?? dash },
    {
      key: "order_count",
      header: "Orders",
      className: "text-right",
      value: (row) => row.order_count,
      render: (row) => <span className="tabular-nums">{row.order_count || dash}</span>,
    },
  ]

  // ------------------------------------------------------------- materials

  const materialColumns: DataTableColumn<MasterMaterial>[] = [
    {
      key: "material_code",
      header: "Code",
      value: (row) => row.material_code,
      render: (row) => <span className="font-medium tabular-nums">{row.material_code}</span>,
    },
    {
      key: "material_name",
      header: "Material",
      render: (row) => (
        <div>
          <p>{row.material_name}</p>
          <p className="text-xs text-muted-foreground">
            {[row.composition, row.count_or_spec].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    { key: "category", header: "Category", render: (row) => row.category },
    { key: "colour", header: "Colour", render: (row) => row.colour ?? dash },
    {
      key: "uom",
      header: "Counted in",
      render: (row) => (
        <div>
          <p>{row.uom ?? dash}</p>
          {row.lot_count > 0 ? (
            <p
              className="text-[11px] text-muted-foreground"
              title="Stock has been counted in this unit, so it is fixed — changing it would reinterpret every figure."
            >
              fixed
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "reorder_level",
      header: "Reorder at",
      className: "text-right",
      value: (row) => row.reorder_level ?? 0,
      render: (row) => (row.reorder_level === null ? dash : qty(row.reorder_level)),
    },
    {
      key: "lot_count",
      header: "Lots",
      className: "text-right",
      value: (row) => row.lot_count,
      render: (row) => <span className="tabular-nums">{row.lot_count || dash}</span>,
    },
  ]

  // ----------------------------------------------------------- the forms

  const formFields: ModalFormField[] = useMemo(() => {
    if (tab === "Buyers") {
      return [
        {
          name: "buyer_code",
          label: "Code",
          required: true,
          hint: "What people write on paper. It cannot be changed afterwards.",
        },
        { name: "buyer_name", label: "Buyer", required: true },
        { name: "country", label: "Country", required: false },
        { name: "default_currency", label: "Currency", placeholder: "USD", required: false },
        { name: "payment_terms", label: "Payment terms", required: false },
      ]
    }

    if (tab === "Suppliers") {
      return [
        {
          name: "supplier_code",
          label: "Code",
          required: true,
          hint: "Fixed once it is in use — everything else is filed under it.",
        },
        { name: "supplier_name", label: "Supplier", required: true },
        {
          name: "supplier_type",
          label: "Supplies",
          type: "select",
          required: true,
          options: [
            { label: "Yarn", value: "Yarn" },
            { label: "Accessories", value: "Accessories" },
            { label: "Both", value: "Both" },
          ],
        },
        {
          name: "country",
          label: "Country",
          required: false,
          hint: "Anywhere but Bangladesh means the money goes out under a letter of credit.",
        },
        { name: "address", label: "Address", type: "textarea", required: false },
        { name: "default_currency", label: "Currency", placeholder: "USD", required: false },
        { name: "lead_time_days", label: "Lead time (days)", type: "number", required: false },
        { name: "notes", label: "Note", type: "textarea", required: false },
      ]
    }

    if (tab === "Styles") {
      return [
        { name: "style_no", label: "Style number", required: true },
        { name: "style_name", label: "Style name", required: true },
        {
          name: "buyer_id",
          label: "Buyer",
          type: "select",
          required: true,
          hint: "A style belongs to the buyer it was designed for, and does not move afterwards.",
          options: (buyers.data ?? [])
            .filter((buyer) => buyer.status === "Active")
            .map((buyer) => ({ label: buyer.buyer_name, value: String(buyer.id) })),
        },
        {
          name: "season_id",
          label: "Season",
          type: "select",
          required: false,
          options: [
            { label: dash, value: "" },
            ...seasons.map((season) => ({
              label: season.code ?? String(season.id),
              value: String(season.id),
            })),
          ],
        },
        {
          name: "gauge_id",
          label: "Gauge",
          type: "select",
          required: false,
          options: [
            { label: dash, value: "" },
            ...gauges.map((gauge) => ({
              label: gauge.code ?? String(gauge.id),
              value: String(gauge.id),
            })),
          ],
        },
        { name: "quality", label: "Quality", required: false },
        { name: "description", label: "Description", type: "textarea", required: false },
      ]
    }

    return [
      {
        name: "material_code",
        label: "Code",
        required: true,
        hint: "Fixed once it is in use.",
      },
      { name: "material_name", label: "Material", required: true },
      {
        name: "material_category",
        label: "Category",
        type: "select",
        required: true,
        options: ["Yarn", "Accessory", "Fabric", "Packaging"].map((value) => ({
          label: value,
          value,
        })),
      },
      {
        name: "uom_id",
        label: "Counted in",
        type: "select",
        required: true,
        hint: "Fixed the moment any stock is counted in it — changing it later would reinterpret every figure.",
        options: units.map((unit) => ({
          label: unit.code ?? String(unit.id),
          value: String(unit.id),
        })),
      },
      {
        name: "type_id",
        label: "Type",
        type: "select",
        required: false,
        options: [
          { label: dash, value: "" },
          ...materialTypes.map((type) => ({
            label: type.name ?? type.code ?? String(type.id),
            value: String(type.id),
          })),
        ],
      },
      { name: "composition", label: "Composition", placeholder: "100% Merino Wool", required: false },
      { name: "count_or_spec", label: "Count / spec", placeholder: "2/28", required: false },
      {
        name: "colour_id",
        label: "Colour",
        type: "select",
        required: false,
        options: [
          { label: dash, value: "" },
          ...colours.map((colour) => ({
            label: colour.name ?? String(colour.id),
            value: String(colour.id),
          })),
        ],
      },
      { name: "reorder_level", label: "Reorder level", type: "number", required: false },
    ]
  }, [buyers.data, colours, gauges, materialTypes, seasons, tab, units])

  const loading =
    buyers.isLoading || suppliers.isLoading || styles.isLoading || materials.isLoading

  const heading = only
    ? asItsOwnScreen[only]
    : {
        title: "Master data",
        description:
          "The four things everything else points at. A code cannot be renamed once it is in use, and nothing is ever deleted.",
        add: `Add a ${tab.slice(0, -1).toLowerCase()}`,
      }

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader title={heading.title} />
        <LoadingState />
      </div>
    )
  }

  const error = buyers.error ?? suppliers.error ?? styles.error ?? materials.error

  return (
    <div className="space-y-6">
      <PageHeader
        title={heading.title}
        description={heading.description}
        actions={
          <Button
            type="button"
            onClick={() => {
              form.reset({})
              setFormShown(true)
            }}
          >
            <Plus />
            {heading.add}
          </Button>
        }
      />

      <SearchFilterBar
        // On a screen of its own there is nothing to switch between, so the row
        // is a search box and nothing else.
        filters={only ? undefined : [...tabs]}
        activeFilter={only ? undefined : tab}
        onFilterChange={only ? undefined : (value) => setChosen(value as Tab)}
        searchPlaceholder="Search by code or name"
        searchValue={search}
        onSearchChange={setSearch}
        compact
      />

      {error ? (
        <EmptyState
          title="The master data could not be read"
          description={messageOf(error, "The server did not answer.")}
        />
      ) : tab === "Buyers" ? (
        <TabTable
          rows={(buyers.data ?? []).filter((row) =>
            matches([row.buyer_code, row.buyer_name, row.country])
          )}
          columns={buyerColumns}
          empty="No buyer has been taken on yet."
        />
      ) : tab === "Suppliers" ? (
        <TabTable
          rows={(suppliers.data ?? []).filter((row) =>
            matches([row.supplier_code, row.supplier_name, row.country])
          )}
          columns={supplierColumns}
          empty="No supplier has been taken on yet."
        />
      ) : tab === "Styles" ? (
        <TabTable
          rows={(styles.data ?? []).filter((row) =>
            matches([row.style_no, row.style_name, row.buyer])
          )}
          columns={styleColumns}
          empty="No style has been raised yet."
        />
      ) : (
        <TabTable
          rows={(materials.data ?? []).filter((row) =>
            matches([row.material_code, row.material_name, row.composition])
          )}
          columns={materialColumns}
          empty="Nothing is in the catalogue yet."
        />
      )}

      <RecordFormModal
        open={formShown}
        title={`Add a ${tab.slice(0, -1).toLowerCase()}`}
        description="A code is what people write on paper and search by. It cannot be changed once anything is filed under it."
        fields={formFields}
        register={form.register}
        busy={
          creatingBuyer.isLoading ||
          creatingSupplier.isLoading ||
          creatingStyle.isLoading ||
          creatingMaterial.isLoading
        }
        submitLabel="Add it"
        onClose={() => setFormShown(false)}
        onReset={() => form.reset({})}
        onSubmit={form.handleSubmit(async (values) => {
          const text = (key: string) => (values[key]?.trim() ? values[key].trim() : undefined)
          const number = (key: string) => (values[key] ? Number(values[key]) : undefined)

          const result =
            tab === "Buyers"
              ? await createBuyer({
                  buyer_code: values.buyer_code,
                  buyer_name: values.buyer_name,
                  country: text("country"),
                  default_currency: text("default_currency"),
                  payment_terms: text("payment_terms"),
                })
              : tab === "Suppliers"
                ? await createSupplier({
                    supplier_code: values.supplier_code,
                    supplier_name: values.supplier_name,
                    supplier_type: values.supplier_type,
                    country: text("country"),
                    address: text("address"),
                    default_currency: text("default_currency"),
                    lead_time_days: number("lead_time_days"),
                    notes: text("notes"),
                  })
                : tab === "Styles"
                  ? await createStyle({
                      style_no: values.style_no,
                      style_name: values.style_name,
                      buyer_id: Number(values.buyer_id),
                      season_id: number("season_id"),
                      gauge_id: number("gauge_id"),
                      quality: text("quality"),
                      description: text("description"),
                    })
                  : await createMaterial({
                      material_code: values.material_code,
                      material_name: values.material_name,
                      material_category: values.material_category,
                      uom_id: Number(values.uom_id),
                      type_id: number("type_id"),
                      composition: text("composition"),
                      count_or_spec: text("count_or_spec"),
                      colour_id: number("colour_id"),
                      reorder_level: number("reorder_level"),
                    })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "It was not added."))
            return
          }

          toast.success("Added. It is in every picker now.")
          setFormShown(false)
        })}
      />

      <RecordFormModal
        open={brandFor !== null}
        title={`A brand ${brandFor?.buyer_name ?? "this buyer"} orders under`}
        description="Bestseller is one buyer and JACK & JONES, ONLY and VERO MODA are three brands of theirs. The status board is cut along them, so they are chosen from a list rather than typed."
        fields={[
          { name: "brand_name", label: "Brand", required: true },
          {
            name: "brand_code",
            label: "Code",
            required: false,
            hint: "Left empty, it is made from the name.",
          },
        ]}
        register={brandForm.register}
        busy={creatingBrand.isLoading}
        submitLabel="Add the brand"
        maxWidthClassName="max-w-xl"
        onClose={() => setBrandFor(null)}
        onReset={() => brandForm.reset()}
        onSubmit={brandForm.handleSubmit(async (values) => {
          if (!brandFor) return

          const result = await createBrand({
            id: brandFor.id,
            brand_name: values.brand_name,
            ...(values.brand_code ? { brand_code: values.brand_code } : {}),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The brand was not added."))
            return
          }

          toast.success("Added.")
          setBrandFor(null)
        })}
      />
    </div>
  )
}

function TabTable<T extends object>({
  rows,
  columns,
  empty,
}: {
  rows: T[]
  columns: DataTableColumn<T>[]
  empty: string
}) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title={empty}
        description="Everything else in the system points at these, so nothing can be recorded until they exist."
      />
    )
  }

  return <DataTable columns={columns} data={rows} searchable={false} />
}
