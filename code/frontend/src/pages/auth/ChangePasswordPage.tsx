import { KeyRound } from "lucide-react"
import { useState } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import type { ApiError } from "@/lib/api"
import { useChangeOwnPasswordMutation } from "@/services/linkin-api"

/**
 * Choosing your own password.
 *
 * Reached two ways: from the profile whenever somebody wants to, and forced
 * on anybody still using a password an administrator typed and read out. In
 * the forced case there is no way past this screen, because a temporary
 * password that is never replaced is simply a shared one.
 */
export function ChangePasswordPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [changePassword, { isLoading }] = useChangeOwnPasswordMutation()

  const forced = user?.mustChangePassword ?? false

  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [again, setAgain] = useState("")

  const tooShort = next.length > 0 && next.length < 8
  const mismatch = again.length > 0 && next !== again

  async function submit(event: React.FormEvent) {
    event.preventDefault()

    if (next.length < 8) {
      toast.error("Choose at least eight characters.")

      return
    }

    if (next !== again) {
      toast.error("The two new passwords are not the same.")

      return
    }

    const result = await changePassword({ currentPassword: current, password: next })

    if ("error" in result) {
      const data = (result.error as { data?: ApiError } | undefined)?.data

      toast.error(data?.message ?? "The password was not changed.")

      return
    }

    toast.success("Your password has been changed. Anywhere else you were signed in is now out.")
    void navigate(forced ? "/dashboard" : "/profile", { replace: true })
  }

  const field =
    "w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-[2rem] border border-border/70 bg-card p-7 shadow-lg">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-primary/10 p-3 text-primary">
            <KeyRound className="size-5" />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Your account</p>
            <h1 className="text-2xl font-semibold">
              {forced ? "Choose your password" : "Change your password"}
            </h1>
          </div>
        </div>

        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          {forced
            ? "You are signed in with a password an administrator gave you. Choose one only you know before going on."
            : "Choosing a new password signs you out everywhere else you are signed in."}
        </p>

        <form onSubmit={(e) => void submit(e)} className="mt-7 space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium">
              {forced ? "The password you were given" : "Current password"}
            </span>
            <input
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className={field}
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium">New password</span>
            <input
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              className={field}
              required
            />
            <span
              className={
                tooShort ? "text-[11px] text-rose-600" : "text-[11px] text-muted-foreground"
              }
            >
              At least eight characters.
            </span>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium">New password again</span>
            <input
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              className={field}
              required
            />
            {mismatch ? (
              <span className="text-[11px] text-rose-600">These two do not match.</span>
            ) : null}
          </label>

          <Button
            type="submit"
            className="w-full rounded-2xl"
            disabled={isLoading || tooShort || mismatch}
          >
            {isLoading ? "Changing…" : "Change my password"}
          </Button>
        </form>

        {!forced ? (
          <button
            type="button"
            onClick={() => void navigate(-1)}
            className="mt-5 text-sm text-primary hover:underline"
          >
            Go back
          </button>
        ) : null}
      </div>
    </div>
  )
}
