import {
  AlertTriangle,
  Boxes,
  Building2,
  Globe2,
  Hash,
  Plus,
  Trash2,
} from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { useNavigate, useParams } from "react-router"
import { toast } from "sonner"

import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useGetPoStructureQuery,
  useReplacePoDistributionsMutation,
  useReplacePoPartiesMutation,
  useReplacePoReferencesMutation,
  type PartyRoleType,
  type PoStructure,
} from "@/services/linkin-api"

import { dash, messageOf } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * Everything a buyer's order carries beyond the colour × size grid.
 *
 * Q27 settled seven formats as the launch set, and each needs something the
 * grid has no room for: a dozen countries with their own transport modes and
 * cargo closing dates, five organisations at five addresses, three numbers for
 * one order, three price components on a line, box-level packing.
 *
 * Three of those are edited here — the numbers, the organisations and the
 * countries — because they are what a merchandiser maintains by hand against a
 * document. Packing and the line detail come off the document in bulk and are
 * shown rather than typed: a hundred cartons entered by hand is a hundred
 * chances to mistype one.
 *
 * Each part is saved whole. A re-read of the same PDF is a new set, not an edit
 * of the old one, and merging two sets of countries by hand is how a country
 * stays behind after the buyer has dropped it.
 */

const fieldClass =
  "w-full rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none transition focus:border-ring"

const roleLabels: Record<PartyRoleType, string> = {
  customer: "Customer",
  ship_to: "Ship to",
  bill_to: "Bill to",
  vendor: "Vendor",
  factory: "Factory",
  agent: "Agent",
  purchaser: "Purchaser",
}

type ReferenceDraft = {
  ref_type: string
  ref_value: string
  ref_label: string
  is_primary: boolean
}

type PartyDraft = {
  role_type: PartyRoleType
  party_id: number | null
  party_name: string
  address: string
  country: string
}

type DistributionDraft = {
  country_code: string
  country_name: string
  assortment_code: string
  distribution_qty: string
  port_of_loading: string
  transport_mode: string
  cargo_closing_date: string
  delivery_date: string
}

export function PoStructurePage() {
  const { id } = useParams()
  const poId = Number(id)

  const structure = useGetPoStructureQuery(poId, { skip: Number.isNaN(poId) })
  const data = structure.data

  if (structure.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Order structure" />
        <LoadingState />
      </div>
    )
  }

  if (structure.error || !data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Order structure" />
        <EmptyState
          title="This order's structure could not be read"
          description={messageOf(structure.error, "The server did not answer.")}
        />
      </div>
    )
  }

  // Keyed on what the server holds, so a save that comes back changed remounts
  // the editor and re-seeds the drafts from it. The alternative — copying props
  // into state inside an effect — leaves a window where the screen shows one
  // thing and the server holds another.
  return <StructureEditor key={signatureOf(data)} poId={poId} structure={data} />
}

/** A signature that changes whenever the stored structure does. */
function signatureOf(structure: PoStructure): string {
  return [
    structure.references.map((ref) => ref.id + ":" + ref.ref_value + ":" + ref.is_primary).join(","),
    structure.parties.map((role) => role.id + ":" + role.party_id).join(","),
    structure.distributions.map((split) => split.id + ":" + split.distribution_qty).join(","),
  ].join("|")
}

