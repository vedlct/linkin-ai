import * as React from "react"
import type {
  FieldValues,
  Path,
  PathValue,
  RegisterOptions,
  UseFormRegister,
  UseFormSetValue,
  UseFormWatch,
} from "react-hook-form"

import { ComposeField } from "@/components/shared/compose-field"
import { Button } from "@/components/ui/button"
import type { ComposePart } from "@/services/linkin-api"

export type ModalFormField = {
  name: string
  label: string
  type?: "text" | "number" | "date" | "textarea" | "select" | "file" | "compose"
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
  /**
   * Number fields only. Quantities, prices, minutes and counts are never below
   * zero, so a number field starts at 0 unless it says otherwise; a field that
   * genuinely takes a signed figure passes `min: null`.
   */
  min?: number | null
  step?: number | "any"
  /** Compose fields only: the parts the value is written from. */
  compose?: ComposePart[]
  /** Text fields: values offered while typing, any other still accepted. */
  suggestions?: string[]
  /**
   * Select fields: a search box above the list. On by itself for a list
   * longer than fifteen — nobody scrolls five hundred orders to find one.
   */
  searchable?: boolean
}

/** Every word typed, anywhere in the option's label: "nora feb" finds "PGNORA … FEB27". */
const matchesSearch = (label: string, query: string) => {
  const text = label.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word))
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
  /** Something to read before filling the form in, shown above its fields. */
  notice?: React.ReactNode
  /**
   * The form's own reader and writer. A compose field needs both — it is not
   * one box but several writing one value — and without them it is a text box.
   */
  watch?: UseFormWatch<T>
  setValue?: UseFormSetValue<T>
}

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

/**
 * Why a box will not be accepted, in this application's words.
 *
 * The browser's own sentence is the fallback rather than the answer: it says
 * "Please fill out this field" for a missing date and for a missing reason, and
 * nothing at all about which of the eighteen boxes it meant.
 */
