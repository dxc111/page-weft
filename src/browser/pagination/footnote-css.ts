// TypeScript source; bundled for the browser runtime.
const customProperties = Object.freeze({
  "float": "--h2p-footnote-float",
  "footnote-display": "--h2p-footnote-display",
  "footnote-policy": "--h2p-footnote-policy"
})
type FootnoteProperty = keyof typeof customProperties
type SourceRange = Readonly<{ start: number; end: number }>

const syntaxMask = (css: string) => {
  const masked = css.split("")
  let quote: string | undefined
  let comment = false
  for (let index = 0; index < css.length; index += 1) {
    const character = css[index]
    const next = css[index + 1]
    if (comment) {
      masked[index] = " "
      if (character === "*" && next === "/") {
        masked[index + 1] = " "
        comment = false
        index += 1
      }
    } else if (quote) {
      masked[index] = " "
      if (character === "\\") {
        if (index + 1 < css.length) masked[++index] = " "
      } else if (character === quote) quote = undefined
    } else if (character === "/" && next === "*") {
      masked[index] = masked[index + 1] = " "
      comment = true
      index += 1
    } else if (character === '"' || character === "'") {
      masked[index] = " "
      quote = character
    }
  }
  return masked.join("")
}

const matchingBrace = (masked: string, opening: number) => {
  let depth = 1
  for (let index = opening + 1; index < masked.length; index += 1) {
    if (masked[index] === "{") depth += 1
    if (masked[index] === "}") depth -= 1
    if (depth === 0) return index
  }
  return -1
}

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
  const masked = syntaxMask(css)
  const ranges: SourceRange[] = []
  const declarations: string[] = []
  const pattern = /@footnote\s*\{/gim
  let match: RegExpExecArray | null
  while ((match = pattern.exec(masked))) {
    const current = match
    if (ranges.some(({ start, end }) => current.index > start && current.index < end)) continue
    const opening = masked.indexOf("{", current.index)
    const closing = matchingBrace(masked, opening)
    if (closing < 0) continue
    ranges.push({ start: current.index, end: closing + 1 })
    declarations.push(withoutAreaFloat(css.slice(opening + 1, closing)))
    pattern.lastIndex = closing + 1
  }
  let translated = css
  for (const { start, end } of ranges.reverse()) {
    const whitespace = translated.slice(start, end).replace(/[^\n]/g, " ")
    translated = `${translated.slice(0, start)}${whitespace}${translated.slice(end)}`
  }
  return { css: translated, areaCss: declarations.filter(Boolean).join("\n") }
}

const appendCustomProperty = (css: string, property: FootnoteProperty, values: string) => {
  const masked = syntaxMask(css)
  const pattern = new RegExp(
    `(^|[;{])(\\s*)${property}\\s*:\\s*(${values})(\\s*!important)?(?=\\s*[;}])`,
    "gim"
  )
  const matches = [...masked.matchAll(pattern)]
  let translated = css
  for (const match of matches.reverse()) {
    const end = (match.index ?? 0) + match[0].length
    const declaration = `; ${customProperties[property]}: ${match[3]?.toLowerCase() ?? ""}${match[4] ?? ""}`
    translated = `${translated.slice(0, end)}${declaration}${translated.slice(end)}`
  }
  return { css: translated, count: matches.length }
}

export const translateFootnoteCss = (sourceCss: string) => {
  const area = extractAreaRules(sourceCss)
  const floated = appendCustomProperty(area.css, "float", "footnote")
  const displayed = appendCustomProperty(floated.css, "footnote-display", "block|inline|compact")
  const policy = appendCustomProperty(displayed.css, "footnote-policy", "auto|line|block")
  return { css: policy.css, areaCss: area.areaCss, found: floated.count > 0 }
}
