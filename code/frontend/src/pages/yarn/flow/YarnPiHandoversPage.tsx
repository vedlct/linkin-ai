import { Search, Truck } from "lucide-react"
import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import { toast } from "sonner"

import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { cn } from "@/lib/utils"

import { PiList } from "./PiList"
import { Segmented, YarnWork } from "./yarn-bits"
import { errorText, field, useGetYarnPisQuery, useRecordPiMutation, type Pi } from "./yarn-flow-api"

/**
 * Stage 5, the yarn controller's side: the merchandiser sends PO No, Style No,
 * composition, colour, vendor, PI No and PI qty. The controller records it
 * and waits for delivery.
 */

type Tab = "new" | "waiting" | "all"

export function YarnPiHandoversPage() {
  const { user } = useAuth()
  const canWrite = user?.role === "super_admin" || Boolean(user?.writable?.includes("yarn"))
  const pis = useGetYarnPisQuery({ door: "yarn" })
  const [recordPi, recording] = useRecordPiMutation()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState("")

  const all = pis.data ?? []
  const fresh = all.filter((p) => p.state === "Handed over")
  const waiting = all.filter((p) => p.state === "Waiting for delivery" || p.state === "Partly delivered")
  const tab = (params.get("tab") as Tab | null) ?? (fresh.length ? "new" : "waiting")

  const needle = search.trim().toLowerCase()
  const shown = (tab === "new" ? fresh : tab === "waiting" ? waiting : all).filter(
    (p) => !needle || [p.pi_no, p.supplier, p.merchandiser ?? "", ...p.lines.map((l) => `${l.po_no} ${l.style} ${l.colour}`)].some((v) => v.toLowerCase().includes(needle))
  )

  const record = async (pi: Pi) => {
    const result = await recordPi(pi.id)
    if ("error" in result) return toast.error(errorText(result.error, "Not recorded."))
    toast.success(`PI ${pi.pi_no} recorded. Waiting for delivery.`)
  }

  return (
    <div className="space-y-5">
      <PageHeader title="PI Handovers" />
      <YarnWork />

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <Segmented
          value={tab}
          onChange={(key) => setParams({ tab: key }, { replace: true })}
          options={[
            { key: "new", label: "To record", count: fresh.length },
            { key: "waiting", label: "Waiting for delivery", count: waiting.length },
            { key: "all", label: "All", count: all.length },
          ]}
        />
        <label className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="PI, vendor, PO, style, colour" className={cn(field, "pl-9")} />
        </label>
      </div>

      <PiList
        pis={shown}
        loading={pis.isLoading}
        actions={
          canWrite
            ? (pi) =>
                pi.state === "Handed over" ? (
                  <Button type="button" size="sm" disabled={recording.isLoading} onClick={() => void record(pi)}>
                    Record
                  </Button>
                ) : pi.outstanding > 0 ? (
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/yarn/receipt?supplier=${encodeURIComponent(pi.supplier)}`}>
                      <Truck className="size-3.5" /> Receive
                    </Link>
                  </Button>
                ) : null
            : undefined
        }
      />
    </div>
  )
}
