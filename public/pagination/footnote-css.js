const customProperties = Object.freeze({
  "float": "--h2p-footnote-float",
  "footnote-display": "--h2p-footnote-display",
  "footnote-policy": "--h2p-footnote-policy"
})

const syntaxMask = (css) => {
  const masked = css.split("")
  let quote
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

const matchingBrace = (masked, opening) => {
  let depth = 1
  for (let index = opening + 1; index < masked.length; index += 1) {
    if (masked[index] === "{") depth += 1
    if (masked[index] === "}") depth -= 1
    if (depth === 0) return index
  }
  return -1
}

const withoutAreaFloat = (declarations) => {
  const masked = syntaxMask(declarations)
  const matches = [...masked.matchAll(/(^|;)\s*float\s*:\s*bottom\s*;?/gim)]
  let result = declarations
  for (const match of matches.reverse()) {
    result = `${result.slice(0, match.index)}${match[1]}${result.slice(match.index + match[0].length)}`
  }
  return result.trim()
}

const extractAreaRules = (css) => {
  const masked = syntaxMask(css)
  const ranges = []
  const declarations = []
  const pattern = /@footnote\s*\{/gim
  let match
  while ((match = pattern.exec(masked))) {
    if (ranges.some(({ start, end }) => match.index > start && match.index < end)) continue
    const opening = masked.indexOf("{", match.index)
    const closing = matchingBrace(masked, opening)
    if (closing < 0) continue
    ranges.push({ start: match.index, end: closing + 1 })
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

const appendCustomProperty = (css, property, values) => {
  const masked = syntaxMask(css)
  const pattern = new RegExp(
    `(^|[;{])(\\s*)${property}\\s*:\\s*(${values})(\\s*!important)?(?=\\s*[;}])`,
    "gim"
  )
  const matches = [...masked.matchAll(pattern)]
  let translated = css
  for (const match of matches.reverse()) {
    const end = match.index + match[0].length
    const declaration = `; ${customProperties[property]}: ${match[3].toLowerCase()}${match[4] ?? ""}`
    translated = `${translated.slice(0, end)}${declaration}${translated.slice(end)}`
  }
  return { css: translated, count: matches.length }
}

export const translateFootnoteCss = (sourceCss) => {
  const area = extractAreaRules(sourceCss)
  const floated = appendCustomProperty(area.css, "float", "footnote")
  const displayed = appendCustomProperty(floated.css, "footnote-display", "block|inline|compact")
  const policy = appendCustomProperty(displayed.css, "footnote-policy", "auto|line|block")
  return { css: policy.css, areaCss: area.areaCss, found: floated.count > 0 }
}
