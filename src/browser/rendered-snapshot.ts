import { normalizePageSelectors } from "./pagination/page-selectors.js"
import { restoreFootnoteCss, translateFootnoteCss } from "./pagination/footnote-css.js"
import { syntaxMask } from "./pagination/css-syntax.js"

const areaSelector = ".h2p-preparation-footnote-area"
const importSelector = ".h2p-preparation-unresolved-import"
type StyleState = { pages: Array<[string, { selector: string; footnotes: string[] }]>; text?: string }
const preparedPages = new WeakMap<CSSRule, { alias: string; selector: string; footnotes: string[] }>()

export const bindPreparedStyle = (sheet: CSSStyleSheet, state: StyleState) => {
  const pages = new Map(state.pages)
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule.type === CSSRule.PAGE_RULE) {
        const page = rule as CSSPageRule
        const alias = page.selectorText, definition = pages.get(alias)
        if (definition) {
          preparedPages.set(rule, { alias, ...definition })
          // Unsupported selectors keep their alias until snapshot capture.
          try { page.selectorText = definition.selector } catch { /* Native CSSOM rejects some page selectors. */ }
        }
      } else if ("cssRules" in rule) visit((rule as CSSGroupingRule).cssRules)
    }
  }
  visit(sheet.cssRules)
}

export const prepareStyle = (css: string, constructed = false) => {
  const footnotes = translateFootnoteCss(css)
  const normalized = normalizePageSelectors(footnotes.css, true)
  return { css: normalized.css + (footnotes.areaCss ? `\n${areaSelector}{${footnotes.areaCss}}` : "") +
    (constructed && /@import\b/i.test(syntaxMask(css)) ? `\n${importSelector}{}` : ""),
    state: { pages: [...normalized.definitions] } satisfies StyleState }
}

export const hasUnresolvedImport = (sheet: CSSStyleSheet) => [...sheet.cssRules]
  .some(rule => rule.type === CSSRule.STYLE_RULE && (rule as CSSStyleRule).selectorText === importSelector)

/** Normalize extensions before source scripts can edit native CSSOM rules. */
export const prepareStyleDocument = (html: string) => {
  const doc = new DOMParser().parseFromString(html, "text/html")
  for (const style of doc.querySelectorAll("style")) {
    const prepared = prepareStyle(style.textContent ?? "")
    style.textContent = prepared.css
    style.dataset.h2pPreparedStyle = JSON.stringify({ ...prepared.state, text: prepared.css })
  }
  return `<!doctype html>${doc.documentElement.outerHTML}`
}

export const captureStyle = (sheet: CSSStyleSheet, state?: StyleState): string => {
  const serialize = (rule: CSSRule): string => {
    if (rule.type === CSSRule.PAGE_RULE) {
      const page = rule as CSSPageRule
      const definition = preparedPages.get(rule)
      if (definition) {
        const selector = page.selectorText === definition.alias ? definition.selector : page.selectorText
        return `@page ${selector}{${page.style.cssText}${[...(page.cssRules ?? [])].map(serialize).join("\n")}${definition.footnotes.map(css => `@footnote{${css}}`).join("\n")}}`
      }
    }
    if (state && rule.type === CSSRule.STYLE_RULE && (rule as CSSStyleRule).selectorText === areaSelector) return `@footnote{${(rule as CSSStyleRule).style.cssText}}`
    if (rule.type === CSSRule.STYLE_RULE && (rule as CSSStyleRule).selectorText === importSelector) return ""
    if ("cssRules" in rule && rule.type !== CSSRule.PAGE_RULE && rule.type !== CSSRule.STYLE_RULE) {
      return rule.cssText.slice(0, syntaxMask(rule.cssText).indexOf("{") + 1) + [...(rule as CSSGroupingRule).cssRules].map(serialize).join("\n") + "}"
    }
    return rule.cssText
  }
  const css = [...sheet.cssRules].map(serialize).join("\n")
  return state ? restoreFootnoteCss(css) : css
}

