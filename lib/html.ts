const MARKS: [string, string][] = [["&", "&amp;"], ["<", "&lt;"], [">", "&gt;"], ['"', "&quot;"], ["'", "&#39;"]]

/** Text made safe to place inside HTML */
export const escapeHtml = (text: string) => MARKS.reduce((t, [mark, code]) => t.replaceAll(mark, code), text)

/**
 * Puts values into a fixed piece of HTML. {{name}} is always escaped; {{{name}}} is for HTML this function
 * already made (a list of rows, for example). A name with no value is an error, not an empty space.
 */
export function fillHtml(html: string, values: Record<string, string>) {
  const given = new Map(Object.entries(values))
  return html.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_all, made: string | undefined, plain: string | undefined) => {
    const value = given.get(made ?? plain ?? "")
    if (value === undefined) throw new Error(`No value for ${made ?? plain ?? ""}`)
    return made === undefined ? escapeHtml(value) : value
  })
}
