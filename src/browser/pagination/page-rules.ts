// TypeScript source; bundled for the browser runtime.
import type { RenderRequest } from "../../contract.js"

type PaperSize = readonly [number, number]
const fallbackSizes = {
  A4: [210, 297],
  A5: [148, 210],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6]
} as const satisfies Record<RenderRequest["format"], PaperSize>

const seriesSize = (name: string): PaperSize | null => {
  const match = /^(A|B|C|JIS-B)(\d|10)$/i.exec(name)
  const family = match?.[1]?.toUpperCase()
  const level = match?.[2]
  if (!family || !level) return null
  const start = ({
    A: [841, 1189],
    B: [1000, 1414],
    C: [917, 1297],
    "JIS-B": [1030, 1456]
  } satisfies Record<string, PaperSize>)[family]
  if (!start) return null
  let result: PaperSize = start
  for (let index = 0; index < Number(level); index += 1) {
    result = [Math.floor(result[1] / 2), result[0]]
  }
  return result
}

const namedSize = (name: string): PaperSize | null => {
  const series = seriesSize(name)
  if (series) return series
  return ({
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    ledger: [279.4, 431.8],
    tabloid: [279.4, 431.8]
  } satisfies Record<string, PaperSize>)[name.toLowerCase()] ?? null
}

const simpleLengthMm = (value: string): number | null => {
  const match = /^([+]?(?:\d+|\d*\.\d+))(mm|cm|in|pt|pc|px|q)$/i.exec(value.trim())
  if (!match) return null
  const number = Number(match[1])
  const unit = match[2]?.toLowerCase()
  if (!unit) return null
  const factor = ({
    mm: 1,
    cm: 10,
    in: 25.4,
    pt: 25.4 / 72,
    pc: 25.4 / 6,
    px: 25.4 / 96,
    q: 0.25
  } satisfies Record<string, number>)[unit]
  return factor === undefined ? null : number * factor
}

const parseSize = (value: string, fallback: PaperSize): PaperSize => {
  if (!value || value.trim() === "auto") return fallback
  const orientation = /\blandscape\b/i.test(value) ? "landscape" : "portrait"
  const name = /\b(?:A|B|C)\d{1,2}\b|\bJIS-B\d{1,2}\b|\b(?:letter|legal|ledger|tabloid)\b/i.exec(value)?.[0]
  let size = name ? namedSize(name) : null
  if (!size) {
    const lengths = value.split(/\s+/).map(simpleLengthMm).filter((item) => item !== null)
    if (lengths.length >= 2) return [lengths[0]!, lengths[1]!]
    if (lengths.length === 1) return [lengths[0]!, lengths[0]!]
  }
  if (!size) size = fallback
  const [short, long] = size[0] <= size[1] ? size : [size[1], size[0]]
  return orientation === "landscape" ? [long, short] : [short, long]
}

const activePageRules = (sheet: CSSStyleSheet | null): CSSPageRule[] => {
  const found: CSSPageRule[] = []
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        if (matchMedia(rule.conditionText).matches) visit(rule.cssRules)
      } else if (rule instanceof CSSSupportsRule) {
        if (CSS.supports(rule.conditionText)) visit(rule.cssRules)
      } else if (rule instanceof CSSPageRule) {
        found.push(rule)
      } else if ("cssRules" in rule) {
        visit((rule as CSSGroupingRule).cssRules)
      }
    }
  }
  if (sheet?.cssRules) visit(sheet.cssRules)
  return found
}

const marginsFrom = (
  rules: ReadonlyArray<CSSPageRule>,
  width: number,
  height: number,
  fallback: number
) => {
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
  const pxToMm = (value: string) => Number.parseFloat(value) * 25.4 / 96
  const margins = {
    top: pxToMm(computed.marginTop),
    right: pxToMm(computed.marginRight),
    bottom: pxToMm(computed.marginBottom),
    left: pxToMm(computed.marginLeft)
  }
  page.remove()
  return margins
}

export const resolvePageGeometry = (request: RenderRequest, sheet: CSSStyleSheet | null) => {
  const fallback = fallbackSizes[request.format]
  const oriented: PaperSize = request.landscape ? [fallback[1], fallback[0]] : fallback
  const rules = activePageRules(sheet)
  const baseRules = rules.filter((rule) => !rule.selectorText?.trim())
  const firstRules = rules.filter((rule) => rule.selectorText?.trim() === ":first")
  const sizeValue = baseRules.reduce((value, rule) => rule.style.getPropertyValue("size") || value, "")
  const [width, height] = parseSize(sizeValue, oriented)
  const margins = marginsFrom(baseRules, width, height, request.marginMm)
  const firstPageMargins = firstRules.length > 0
    ? marginsFrom([...baseRules, ...firstRules], width, height, request.marginMm)
    : undefined
  return { width, height, margins, ...(firstPageMargins ? { firstPageMargins } : {}) }
}