export const captureRenderedStyles = (source: Node, clone: Node) => {
  const styles = (node: Node): HTMLStyleElement[] => [
    ...(node.nodeType === 1 && (node as Element).tagName === "STYLE" ? [node as HTMLStyleElement] : []),
    ...("querySelectorAll" in node ? (node as ParentNode).querySelectorAll<HTMLStyleElement>("style") : [])
  ]
  const copies = styles(clone)
  styles(source).forEach((style, index) => {
    const copy = copies[index]!
    if (!style.sheet) return
    copy.media = style.sheet.media.mediaText
    const state = style.dataset.h2pPreparedStyle ? JSON.parse(style.dataset.h2pPreparedStyle) as StyleState : undefined
    if (style.sheet.disabled) copy.textContent = ""
    else if (state?.text === style.textContent) copy.textContent = captureStyle(style.sheet, state)
    else {
      const projection = new CSSStyleSheet()
      projection.replaceSync(style.textContent ?? "")
      if (state) bindPreparedStyle(projection, state)
      const current = captureStyle(style.sheet, state)
      // Distinguish CSSOM edits from appended source text before restoring extensions.
      if (current !== captureStyle(projection, state)) copy.textContent = current
      else if (state) {
        const prepared = prepareStyle(style.textContent ?? "", true)
        const previous = new Map(state.pages)
        prepared.state.pages = prepared.state.pages.map(([alias, definition]) => {
          const original = previous.get(definition.selector)
          return [alias, original ? { selector: original.selector, footnotes: [...original.footnotes, ...definition.footnotes] } : definition]
        })
        projection.replaceSync(prepared.css)
        bindPreparedStyle(projection, prepared.state)
        copy.textContent = captureStyle(projection, prepared.state)
        if (hasUnresolvedImport(projection)) copy.dataset.h2pUnresolvedImport = ""
      }
    }
    copy.removeAttribute("data-h2p-prepared-style")
  })
}

export const cloneRenderedTree = <T extends Node>(source: T): T => {
  const clone = source.cloneNode(true) as T
  const elements = (node: Node): Element[] => [
    ...(node.nodeType === 1 ? [node as Element] : []),
    ...("querySelectorAll" in node ? (node as ParentNode).querySelectorAll("*") : [])
  ]
  const originals = elements(source)
  const copies = elements(clone)
  let result: Node = clone
  originals.forEach((element, index) => {
    const copy = copies[index]!
    if (element.tagName === "CANVAS") {
      const canvas = element as HTMLCanvasElement
      const image = element.ownerDocument.createElement("img")
      for (const attribute of copy.attributes) image.setAttribute(attribute.name, attribute.value)
      // Reading a tainted canvas must fail explicitly rather than produce a blank export.
      image.src = canvas.toDataURL("image/png")
      image.dataset.pageweftCanvas = ""
      const style = element.ownerDocument.defaultView?.getComputedStyle(element)
      image.style.width = style?.width && style.width !== "auto" ? style.width : `${canvas.width}px`
      image.style.height = style?.height && style.height !== "auto" ? style.height : `${canvas.height}px`
      image.alt = element.getAttribute("aria-label") ?? element.textContent ?? ""
      if (copy.isSameNode(clone)) result = image
      else copy.replaceWith(image)
    } else if (element.tagName === "INPUT") {
      const input = element as HTMLInputElement
      if (input.type !== "file" && input.type !== "password") copy.setAttribute("value", input.value)
      if (input.checked) copy.setAttribute("checked", "")
      else copy.removeAttribute("checked")
    } else if (element.tagName === "TEXTAREA") {
      copy.textContent = (element as HTMLTextAreaElement).value
    } else if (element.tagName === "OPTION") {
      if ((element as HTMLOptionElement).selected) copy.setAttribute("selected", "")
      else copy.removeAttribute("selected")
    }
  })
  captureRenderedStyles(source, result)
  return result as T
}
