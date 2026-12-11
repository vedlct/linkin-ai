import { toast } from "sonner"

import type { useSendMyPendingEditsMutation } from "@/services/linkin-api"

/** Send these orders' edits, and say what came of it. Returns whether anything went. */
export async function sendPending(send: ReturnType<typeof useSendMyPendingEditsMutation>[0], poIds: number[]): Promise<boolean> {
  const result = await send(poIds)
  if ("error" in result) {
    const message = (result.error as { data?: { message?: string } } | undefined)?.data?.message
    toast.error(message ?? "The edits could not be sent.")
    return false
  }
  const done = result.data ?? { rows: 0, changes: 0, removals: 0, refused: [] }
  const what = [
    done.changes ? `${done.changes} change${done.changes === 1 ? "" : "s"}` : "",
    done.removals ? `${done.removals} removal${done.removals === 1 ? "" : "s"}` : "",
  ]
    .filter(Boolean)
    .join(" and ")
  if (what) toast.success(`Sent to the master schedule: ${what}.`, { description: "They wait for the GM or the administrator to approve them." })
  if (done.refused.length) toast.error(`${done.refused.length} could not be sent`, { description: done.refused.slice(0, 3).join(" · "), duration: 9000 })
  return Boolean(what)
}
