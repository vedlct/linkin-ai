import { useState } from "react"
import { ArrowRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useGetOrdersWaitingForMeQuery, useMoveOrderOnMutation } from "@/services/linkin-api"

/**
 * The orders whose next move is this department's.
 *
 * Design, Yarn and Store each own steps in an order's workflow. This is where
 * they find the orders sitting at their step and move them on. The server
 * decides what is waiting and what move is allowed; nothing shows when there
 * is nothing to do.
 */
export function OrdersWaitingForMe() {
  const waiting = useGetOrdersWaitingForMeQuery(undefined)
  const [moveOn, moving] = useMoveOrderOnMutation()
  const [error, setError] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  const rows = waiting.data?.rows ?? []

  if (waiting.isLoading || rows.length === 0) return null

  const shown = showAll ? rows : rows.slice(0, 8)

  return (
    <section className="rounded-xl border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Orders waiting for your department</h2>
        <p className="text-sm text-muted-foreground">{waiting.data?.total ?? rows.length} orders</p>
      </div>

      {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="py-2 pr-3 font-medium">Order</th>
              <th className="py-2 pr-3 font-medium">Buyer</th>
              <th className="py-2 pr-3 text-right font-medium">Pcs</th>
              <th className="py-2 pr-3 font-medium">Now</th>
              <th className="py-2 text-right font-medium">Move on</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.po_id} className="border-b border-border/60">
                <td className="py-2 pr-3 font-medium">{row.po_number}</td>
                <td className="py-2 pr-3">{row.buyer?.buyer_name ?? "—"}</td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {Number(row.order_qty).toLocaleString("en-US")}
                </td>
                <td className="py-2 pr-3 text-muted-foreground">{row.status?.status_label ?? "—"}</td>
                <td className="py-2 text-right">
                  <div className="flex justify-end gap-2">
                    {row.next_moves.map((move) => (
                      <Button
                        key={move.status_code}
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={moving.isLoading}
                        onClick={async () => {
                          setError(null)
                          const result = await moveOn({ poId: row.po_id, toStatus: move.status_code })
                          if ("error" in result && result.error) {
                            const data = (result.error as { data?: { message?: string } }).data
                            setError(`${row.po_number}: ${data?.message ?? "The move was refused."}`)
                          }
                        }}
                      >
                        {move.status_label}
                        <ArrowRight />
                      </Button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rows.length > 8 ? (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="mt-2 text-sm font-medium text-primary hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      ) : null}
    </section>
  )
}
