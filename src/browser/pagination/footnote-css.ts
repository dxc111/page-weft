import { syntaxMask, matchingBrace } from "./css-syntax.js"
// TypeScript source; bundled for the browser runtime.
const customProperties = Object.freeze({
  "float": "--h2p-footnote-float",
  "footnote-display": "--h2p-footnote-display",
  "footnote-policy": "--h2p-footnote-policy"
})
type FootnoteProperty = keyof typeof customProperties
type SourceRange = Readonly<{ start: number; end: number }>

const withoutAreaFloat = (declarations: string) => {
  const masked = syntaxMask(declarations)
  const matches = [...masked.matchAll(/(^|;)\s*float\s*:\s*bottom\s*;?/gim)]
  let result = declarations
  for (const match of matches.reverse()) {
    const start = match.index ?? 0
    result = `${result.slice(0, start)}${match[1] ?? ""}${result.slice(start + match[0].length)}`
  }
  return result.trim()
}

const extractAreaRules = (css: string) => {
  let masked = syntaxMask(css)
  const ranges: SourceRange[] = []
  const declarations: string[] = []
  const pages = [...masked.matchAll(/@page\b((?:\\.|[^{}])*)\{/gi)].map(match => {
    const start = match.index + match[0].length - 1
    return { start, end: matchingBrace(masked, start) }
  })
  const pattern = /@footnote\s*\{/gim
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const current = match
    if (ranges.some(({ start, end }) => current.index > start && current.index < end)) continue
    const opening = masked.indexOf("{", current.index)
    const closing = matchingBrace(masked, opening)
    if (closing < 0) continue
    const content = withoutAreaFloat(css.slice(opening + 1, closing))
    const inPage = pages.some(page => page.start < current.index && page.end > closing)
    // The page-rule resolver owns scoped areas, including named-page overrides.
    if (!inPage) {
      ranges.push({ start: current.index, end: closing + 1 })
      declarations.push(content)
    }
    pattern.lastIndex = closing + 1
  }
  let translated = css
  for (const { start, end } of ranges.reverse()) {
    const whitespace = translated.slice(start, end).replace(/[^\n]/g, " ")
    translated = `${translated.slice(0, start)}${whitespace}${translated.slice(end)}`
    masked = `${masked.slice(0, start)}${whitespace}${masked.slice(end)}`
  }
  return { css: translated, masked, areaCss: declarations.filter(Boolean).join("\n") }
}

const appendCustomProperty = (source: { css: string; masked: string }, property: FootnoteProperty, values: string) => {
  const pattern = new RegExp(
    `(^|[;{])(\\s*)${property}\\s*:\\s*(${values})(\\s*!important)?(?=\\s*[;}])`,
    "gim"
  )
  const matches = [...source.masked.matchAll(pattern)]
  let translated = source.css
  let masked = source.masked
  for (const match of matches.reverse()) {
    const end = (match.index ?? 0) + match[0].length
    const declaration = `; ${customProperties[property]}: ${match[3]?.toLowerCase() ?? ""}${match[4] ?? ""}`
    translated = `${translated.slice(0, end)}${declaration}${translated.slice(end)}`
    // Inserted declarations contain no strings or comments; retain the existing mask.
    masked = `${masked.slice(0, end)}${declaration}${masked.slice(end)}`
  }
  return { css: translated, masked, count: matches.length }
}

export const translateFootnoteCss = (sourceCss: string) => {
  const area = extractAreaRules(sourceCss)
  const floated = appendCustomProperty(area, "float", "footnote")
  const displayed = appendCustomProperty(floated, "footnote-display", "block|inline|compact")
  const policy = appendCustomProperty(displayed, "footnote-policy", "auto|line|block")
  return { css: policy.css, areaCss: area.areaCss, found: floated.count > 0 }
}

export const restoreFootnoteCss = (css: string) => {
  for (const [property, custom] of Object.entries(customProperties)) {
    const matches = [...syntaxMask(css).matchAll(new RegExp(`(^|[;{])(\\s*)${custom}(?=\\s*:)`, "g"))]
    for (const match of matches.reverse()) {
      const start = match.index + match[1]!.length + match[2]!.length
      css = css.slice(0, start) + property + css.slice(start + custom.length)
    }
  }
  return css
}
