import { syntaxMask, matchingBrace } from "./css-syntax.js"

/** Retain escaped and non-ASCII page names. */
const ident = String.raw`(?:[-\w\u0080-\uFFFF]|\\(?:[0-9a-fA-F]{1,6}\s?|[^\r\n\f]))+`
const selectorPattern = new RegExp(String.raw`(?:^|,)\s*(${ident})?((?::(?:first|left|right|blank))*)\s*(?=,|$)`, "gi")

export const pageName = (value: string) => value.replace(/\\([0-9a-fA-F]{1,6}\s?|[^\r\n\f])/g, (_, escape: string) => {
  const hex = /^[0-9a-fA-F]/.test(escape)
  const code = hex ? parseInt(escape.trim(), 16) : 0
  return hex ? String.fromCodePoint(code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? 0xfffd : code) : escape
})

export const pageSelectors = (selector: string) => {
  if (selector.replace(selectorPattern, "").trim()) return []
  const matches = [...selector.matchAll(selectorPattern)]
  if (matches.some(match => match[1] && (!CSS.supports("page", match[1]) ||
    /^(auto|initial|inherit|unset|revert|revert-layer|default)$/i.test(pageName(match[1]))))) return []
  return matches.map(match => {
    const pseudos = match[2]!.toLowerCase().split(":").filter(Boolean)
    return { name: pageName(match[1] ?? ""), pseudos,
      specificity: [match[1] ? 1 : 0,
        pseudos.filter(value => value === "first" || value === "blank").length,
        pseudos.filter(value => value === "left" || value === "right").length] }
  })
}

export const compareSpecificity = (a: number[], b: number[]) => {
  for (let index = 0; index < a.length; index++) {
    const difference = a[index]! - b[index]!
    if (difference) return difference
  }
  return 0
}

export const cascadeDeclarations = (target: CSSStyleDeclaration, source: CSSStyleDeclaration) => {
  for (const property of source) {
    const priority = source.getPropertyPriority(property)
    if (target.getPropertyPriority(property) && !priority) continue
    target.setProperty(property, source.getPropertyValue(property), priority)
  }
}

/** Preserve selectors that Chromium drops (notably :blank and selector lists). */
export const normalizePageSelectors = (css: string, preserveSelectorLists = false) => {
  const masked = syntaxMask(css)
  const definitions = new Map<string, { selector: string; footnotes: string[] }>()
  const replacements: Array<{ start: number; end: number; css: string }> = []
  for (const match of masked.matchAll(/@page\b((?:\\.|[^{}])*)\{/gi)) {
    const opening = match.index + match[0].length - 1
    const closing = matchingBrace(masked, opening)
    if (closing < 0) continue
    const selector = masked.slice(match.index + 5, opening)
    const selectors = pageSelectors(selector)
    if (!selectors.length) continue
    let body = css.slice(opening + 1, closing)
    const bodyMask = syntaxMask(body)
    const footnotes: string[] = []
    const areas = [...bodyMask.matchAll(/@footnote\s*\{/gi)].map(match => {
      const opening = match.index + match[0].length - 1
      return { start: match.index, opening, end: matchingBrace(bodyMask, opening) }
    }).filter(area => area.end >= 0)
    for (const area of areas) footnotes.push(body.slice(area.opening + 1, area.end))
    for (const area of areas.reverse()) body = body.slice(0, area.start) + body.slice(area.end + 1)
    const outputSelectors = preserveSelectorLists ? [selector.trim()] : selectors.map(item => `${CSS.escape(item.name)}${item.pseudos.map(pseudo => `:${pseudo}`).join("")}`)
    replacements.push({ start: match.index, end: closing + 1, css: outputSelectors.map(selector => {
      const name = `pageweft-rule-${definitions.size}`
      definitions.set(name, { selector, footnotes })
      return `@page ${name} { ${body} }`
    }).join("\n") })
  }
  for (const item of replacements.reverse()) css = css.slice(0, item.start) + item.css + css.slice(item.end)
  return { css, definitions }
}