function StructureEditor({
  poId,
  structure: data,
}: {
  poId: number
  structure: PoStructure
}) {
  const navigate = useNavigate()

  const [saveReferences, savingReferences] = useReplacePoReferencesMutation()
  const [saveParties, savingParties] = useReplacePoPartiesMutation()
  const [saveDistributions, savingDistributions] = useReplacePoDistributionsMutation()

  const [references, setReferences] = useState<ReferenceDraft[]>(() =>
    data.references.map((ref) => ({
      ref_type: ref.ref_type,
      ref_value: ref.ref_value,
      ref_label: ref.ref_label ?? "",
      is_primary: ref.is_primary,
    }))
  )

  const [parties, setParties] = useState<PartyDraft[]>(() =>
    data.parties
      .filter((role) => role.po_item_id === null && role.distribution_id === null)
      .map((role) => ({
        role_type: role.role_type,
        party_id: role.party_id,
        party_name: role.party_name ?? "",
        address: role.address ?? "",
        country: role.country ?? "",
      }))
  )

  const [distributions, setDistributions] = useState<DistributionDraft[]>(() =>
    data.distributions.map((split) => ({
      country_code: split.country_code ?? "",
      country_name: split.country_name ?? "",
      assortment_code: split.assortment_code ?? "",
      distribution_qty: String(split.distribution_qty ?? ""),
      port_of_loading: split.port_of_loading ?? "",
      transport_mode: split.transport_mode ?? "",
      cargo_closing_date: split.cargo_closing_date ?? "",
      delivery_date: split.delivery_date ?? "",
    }))
  )

  const lineLevelRoles = useMemo(
    () => data.parties.filter((role) => role.po_item_id !== null),
    [data]
  )

  return (
    <div className="space-y-8">
      <PageHeader
        title={`Order structure · ${data.po_number ?? `#${data.po_id}`}`}
        description="What this buyer's order carries beyond the colour and size grid."
        actions={
          <Button type="button" variant="outline" onClick={() => navigate("/merchandise")}>
            Back to the list
          </Button>
        }
      />

      <Reckoning totals={data.totals} />

      {/* ------------------------------------------------------ references */}
      <Section
        title="What the buyer calls this order"
        icon={Hash}
        description="Several numbers for one order is ordinary — Victoria's Secret sends three. One of them is the one that gets printed."
        busy={savingReferences.isLoading}
        onAdd={() =>
          setReferences((current) => [
            ...current,
            { ref_type: "", ref_value: "", ref_label: "", is_primary: current.length === 0 },
          ])
        }
        onSave={async () => {
          const result = await saveReferences({
            poId,
            references: references
              .filter((ref) => ref.ref_type.trim() && ref.ref_value.trim())
              .map((ref) => ({
                ref_type: ref.ref_type.trim(),
                ref_value: ref.ref_value.trim(),
                ...(ref.ref_label.trim() ? { ref_label: ref.ref_label.trim() } : {}),
                is_primary: ref.is_primary,
              })),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The numbers were not saved."))
            return
          }

          toast.success("Saved.")
        }}
      >
        {references.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Only the order number itself. Add one where the buyer uses their own.
          </p>
        ) : (
          references.map((ref, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[1fr_1.2fr_1.4fr_auto_auto]"
            >
              <input
                aria-label="Kind of number"
                placeholder="CPO, VPO…"
                className={fieldClass}
                value={ref.ref_type}
                onChange={(event) =>
                  setReferences((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, ref_type: event.target.value } : row
                    )
                  )
                }
              />
              <input
                aria-label="Number"
                placeholder="4471203"
                className={fieldClass}
                value={ref.ref_value}
                onChange={(event) =>
                  setReferences((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, ref_value: event.target.value } : row
                    )
                  )
                }
              />
              <input
                aria-label="The buyer's own wording"
                placeholder="The buyer's own wording"
                className={fieldClass}
                value={ref.ref_label}
                onChange={(event) =>
                  setReferences((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, ref_label: event.target.value } : row
                    )
                  )
                }
              />
              <label className="flex items-center gap-2 px-2 text-xs">
                <input
                  type="radio"
                  name="primary-reference"
                  checked={ref.is_primary}
                  onChange={() =>
                    setReferences((current) =>
                      current.map((row, rowIndex) => ({
                        ...row,
                        is_primary: rowIndex === index,
                      }))
                    )
                  }
                />
                Printed
              </label>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove this number"
                onClick={() =>
                  setReferences((current) => current.filter((_, rowIndex) => rowIndex !== index))
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))
        )}
      </Section>

      {/* --------------------------------------------------------- parties */}
      <Section
        title="Who is named on it"
        icon={Building2}
        description="MGF Sourcing's order names five organisations at five addresses. The goods go to the ship-to, not to the customer."
        busy={savingParties.isLoading}
        onAdd={() =>
          setParties((current) => [
            ...current,
            { role_type: "ship_to", party_id: null, party_name: "", address: "", country: "" },
          ])
        }
        onSave={async () => {
          const result = await saveParties({
            poId,
            parties: [
              ...parties
                .filter((party) => party.party_name.trim())
                .map((party) => ({
                  role_type: party.role_type,
                  ...(party.party_id ? { party_id: party.party_id } : {}),
                  party_name: party.party_name.trim(),
                  ...(party.address.trim() ? { address: party.address.trim() } : {}),
                  ...(party.country.trim() ? { country: party.country.trim() } : {}),
                })),
              // The line-level overrides are not edited here, and sending the
              // header set alone would delete them.
              ...lineLevelRoles.map((role) => ({
                role_type: role.role_type,
                party_id: role.party_id,
                po_item_id: role.po_item_id ?? undefined,
              })),
            ],
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The organisations were not saved."))
            return
          }

          toast.success("Saved.")
        }}
      >
        {parties.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nobody named beyond the buyer. Add a ship-to where the goods go somewhere else.
          </p>
        ) : (
          parties.map((party, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[0.9fr_1.3fr_1.6fr_0.9fr_auto]"
            >
              <select
                aria-label="Role"
                className={fieldClass}
                value={party.role_type}
                onChange={(event) =>
                  setParties((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index
                        ? { ...row, role_type: event.target.value as PartyRoleType }
                        : row
                    )
                  )
                }
              >
                {Object.entries(roleLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                aria-label="Organisation"
                placeholder="Organisation"
                className={fieldClass}
                value={party.party_name}
                onChange={(event) =>
                  setParties((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index
                        ? // A retyped name is a new organisation, not an edit
                          // of the one that was chosen.
                          { ...row, party_name: event.target.value, party_id: null }
                        : row
                    )
                  )
                }
              />
              <input
                aria-label="Address"
                placeholder="Address"
                className={fieldClass}
                value={party.address}
                onChange={(event) =>
                  setParties((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, address: event.target.value } : row
                    )
                  )
                }
              />
              <input
                aria-label="Country"
                placeholder="Country"
                className={fieldClass}
                value={party.country}
                onChange={(event) =>
                  setParties((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, country: event.target.value } : row
                    )
                  )
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove this organisation"
                onClick={() =>
                  setParties((current) => current.filter((_, rowIndex) => rowIndex !== index))
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))
        )}

        {lineLevelRoles.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {lineLevelRoles.length} role
            {lineLevelRoles.length === 1 ? " is" : "s are"} set on individual lines and kept as they
            are — Victoria&rsquo;s Secret ships per line, and the line beats the header.
          </p>
        ) : null}
      </Section>

      {/* --------------------------------------------------- distributions */}
      <Section
        title="Where it is going"
        icon={Globe2}
        description="Bestseller splits one order across a dozen countries, each with its own transport mode and cargo closing date. One date on the header would be wrong for eleven of them."
        busy={savingDistributions.isLoading}
        warning={
          data.packing.length > 0
            ? "Saving this replaces the country splits and removes the boxes that hang off them."
            : undefined
        }
        onAdd={() =>
          setDistributions((current) => [
            ...current,
            {
              country_code: "",
              country_name: "",
              assortment_code: "",
              distribution_qty: "",
              port_of_loading: "",
              transport_mode: "",
              cargo_closing_date: "",
              delivery_date: "",
            },
          ])
        }
        onSave={async () => {
          const result = await saveDistributions({
            poId,
            distributions: distributions
              .filter((split) => split.country_name.trim() || split.country_code.trim())
              .map((split) => ({
                ...(split.country_code.trim() ? { country_code: split.country_code.trim() } : {}),
                ...(split.country_name.trim() ? { country_name: split.country_name.trim() } : {}),
                ...(split.assortment_code.trim()
                  ? { assortment_code: split.assortment_code.trim() }
                  : {}),
                ...(split.distribution_qty
                  ? { distribution_qty: Number(split.distribution_qty) }
                  : {}),
                ...(split.port_of_loading.trim()
                  ? { port_of_loading: split.port_of_loading.trim() }
                  : {}),
                ...(split.transport_mode ? { transport_mode: split.transport_mode } : {}),
                ...(split.cargo_closing_date
                  ? { cargo_closing_date: split.cargo_closing_date }
                  : {}),
                ...(split.delivery_date ? { delivery_date: split.delivery_date } : {}),
              })),
          })

          if ("error" in result && result.error) {
            toast.error(messageOf(result.error, "The countries were not saved."))
            return
          }

          toast.success("Saved.")
        }}
      >
        {distributions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This order is not split by country. Most are not.
          </p>
        ) : (
          distributions.map((split, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-2xl bg-secondary/50 p-3 sm:grid-cols-[0.6fr_1.1fr_0.9fr_0.8fr_0.9fr_1fr_1fr_auto]"
            >
              <input
                aria-label="Country code"
                placeholder="DE"
                className={fieldClass}
                value={split.country_code}
                onChange={(event) =>
                  setDistributions((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, country_code: event.target.value } : row
                    )
                  )
                }
              />
              <input
                aria-label="Country"
                placeholder="Germany"
                className={fieldClass}
                value={split.country_name}
                onChange={(event) =>
                  setDistributions((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, country_name: event.target.value } : row
                    )
                  )
                }
              />
              <input
                aria-label="Assortment"
                placeholder="Assortment"
                className={fieldClass}
                value={split.assortment_code}
                onChange={(event) =>
                  setDistributions((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, assortment_code: event.target.value } : row
                    )
                  )
                }
              />
              <input
                aria-label="Quantity"
                type="number"
                step="any"
                placeholder="Qty"
                className={fieldClass}
                value={split.distribution_qty}
                onChange={(event) =>
                  setDistributions((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, distribution_qty: event.target.value } : row
                    )
                  )
                }
              />
              <select
                aria-label="Transport"
                className={fieldClass}
                value={split.transport_mode}
                onChange={(event) =>
                  setDistributions((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, transport_mode: event.target.value } : row
                    )
                  )
                }
              >
                <option value="">Transport</option>
                {["Sea", "Air", "Road", "Courier", "Rail"].map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
              <input
                aria-label="Cargo closing date"
                type="date"
                className={fieldClass}
                value={split.cargo_closing_date}
                onChange={(event) =>
                  setDistributions((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, cargo_closing_date: event.target.value } : row
                    )
                  )
                }
              />
              <input
                aria-label="Delivery date"
                type="date"
                className={fieldClass}
                value={split.delivery_date}
                onChange={(event) =>
                  setDistributions((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, delivery_date: event.target.value } : row
                    )
                  )
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove this country"
                onClick={() =>
                  setDistributions((current) => current.filter((_, rowIndex) => rowIndex !== index))
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))
        )}
      </Section>

      <PackingPanel structure={data} />
      <LineDetailPanel structure={data} />
    </div>
  )
}

