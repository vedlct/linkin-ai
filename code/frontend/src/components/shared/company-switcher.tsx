import { Factory } from "lucide-react"
import { toast } from "sonner"

import { factoryLabel, useCompanySwitch } from "@/lib/company"
import { cn } from "@/lib/utils"
import type { User } from "@/types/auth"

/** BWSL | DSIL in the top bar, for somebody who works in both factories. */
export function CompanySwitcher({ user, className }: { user: User; className?: string }) {
  const { switchTo, switching } = useCompanySwitch()

  if (user.companies.length < 2) return null

  return (
    <div
      role="radiogroup"
      aria-label="Factory"
      className={cn("flex items-center gap-1 rounded-xl border border-border/70 bg-muted/40 p-1", className)}
    >
      <Factory className="mx-1 size-4 text-muted-foreground" aria-hidden />
      {user.companies.map((company) => {
        const acting = company.id === user.actingCompanyId
        return (
          <button
            key={company.id}
            type="button"
            role="radio"
            aria-checked={acting}
            title={company.name}
            disabled={switching}
            onClick={async () => {
              if (acting) return
              if (await switchTo(company)) toast.success(`Now working in ${factoryLabel(company)}.`)
            }}
            className={cn(
              "rounded-lg px-2.5 py-1 text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none disabled:opacity-60",
              acting ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {factoryLabel(company)}
          </button>
        )
      })}
    </div>
  )
}
