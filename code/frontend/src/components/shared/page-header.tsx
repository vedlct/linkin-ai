import { useEffect, type ReactNode } from "react"

/** The product's name, and the tail of every browser tab. */
export const APP_NAME = "KnitOps"

type PageHeaderProps = {
  title: string
  description?: string
  actions?: ReactNode
}

export function PageHeader({ title, actions }: PageHeaderProps) {
  /**
   * The tab is named after the screen.
   *
   * Done here rather than page by page because every screen already gives its
   * name to this component — anything else would be the same string typed
   * twice, and the two would drift. On the way out the tab goes back to the
   * product name, so a screen that unmounts does not leave its title behind.
   */
  useEffect(() => {
    document.title = `${title} · ${APP_NAME}`

    return () => {
      document.title = APP_NAME
    }
  }, [title])

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  )
}