/**
 * What the three quantities come to.
 *
 * A gap is shown only where the buyer uses that part at all — reporting one on
 * every order would teach everybody to ignore it.
 */
function Reckoning({ totals }: { totals: PoStructure["totals"] }) {
  const gap = totals.distribution_gap ?? totals.packing_gap

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <MetricCard label="On the order" value={`${qty(totals.ordered_qty)} pcs`} />
      <MetricCard
        label="Split by country"
        value={totals.distributed_qty > 0 ? qty(totals.distributed_qty) : dash}
      />
      <MetricCard
        label="In boxes"
        value={totals.packed_qty > 0 ? qty(totals.packed_qty) : dash}
      />
      <MetricCard
        label="Unaccounted for"
        value={gap === null || Math.abs(gap) < 0.01 ? dash : qty(gap)}
        icon={AlertTriangle}
        tone={gap !== null && Math.abs(gap) >= 0.01 ? "warning" : "default"}
      />
    </div>
  )
}

function Section({
  title,
  description,
  icon: Icon,
  warning,
  busy,
  onAdd,
  onSave,
  children,
}: {
  title: string
  description: string
  icon: typeof Hash
  warning?: string
  busy: boolean
  onAdd: () => void
  onSave: () => void
  children: ReactNode
}) {
  return (
    <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Icon className="size-4" />
            {title}
          </h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{description}</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onAdd}>
            <Plus />
            Add
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={onSave}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>

      {warning ? (
        <p className="rounded-2xl bg-amber-100 px-4 py-2 text-xs text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          {warning}
        </p>
      ) : null}

      <div className="space-y-2">{children}</div>
    </section>
  )
}

