// TypeScript source; bundled for the browser runtime.
import type { RenderRequest } from "../../contract.js"
import { PageweftError } from "../../errors.js"
import { cascadeDeclarations, compareSpecificity, pageSelectors } from "./page-selectors.js"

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

const marginsFrom = (style: CSSStyleDeclaration, width: number, height: number, fallback: number) => {
  const page = document.createElement("div")
  const probe = document.createElement("div")
  page.style.cssText = `all:initial;position:absolute;left:-200000px;width:${width}mm;height:${height}mm`
  probe.style.cssText = `all:initial;position:absolute;width:0;height:0;${style.font ? `font:${style.font};` : ""}`
  page.append(probe)
  document.body.append(page)
  for (const side of ["top", "right", "bottom", "left"]) {
    const value = style.getPropertyValue(`margin-${side}`)
    probe.style.setProperty(side, !value ? `${fallback}mm` : value === "auto" ? "0px" : value)
  }
  const computed = getComputedStyle(probe)
  const pxToMm = (value: string) => Number.parseFloat(value) * 25.4 / 96
  const margins = {
    top: pxToMm(computed.top),
    right: pxToMm(computed.right),
    bottom: pxToMm(computed.bottom),
    left: pxToMm(computed.left)
  }
  page.remove()
  return margins
}

export const createPageRules = (request: RenderRequest, sheet: CSSStyleSheet | null,
  definitions: ReadonlyMap<string, { selector: string; footnotes: string[] }>) => {
  const fallback = fallbackSizes[request.format]
  const oriented: PaperSize = request.landscape ? [fallback[1], fallback[0]] : fallback
  const rules = activePageRules(sheet).flatMap(rule => {
    const definition = definitions.get(rule.selectorText)
    return pageSelectors(definition?.selector ?? rule.selectorText).map(selector => ({ rule, ...selector,
      footnotes: definition?.footnotes ?? [] }))
  })
  const cache = new Map<string, { width: number; height: number; margins: ReturnType<typeof marginsFrom>;
    printName: string; css: string; background: string; footnoteCss: string }>()
  let prefix = "pageweft-sheet"
  while (rules.some(rule => rule.name.startsWith(prefix))) prefix += "-"
  function resolve(name: string, page: number, blank: boolean) {
    const matching = rules.filter(rule => (!rule.name || rule.name === name) && rule.pseudos.every(pseudo =>
      pseudo === "first" ? page === 1 : pseudo === "blank" ? blank : pseudo === "right" ? page % 2 === 1 : page % 2 === 0))
      .sort((a, b) => compareSpecificity(a.specificity, b.specificity))
    const merged = new CSSStyleSheet()
    merged.insertRule("@page {}")
    const target = merged.cssRules[0] as CSSPageRule
    const boxes = new Map<string, CSSStyleDeclaration>()
    const footnotes = document.createElement("div").style
    const background = document.createElement("div").style
    background.background = "white"
    for (const { rule, footnotes: areas } of matching) {
      cascadeDeclarations(target.style, rule.style)
      for (const css of areas) {
        const area = document.createElement("div").style
        area.cssText = css
        cascadeDeclarations(footnotes, area)
      }
      // Chromium before native margin boxes exposes only CSSPageRule.style.
      for (const child of rule.cssRules ?? []) {
        if (!("style" in child) || !("name" in child)) continue
        const margin = child as CSSRule & { name: string; style: CSSStyleDeclaration }
        const box = boxes.get(margin.name) ?? document.createElement("div").style
        cascadeDeclarations(box, margin.style)
        boxes.set(margin.name, box)
      }
    }
    const [width, height] = parseSize(target.style.getPropertyValue("size"), oriented)
    const margins = marginsFrom(target.style, width, height, request.marginMm)
    target.style.setProperty("size", `${width}mm ${height}mm`, "important")
    target.style.setProperty("margin", `${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm`, "important")
    for (const property of target.style) {
      if (property.startsWith("background")) background.setProperty(property, target.style.getPropertyValue(property))
    }
    return { width, height, margins, printName: `${prefix}-${cache.size}`,
      css: `${target.style.cssText} ${[...boxes].map(([name, style]) => `@${name} { ${style.cssText} }`).join("\n")}`,
      background: background.background, footnoteCss: footnotes.cssText }
  }
  const forPage = (name: string, page: number, blank = false) => {
    const key = JSON.stringify([name, page === 1, page % 2, blank])
    if (!cache.has(key)) {
      const result = resolve(name, page, blank)
      const { width, height, margins } = result
      if (![width, height, ...Object.values(margins)].every(Number.isFinite) ||
          width <= 0 || height <= 0 || width <= margins.left + margins.right || height <= margins.top + margins.bottom) {
        throw new PageweftError("INPUT_INVALID", "layout", `@page ${name || "(默认)"} 没有有效的正文区域；请检查纸张尺寸和边距`)
      }
      cache.set(key, result)
    }
    return cache.get(key)!
  }
  const baseRules = rules.filter(rule => !rule.name && rule.pseudos.length === 0)
  const style = document.createElement("div").style
  for (const { rule } of baseRules) cascadeDeclarations(style, rule.style)
  const [width, height] = parseSize(style.getPropertyValue("size"), oriented)
  const margins = marginsFrom(style, width, height, request.marginMm)
  const firstPageMargins = rules.some(rule => !rule.name && rule.pseudos.includes("first"))
    // Legacy metadata is not an actual page: a named first page may override these margins.
    ? resolve("", 1, false).margins : undefined
  return { geometry: { width, height, margins, ...(firstPageMargins ? { firstPageMargins } : {}) }, forPage,
    printCss: () => {
      // Print only resolved rules; the normalization placeholders must not enter native pagination.
      const remove = (parent: CSSStyleSheet | CSSGroupingRule) => {
        for (let index = parent.cssRules.length - 1; index >= 0; index--) {
          const rule = parent.cssRules[index]!
          if (rule instanceof CSSPageRule) parent.deleteRule(index)
          else if ("cssRules" in rule) remove(rule as CSSGroupingRule)
        }
      }
      if (sheet) remove(sheet)
      return [...cache.values()].map(value => `@page ${value.printName} { ${value.css} }`).join("\n")
    } }
}

export type PageRules = ReturnType<typeof createPageRules>

// Keep the existing style installer working until it adopts per-page resolution.
export const resolvePageGeometry = (request: RenderRequest, sheet: CSSStyleSheet | null) =>
  createPageRules(request, sheet, new Map()).geometry
