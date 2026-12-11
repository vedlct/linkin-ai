import { Fragment, useState } from "react"
import { Link, useSearchParams } from "react-router"

import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { DyeingOrderForm } from "./DyeingOrderForm"
import { PiHandoverForm } from "./PiHandoverForm"
import { PiList } from "./PiList"
import { Segmented } from "./yarn-bits"
import { card, day, kg, num, td, th, useGetYarnDyeingOrdersQuery, useGetYarnPisQuery } from "./yarn-flow-api"

/**
 * The merchandiser's part of the yarn workflow:
 *   stage 3–4  the requirement, and the dyeing order placed with the vendor
 *   stage 5    the vendor's PI handed to the yarn controller
 * and, after that, the arrival and final-qty updates on each PI.
 */

type Tab = "order" | "pi" | "orders" | "pis"

export function MerchandiseYarnPiPage() {
  const { user } = useAuth()
  const canWrite = user?.role === "super_admin" || Boolean(user?.writable?.includes("merchandise"))
  const [params, setParams] = useSearchParams()
  const [whose, setWhose] = useState<"mine" | "all">("mine")
  const dos = useGetYarnDyeingOrdersQuery({ all: whose === "all" })
  const pis = useGetYarnPisQuery({ door: "merchandise", all: whose === "all" })

  const fallback: Tab = canWrite ? "order" : "pis"
  const tab = (["order", "pi", "orders", "pis"].includes(params.get("tab") ?? "") ? params.get("tab") : fallback) as Tab
  const go = (key: Tab) => setParams(key === fallback ? {} : { tab: key }, { replace: true })
  const open = (pis.data ?? []).filter((p) => p.state !== "Delivered").length

  return (
    <div className="space-y-5">
      <PageHeader title="Yarn PI" actions={<Button asChild variant="outline"><Link to="/merchandise/inventory/yarn">Yarn Inventory</Link></Button>} />

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <Segmented
          value={tab}
          onChange={go}
          options={[
            ...(canWrite
              ? [
                  { key: "order" as const, label: "Requirement & Dyeing Order" },
                  { key: "pi" as const, label: "Hand over PI" },
                ]
              : []),
            { key: "orders", label: "Dyeing orders", count: dos.data?.length },
            { key: "pis", label: "PIs", count: open },
          ]}
        />
        {tab === "orders" || tab === "pis" ? (
          <Segmented
            value={whose}
            onChange={setWhose}
            options={[
              { key: "mine", label: "Mine" },
              { key: "all", label: "All merchandisers" },
            ]}
          />
        ) : null}
      </div>

      {tab === "order" && canWrite ? <DyeingOrderForm onDone={() => go("orders")} /> : null}
      {tab === "pi" && canWrite ? <PiHandoverForm onDone={() => go("pis")} /> : null}

      {tab === "orders" ? (
        !dos.data?.length ? (
          <EmptyState title={dos.isLoading ? "Loading…" : "No dyeing order yet"} description="A dyeing order appears here once it is placed." />
        ) : (
          <div className={cn(card, "overflow-x-auto")}>
            <table className="w-full min-w-[980px] text-sm">
              <thead className="border-b border-border">
                <tr>
                  {["PO", "Style", "Composition", "Colour"].map((h) => <th key={h} className={th}>{h}</th>)}
                  {["Sample cons.", "Confirmed pcs", "Required", "Ordered", "On PIs"].map((h) => <th key={h} className={cn(th, "text-right")}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {dos.data.map((d) => (
                  <Fragment key={d.id}>
                    <tr className="bg-muted/60">
                      <td colSpan={9} className="px-3 py-2 text-xs">
                        <span className="font-semibold">{d.do_no}</span>
                        <span className="ml-2 text-muted-foreground">{[day(d.do_date), d.supplier, whose === "all" ? d.merchandiser : null, d.remarks].filter(Boolean).join(" · ")}</span>
                      </td>
                    </tr>
                    {d.lines.map((l) => (
                      <tr key={l.id} className="border-b border-border/60">
                        <td className={cn(td, "whitespace-nowrap")}>{l.po_no}</td>
                        <td className={td}>{l.style}</td>
                        <td className={td}>{l.composition}</td>
                        <td className={td}>{l.colour || "—"}</td>
                        <td className={num}>{kg(l.sample_consumption)} {l.unit}</td>
                        <td className={num}>{kg(l.confirmed_qty)}</td>
                        <td className={num}>{kg(l.required_qty)}</td>
                        <td className={cn(num, "font-semibold")}>{kg(l.order_qty)}</td>
                        <td className={num}>{l.pi_qty ? kg(l.pi_qty) : "—"}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {tab === "pis" ? <PiList pis={pis.data ?? []} loading={pis.isLoading} showMerchandiser={whose === "all"} door="merchandise" /> : null}
    </div>
  )
}
