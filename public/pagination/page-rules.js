const fallbackSizes = {
  A4: [210, 297],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6]
}

const seriesSize = (name) => {
  const match = /^(A|B|C|JIS-B)(\d|10)$/i.exec(name)
  if (!match) return null
  const start = {
    A: [841, 1189],
    B: [1000, 1414],
    C: [917, 1297],
    "JIS-B": [1030, 1456]
  }[match[1].toUpperCase()]
  if (!start) return null
  const result = [...start]
  for (let index = 0; index < Number(match[2]); index += 1) {
    result.splice(0, 2, Math.floor(result[1] / 2), result[0])
  }
  return result
}

const namedSize = (name) => {
  const series = seriesSize(name)
  if (series) return series
  return {
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    ledger: [279.4, 431.8],
    tabloid: [279.4, 431.8]
  }[name.toLowerCase()] ?? null
}

const simpleLengthMm = (value) => {
  const match = /^([+]?(?:\d+|\d*\.\d+))(mm|cm|in|pt|pc|px|q)$/i.exec(value.trim())
  if (!match) return null
  const number = Number(match[1])
  return number * {
    mm: 1,
    cm: 10,
    in: 25.4,
    pt: 25.4 / 72,
    pc: 25.4 / 6,
    px: 25.4 / 96,
    q: 0.25
  }[match[2].toLowerCase()]
}

const parseSize = (value, fallback) => {
  if (!value || value.trim() === "auto") return fallback
  const orientation = /\blandscape\b/i.test(value) ? "landscape" : "portrait"
  const name = /\b(?:A|B|C)\d{1,2}\b|\bJIS-B\d{1,2}\b|\b(?:letter|legal|ledger|tabloid)\b/i.exec(value)?.[0]
  let size = name ? namedSize(name) : null
  if (!size) {
    const lengths = value.split(/\s+/).map(simpleLengthMm).filter((item) => item !== null)
    if (lengths.length >= 2) return [lengths[0], lengths[1]]
    if (lengths.length === 1) return [lengths[0], lengths[0]]
  }
  if (!size) size = fallback
  const [short, long] = size[0] <= size[1] ? size : [size[1], size[0]]
  return orientation === "landscape" ? [long, short] : [short, long]
}

const activePageRules = (sheet) => {
  const found = []
  const visit = (rules) => {
    for (const rule of rules) {
      if (rule.constructor.name === "CSSMediaRule") {
        if (matchMedia(rule.conditionText).matches) visit(rule.cssRules)
      } else if (rule.constructor.name === "CSSSupportsRule") {
        if (CSS.supports(rule.conditionText)) visit(rule.cssRules)
      } else if (rule.constructor.name === "CSSPageRule" && !rule.selectorText?.trim()) {
        found.push(rule)
      } else if (rule.cssRules) {
        visit(rule.cssRules)
      }
    }
  }
  if (sheet?.cssRules) visit(sheet.cssRules)
  return found
}

const marginsFrom = (rules, width, height, fallback) => {
  const page = document.createElement("div")
  const probe = document.createElement("div")
  page.style.cssText = `all:initial;position:absolute;left:-200000px;width:${width}mm;height:${height}mm`
  probe.style.cssText = `all:initial;display:block;width:0;height:0;margin:${fallback}mm`
  page.append(probe)
  document.body.append(page)
  for (const rule of rules) {
    const style = rule.style
    if (style.margin) probe.style.margin = style.margin
    for (const side of ["top", "right", "bottom", "left"]) {
      const value = style.getPropertyValue(`margin-${side}`)
      if (value) probe.style.setProperty(`margin-${side}`, value, style.getPropertyPriority(`margin-${side}`))
    }
  }
  const computed = getComputedStyle(probe)
  const pxToMm = (value) => Number.parseFloat(value) * 25.4 / 96
  const margins = {
    top: pxToMm(computed.marginTop),
    right: pxToMm(computed.marginRight),
    bottom: pxToMm(computed.marginBottom),
    left: pxToMm(computed.marginLeft)
  }
  page.remove()
  return margins
}

export const resolvePageGeometry = (request, sheet) => {
  const fallback = fallbackSizes[request.format]
  const oriented = request.landscape ? [fallback[1], fallback[0]] : fallback
  const rules = activePageRules(sheet)
  const sizeValue = rules.reduce((value, rule) => rule.style.size || value, "")
  const [width, height] = parseSize(sizeValue, oriented)
  return { width, height, margins: marginsFrom(rules, width, height, request.marginMm) }
}
