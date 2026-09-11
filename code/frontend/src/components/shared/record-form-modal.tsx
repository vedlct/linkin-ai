import * as React from "react"
import type { FieldValues, Path, RegisterOptions, UseFormRegister } from "react-hook-form"

import { Button } from "@/components/ui/button"

export type ModalFormField = {
  name: string
  label: string
  type?: "text" | "number" | "date" | "textarea" | "select" | "file"
  placeholder?: string
  options?: Array<string | { label: string; value: string }>
  disabled?: boolean
  readOnly?: boolean
  required?: boolean
  value?: string | number
  registerOptions?: RegisterOptions
  /**
   * Heading this field sits under. Fields carrying the same section are drawn
   * together beneath one heading — a form of eighteen boxes in a single run is
   * read as eighteen chores, and the same eighteen in four named groups is read
   * as four.
   */
  section?: string
  /** A line under the field, for a rule that is not obvious from the label. */
  hint?: string
  /** File fields only. */
  accept?: string
  multiple?: boolean
}

type RecordFormModalProps<T extends FieldValues> = {
  open: boolean
  title: string
  description: string
  fields: ModalFormField[]
  register: UseFormRegister<T>
  onClose: () => void
  onReset: () => void
  onSubmit: React.FormEventHandler<HTMLFormElement>
  submitLabel: string
  /**
   * True while the save is with the server.
   *
   * Saving a purchase order is a round trip, and a form that looks idle while
   * it is in flight invites a second click — which on a create means two orders.
   */
  busy?: boolean
  maxWidthClassName?: string
  /** Anything the form needs that is not a field — a list of existing files. */
  children?: React.ReactNode
}

export function RecordFormModal<T extends FieldValues>({
  open,
  title,
  description,
  fields,
  register,
  onClose,
  onReset,
  onSubmit,
  submitLabel,
  busy = false,
  maxWidthClassName = "max-w-4xl",
  children,
}: RecordFormModalProps<T>) {
  if (!open) {
    return null
  }

  // A heading is drawn once, where the section changes. Worked out up front
  // rather than tracked while rendering, and read from the field before it —
  // so fields keep the order they were given, which is the order they are
  // filled in, instead of being shuffled into groups behind the author's back.
  const layout = fields.map((field, index) => ({
    field,
    startsSection: field.section !== undefined && field.section !== fields[index - 1]?.section,
  }))

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 px-4 py-6">
      <div
        className={`max-h-[90vh] w-full overflow-y-auto rounded-[2rem] border border-border/70 bg-card p-6 shadow-2xl ${maxWidthClassName}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
          </div>
          <Button type="button" variant="outline" className="rounded-2xl" onClick={onClose}>
            Close
          </Button>
        </div>
        <form onSubmit={onSubmit} className="mt-6 grid gap-4 md:grid-cols-2">
          {layout.map(({ field, startsSection }) => {
            const commonClassName =
              "w-full rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-ring"
            const registerOptions = {
              required: field.required ?? true,
              ...field.registerOptions,
            } as RegisterOptions<T, Path<T>>
            const registerResult = register(field.name as Path<T>, {
              ...registerOptions,
            })

            return (
              <React.Fragment key={field.name}>
                {startsSection ? (
                  <p className="border-b border-border/60 pt-2 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase md:col-span-2">
                    {field.section}
                  </p>
                ) : null}
              <div
                className={
                  field.type === "textarea" || field.type === "file"
                    ? "space-y-2 md:col-span-2"
                    : "space-y-2"
                }
              >
                <label htmlFor={field.name} className="text-sm font-medium">
                  {field.label}
                </label>
                {field.type === "textarea" ? (
                  <textarea
                    id={field.name}
                    {...registerResult}
                    placeholder={field.placeholder}
                    className={`${commonClassName} ${
                      field.disabled || field.readOnly
                        ? "cursor-not-allowed bg-muted text-muted-foreground"
                        : ""
                    }`}
                    rows={4}
                    value={field.value}
                    disabled={field.disabled}
                    readOnly={field.readOnly}
                  />
                ) : field.type === "select" ? (
                  <select
                    id={field.name}
                    {...registerResult}
                    className={`${commonClassName} ${
                      field.disabled || field.readOnly
                        ? "cursor-not-allowed bg-muted text-muted-foreground"
                        : ""
                    }`}
                    defaultValue=""
                    value={field.value}
                    disabled={field.disabled}
                  >
                    {/* An optional select must be able to go back to empty.
                        Left disabled, "not set" becomes a state a form can
                        leave but never return to. */}
                    <option value="" disabled={field.required !== false}>
                      {field.required === false ? "— none —" : "Select an option"}
                    </option>
                    {field.options?.map((option) => {
                      const resolvedOption =
                        typeof option === "string" ? { label: option, value: option } : option

                      return (
                        <option key={resolvedOption.value} value={resolvedOption.value}>
                          {resolvedOption.label}
                        </option>
                      )
                    })}
                  </select>
                ) : field.type === "file" ? (
                  <input
                    id={field.name}
                    type="file"
                    {...registerResult}
                    accept={field.accept}
                    multiple={field.multiple}
                    disabled={field.disabled}
                    // No `value`: a file input is the one control the browser
                    // will not let anything but the user set.
                    className="w-full cursor-pointer rounded-2xl border border-dashed border-input bg-background px-4 py-3 text-sm outline-none transition file:mr-3 file:rounded-full file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm focus:border-ring"
                  />
                ) : (
                  <input
                    id={field.name}
                    type={field.type ?? "text"}
                    {...registerResult}
                    placeholder={field.placeholder}
                    value={field.value}
                    className={`${commonClassName} ${
                      field.disabled || field.readOnly
                        ? "cursor-not-allowed bg-muted text-muted-foreground"
                        : ""
                    }`}
                    disabled={field.disabled}
                    readOnly={field.readOnly}
                  />
                )}
                {field.hint ? (
                  <p className="text-xs text-muted-foreground">{field.hint}</p>
                ) : null}
              </div>
              </React.Fragment>
            )
          })}
          {children ? <div className="md:col-span-2">{children}</div> : null}
          <div className="flex items-center justify-end gap-3 md:col-span-2">
            <Button type="button" variant="outline" className="rounded-2xl" onClick={onReset}>
              Reset
            </Button>
            <Button type="button" variant="outline" className="rounded-2xl" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="rounded-2xl" disabled={busy}>
              {busy ? "Saving…" : submitLabel}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