function problemWith(control: FormControl, field: ModalFormField): string {
  const validity = control.validity

  if (validity.valueMissing) {
    return field.type === "select"
      ? "Choose one."
      : field.type === "file"
        ? "Attach a file."
        : field.type === "date"
          ? "Give a date."
          : "Fill this in."
  }

  if (validity.rangeUnderflow) {
    return `${field.min ?? 0} or more.`
  }

  if (validity.rangeOverflow) {
    return "Too large."
  }

  if (validity.stepMismatch) {
    return field.step === 1 ? "Whole numbers only." : "Not a figure this box takes."
  }

  if (validity.badInput || validity.typeMismatch) {
    return field.type === "number" ? "Type a number." : "Not in the form this box takes."
  }

  if (validity.tooLong) {
    return "Too long."
  }

  return control.validationMessage || "Check this."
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
  notice,
  watch,
  setValue,
}: RecordFormModalProps<T>) {
  /** Field name → what is wrong with it, from the last attempt to save. */
  const [problems, setProblems] = React.useState<Record<string, string>>({})
  const [searches, setSearches] = React.useState<Record<string, string>>({})
  // What each select holds, for a form that does not pass watch: the chosen
  // option must stay in a list that a search has narrowed.
  const [chosen, setChosen] = React.useState<Record<string, string>>({})

  // A form put away is a fresh attempt next time: last time's complaints are
  // not about what is in front of the person then.
  const close = () => {
    setProblems({})
    setSearches({})
    setChosen({})
    onClose()
  }

  /**
   * Check the whole form before the page is asked to save it.
   *
   * The rules are on the controls themselves, so this asks the browser rather
   * than keeping a second copy of them — and then says what it found in the
   * form, beside the boxes, instead of leaving the person to guess why a button
   * did nothing.
   */
  const submit: React.FormEventHandler<HTMLFormElement> = (event) => {
    const form = event.currentTarget
    const found: Record<string, string> = {}

    for (const field of fields) {
      const control = form.elements.namedItem(field.name) as FormControl | null

      if (!control || typeof control.checkValidity !== "function" || control.checkValidity()) {
        continue
      }

      found[field.name] = problemWith(control, field)
    }

    if (Object.keys(found).length > 0) {
      event.preventDefault()
      setProblems(found)

      const first = form.elements.namedItem(Object.keys(found)[0]) as FormControl | null

      first?.focus({ preventScroll: true })
      first?.scrollIntoView({ block: "center", behavior: "smooth" })

      return
    }

    setProblems({})
    onSubmit(event)
  }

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

  const unhappy = fields.filter((field) => problems[field.name] !== undefined)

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
          <Button type="button" variant="outline" className="rounded-2xl" onClick={close}>
            Close
          </Button>
        </div>
        {notice ? <div className="mt-5">{notice}</div> : null}
        {unhappy.length > 0 ? (
          <div
            role="alert"
            className="mt-5 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
          >
            <p className="font-medium">
              {unhappy.length === 1
                ? "One box needs attention before this can be saved:"
                : `${unhappy.length} boxes need attention before this can be saved:`}
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {unhappy.map((field) => (
                <li key={field.name}>
                  <span className="text-foreground">{field.label}</span> — {problems[field.name]}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {/* The browser's own bubbles are turned off so every box — including the
            ones it will not check, a text area and a file — is answered the same
            way, in the form, beside the box, in words this application chose. */}
        <form noValidate onSubmit={submit} className="mt-6 grid gap-4 md:grid-cols-2">
          {layout.map(({ field, startsSection }) => {
            const problem = problems[field.name]
            const commonClassName = `w-full rounded-2xl border bg-background px-4 py-3 text-sm outline-none transition ${
              problem ? "border-destructive focus:border-destructive" : "border-input focus:border-ring"
            }`
            // Nothing can be typed into a box that is disabled or read-only, so
            // nothing is demanded of it either: a form that cannot be saved and
            // cannot be corrected is the worst of both.
            const isRequired = (field.required ?? true) && !field.disabled && !field.readOnly
            const min = field.type === "number" ? (field.min === undefined ? 0 : field.min) : null
            // The rules live on the controls, not in react-hook-form: a rule it
            // holds and the browser does not is a form that refuses to save and
            // says nothing, which is how a required text area used to behave.
            const registerResult = register(
              field.name as Path<T>,
              (field.registerOptions ?? {}) as RegisterOptions<T, Path<T>>
            )
            const current = watch ? String(watch(field.name as Path<T>) ?? "") : ""
            const composes = field.type === "compose" && field.compose && watch && setValue
            const describedBy = problem
              ? `${field.name}-problem`
              : field.hint
                ? `${field.name}-hint`
                : undefined
            // A complaint stands until the box it is about is changed.
            const clearProblem = () =>
              setProblems((current) => {
                if (current[field.name] === undefined) {
                  return current
                }

                const rest = { ...current }

                delete rest[field.name]

                return rest
              })
            const shared = {
              id: field.name,
              "aria-invalid": problem ? true : undefined,
              "aria-describedby": describedBy,
              required: isRequired,
              disabled: field.disabled,
            }

            return (
              <React.Fragment key={field.name}>
                {startsSection ? (
                  <p className="border-b border-border/60 pt-2 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase md:col-span-2">
                    {field.section}
                  </p>
                ) : null}
              <div
                className={
                  field.type === "textarea" || field.type === "file" || composes
                    ? "space-y-2 md:col-span-2"
                    : "space-y-2"
                }
              >
                <label htmlFor={field.name} className="text-sm font-medium">
                  {field.label}
                  {isRequired ? <span className="text-muted-foreground"> *</span> : null}
                </label>
                {composes ? (
                  <ComposeField
                    id={field.name}
                    parts={field.compose ?? []}
                    value={current}
                    disabled={field.disabled || field.readOnly}
                    onChange={(next) => {
                      clearProblem()
                      setValue?.(field.name as Path<T>, next as PathValue<T, Path<T>>, { shouldDirty: true })
                    }}
                  />
                ) : field.type === "textarea" ? (
                  <textarea
                    {...shared}
                    {...registerResult}
                    onChange={(event) => {
                      clearProblem()
                      void registerResult.onChange(event)
                    }}
                    placeholder={field.placeholder}
                    className={`${commonClassName} ${
                      field.disabled || field.readOnly
                        ? "cursor-not-allowed bg-muted text-muted-foreground"
                        : ""
                    }`}
                    rows={4}
                    value={field.value}
                    readOnly={field.readOnly}
                  />
                ) : field.type === "select" ? (
                  (() => {
                    const all = (field.options ?? []).map((option) =>
                      typeof option === "string" ? { label: option, value: option } : option
                    )
                    const held = watch ? current : (chosen[field.name] ?? "")
                    const searchable = (field.searchable ?? all.length > 15) && !field.disabled && !field.readOnly
                    const query = searchable ? (searches[field.name] ?? "").trim() : ""
                    // The chosen one stays in the list whatever is typed, or the
                    // box would look empty while it holds a value.
                    const shown = query
                      ? all.filter((option) => option.value === held || matchesSearch(option.label, query))
                      : all
                    const pick = (value: string) => {
                      clearProblem()
                      setChosen((now) => ({ ...now, [field.name]: value }))
                      if (setValue) {
                        setValue(field.name as Path<T>, value as PathValue<T, Path<T>>, { shouldDirty: true, shouldValidate: true })
                        return
                      }
                      const box = document.getElementById(field.name) as HTMLSelectElement | null
                      if (box) {
                        box.value = value
                        void registerResult.onChange({ target: box, type: "change" })
                      }
                    }

                    return (
                      <div className="space-y-1.5">
                        {searchable ? (
                          <div className="relative">
                            <svg viewBox="0 0 24 24" aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 fill-none stroke-current stroke-2 text-muted-foreground">
                              <circle cx="11" cy="11" r="7" />
                              <path d="m20 20-3.5-3.5" />
                            </svg>
                            <input
                              type="search"
                              value={searches[field.name] ?? ""}
                              onChange={(event) => setSearches((now) => ({ ...now, [field.name]: event.target.value }))}
                              onKeyDown={(event) => {
                                // Enter takes the first match, as a search box should.
                                if (event.key === "Enter") {
                                  event.preventDefault()
                                  const first = shown.find((option) => option.value !== held) ?? shown[0]
                                  if (first) pick(first.value)
                                }
                              }}
                              placeholder={`Search ${field.label.toLowerCase()} — ${all.length.toLocaleString()} to choose from`}
                              aria-label={`Search ${field.label}`}
                              className="w-full rounded-2xl border border-input bg-background py-2.5 pr-4 pl-10 text-sm outline-none transition focus:border-ring"
                            />
                          </div>
                        ) : null}
                        <select
                          {...shared}
                          {...registerResult}
                          onChange={(event) => {
                            clearProblem()
                            const value = event.target.value
                            setChosen((now) => ({ ...now, [field.name]: value }))
                            void registerResult.onChange(event)
                          }}
                          // While searching, the matches are shown as a list to click,
                          // not hidden behind a closed dropdown.
                          size={query ? Math.min(8, Math.max(2, shown.length + 1)) : undefined}
                          className={`${commonClassName} ${
                            field.disabled || field.readOnly
                              ? "cursor-not-allowed bg-muted text-muted-foreground"
                              : ""
                          }`}
                          defaultValue=""
                          value={field.value}
                        >
                          {/* An optional select must be able to go back to empty.
                              Left disabled, "not set" becomes a state a form can
                              leave but never return to. */}
                          <option value="" disabled={field.required !== false}>
                            {query
                              ? shown.length === 0
                                ? "Nothing matches"
                                : `${shown.length} match${shown.length === 1 ? "" : "es"} — click one`
                              : field.required === false
                                ? "— none —"
                                : "Select an option"}
                          </option>
                          {shown.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                          {/* A value the list does not have — written on the sheet by
                              hand — stays chosen rather than being quietly emptied. */}
                          {current !== "" && !all.some((option) => option.value === current) ? (
                            <option value={current}>{current}</option>
                          ) : null}
                        </select>
                      </div>
                    )
                  })()
                ) : field.type === "file" ? (
                  <input
                    {...shared}
                    type="file"
                    {...registerResult}
                    onChange={(event) => {
                      clearProblem()
                      void registerResult.onChange(event)
                    }}
                    accept={field.accept}
                    multiple={field.multiple}
                    // No `value`: a file input is the one control the browser
                    // will not let anything but the user set.
                    className={`w-full cursor-pointer rounded-2xl border border-dashed bg-background px-4 py-3 text-sm outline-none transition file:mr-3 file:rounded-full file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm ${
                      problem ? "border-destructive" : "border-input focus:border-ring"
                    }`}
                  />
                ) : (
                  <input
                    {...shared}
                    type={field.type === "compose" ? "text" : (field.type ?? "text")}
                    {...registerResult}
                    onChange={(event) => {
                      clearProblem()
                      void registerResult.onChange(event)
                    }}
                    min={min ?? undefined}
                    step={field.type === "number" ? (field.step ?? "any") : undefined}
                    inputMode={field.type === "number" ? "decimal" : undefined}
                    onKeyDown={
                      field.type === "number" && min !== null && min >= 0
                        ? (event) => {
                            // A minus sign, or an exponent that can carry one,
                            // cannot make a valid figure in a field that starts at 0.
                            if (["-", "+", "e", "E"].includes(event.key)) event.preventDefault()
                          }
                        : undefined
                    }
                    placeholder={field.placeholder}
                    value={field.value}
                    list={field.suggestions ? `${field.name}-suggestions` : undefined}
                    className={`${commonClassName} ${
                      field.disabled || field.readOnly
                        ? "cursor-not-allowed bg-muted text-muted-foreground"
                        : ""
                    }`}
                    readOnly={field.readOnly}
                  />
                )}
                {field.suggestions && !composes ? (
                  <datalist id={`${field.name}-suggestions`}>
                    {field.suggestions.map((suggestion) => (
                      <option key={suggestion} value={suggestion} />
                    ))}
                  </datalist>
                ) : null}
                {problem ? (
                  <p id={`${field.name}-problem`} className="text-xs font-medium text-destructive">
                    {problem}
                  </p>
                ) : field.hint ? (
                  <p id={`${field.name}-hint`} className="text-xs text-muted-foreground">
                    {field.hint}
                  </p>
                ) : null}
              </div>
              </React.Fragment>
            )
          })}
          {children ? <div className="md:col-span-2">{children}</div> : null}
          <div className="flex items-center justify-end gap-3 md:col-span-2">
            <Button
              type="button"
              variant="outline"
              className="rounded-2xl"
              onClick={() => {
                setProblems({})
                setSearches({})
                setChosen({})
                onReset()
              }}
            >
              Reset
            </Button>
            <Button type="button" variant="outline" className="rounded-2xl" onClick={close}>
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