/**
 * The boxes, shown rather than typed.
 *
 * A hundred cartons entered by hand is a hundred chances to mistype one; these
 * come off the document in bulk. The total on each row is the database's, from
 * the pieces per box and the number of boxes.
 */
function PackingPanel({ structure }: { structure: PoStructure }) {
  if (structure.packing.length === 0) {
    return (
      <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <Boxes className="size-4" />
          How it is boxed
        </h2>
        <p className="text-sm text-muted-foreground">
          No packing detail on this order. Kariban and Bestseller send it; most buyers do not.
        </p>
      </section>
    )
  }

  return (
    <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
      <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        <Boxes className="size-4" />
        How it is boxed
      </h2>
      <p className="text-sm text-muted-foreground">
        Shipment verification is done against these: a container that should hold 214 cartons and
        holds 213 is caught here rather than at the port.
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr className="border-b border-border/60">
              <th className="p-2">Box</th>
              <th className="p-2">Pack</th>
              <th className="p-2">Colour</th>
              <th className="p-2">Size</th>
              <th className="p-2">EAN</th>
              <th className="p-2 text-right">Per box</th>
              <th className="p-2 text-right">Boxes</th>
              <th className="p-2 text-right">Total</th>
              <th className="p-2 text-right">Net kg</th>
              <th className="p-2 text-right">Gross kg</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {structure.packing.map((box) => (
              <tr key={box.id}>
                <td className="p-2">
                  <p className="font-medium">{box.box_no ?? dash}</p>
                  <p className="text-xs text-muted-foreground">{box.carton_no ?? ""}</p>
                </td>
                <td className="p-2">
                  <span
                    className={cn(
                      "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
                      box.pack_type === "prepack"
                        ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                        : "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300"
                    )}
                  >
                    {box.pack_type ?? dash}
                  </span>
                </td>
                <td className="p-2">{box.colour ?? dash}</td>
                <td className="p-2">{box.size ?? dash}</td>
                <td className="p-2 text-xs tabular-nums">{box.ean_code ?? dash}</td>
                <td className="p-2 text-right tabular-nums">{qty(box.qty_per_box)}</td>
                <td className="p-2 text-right tabular-nums">{box.box_count ?? dash}</td>
                <td className="p-2 text-right font-medium tabular-nums">{qty(box.total_qty)}</td>
                <td className="p-2 text-right tabular-nums text-muted-foreground">
                  {box.net_weight_kg ?? dash}
                </td>
                <td className="p-2 text-right tabular-nums text-muted-foreground">
                  {box.gross_weight_kg ?? dash}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/**
 * The price components and buyer codes on each line.
 *
 * Victoria's Secret states three prices on a line and the total is their sum. A
 * single price column would keep whichever somebody chose and lose the rest,
 * which is how an invoice comes to disagree with the order behind it.
 */
function LineDetailPanel({ structure }: { structure: PoStructure }) {
  const lines = useMemo(() => {
    const ids = new Set<number>([
      ...structure.line_prices.map((price) => price.po_item_id),
      ...structure.line_codes.map((code) => code.po_item_id),
    ])

    return Array.from(ids).sort((a, b) => a - b)
  }, [structure])

  if (lines.length === 0) {
    return null
  }

  return (
    <section className="space-y-3 rounded-[2rem] border border-border/70 bg-card p-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        Line detail
      </h2>

      <div className="space-y-4">
        {lines.map((lineId) => {
          const prices = structure.line_prices.filter((price) => price.po_item_id === lineId)
          const codes = structure.line_codes.filter((code) => code.po_item_id === lineId)
          const components = prices.filter((price) => !price.is_total)
          const stated = prices.find((price) => price.is_total)
          const sum = components.reduce((total, price) => total + price.amount, 0)

          return (
            <div key={lineId} className="rounded-2xl bg-secondary/50 p-4">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                Line #{lineId}
              </p>

              {prices.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                  {components.map((price) => (
                    <span key={price.id} className="tabular-nums">
                      {price.price_type}{" "}
                      <span className="font-medium">
                        {price.currency_code} {price.amount.toFixed(2)}
                      </span>
                    </span>
                  ))}
                  {components.length > 0 ? (
                    <span className="tabular-nums text-muted-foreground">
                      = {components[0].currency_code} {sum.toFixed(2)}
                    </span>
                  ) : null}
                  {stated ? (
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                        Math.abs(stated.amount - sum) < 0.005
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                          : "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                      )}
                      title={
                        Math.abs(stated.amount - sum) < 0.005
                          ? undefined
                          : "The buyer's stated total and their own components disagree."
                      }
                    >
                      stated {stated.currency_code} {stated.amount.toFixed(2)}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {codes.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {codes.map((code) => (
                    <span
                      key={code.id}
                      className="rounded-full bg-background px-2.5 py-1 text-[11px] tabular-nums"
                    >
                      <span className="text-muted-foreground">{code.code_type}</span>{" "}
                      {code.code_value}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Read from the buyer&rsquo;s document. Shown here rather than typed: the codes are scanned at
        the buyer&rsquo;s warehouse, and the only thing that matters is that the code on the box is
        the code they sent.
      </p>
    </section>
  )
}
