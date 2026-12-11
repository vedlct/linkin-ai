import $ from "jquery"
import { useEffect, useRef } from "react"
import attachSelect2 from "select2"
import type { ReferenceOption } from "@/services/linkin-api"
import "select2/dist/css/select2.css"
import "./style-select2.css"

export const NEW_STYLE_PREFIX = "new:"

export function StyleSelect2({
  styles,
  selected,
  onChange,
  disabled,
}: {
  styles: ReferenceOption[]
  selected: string[]
  onChange: (values: string[]) => void
  disabled: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  const control = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    const element = control.current
    if (!element || !container.current) return
    // The CommonJS build registers Select2 on the jQuery instance passed to it.
    if (!$.fn.select2) {
      const install = attachSelect2 as unknown as (root: Window, jquery: typeof $) => void
      install(window, $)
    }

    const codes = new Set(styles.map((style) => style.code?.trim().toUpperCase()))
    element.replaceChildren(...styles.map((style) => {
      const label = [...new Set([style.code, style.name].filter(Boolean))].join(" · ") || String(style.id)
      return new Option(label, String(style.id))
    }))

    const select = $(element).select2({
      width: "100%",
      dropdownParent: $(container.current),
      placeholder: "Search or add a style",
      tags: true,
      closeOnSelect: false,
      createTag: ({ term }) => {
        const code = term.trim().toUpperCase()
        if (!code || [...code].length > 60 || codes.has(code)) return null
        return { id: `${NEW_STYLE_PREFIX}${code}`, text: code }
      },
      insertTag: (results, tag) => results.push(tag),
      templateResult: (option) => String(option.id).startsWith(NEW_STYLE_PREFIX)
        ? `Add new style “${option.text}”`
        : option.text,
    })

    container.current.querySelector(".select2-search__field")?.setAttribute("aria-label", "Search or add a style")
    const update = () => {
      const values = select.val()
      onChange(Array.isArray(values) ? values.map(String) : [])
    }
    select.on("change.stylePicker", update)
    return () => {
      select.off("change.stylePicker", update)
      select.select2("destroy")
    }
  }, [styles, onChange])

  useEffect(() => {
    const element = control.current
    if (!element) return
    const available = new Set(Array.from(element.options, (option) => option.value))
    for (const value of selected) {
      if (!available.has(value) && value.startsWith(NEW_STYLE_PREFIX)) {
        element.add(new Option(value.slice(NEW_STYLE_PREFIX.length), value))
      }
    }
    $(element).val(selected).trigger("change.select2")
  }, [selected, styles])

  return (
    <div ref={container} className="style-select2">
      <select ref={control} id="consumption-styles" aria-label="Style" multiple disabled={disabled} />
    </div>
  )
}
