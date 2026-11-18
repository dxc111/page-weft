import type { RenderRequest } from "../../contract.js"
import { prepareSections } from "./page-numbering.js"
import { sanitizeSnapshot } from "../sanitize-snapshot.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import { installStyles } from "./styles.js"
import { prepareFootnotes, translateFootnoteCss } from "./footnotes.js"
import { Annotations } from "./annotations.js"
import type { PaginationMetrics } from "./metrics.js"
import { warn, type RenderUpdates } from "../render-updates.js"
import type { PaginationDecision } from "../../pagination-report.js"
import { PageweftError } from "../../errors.js"
import { pageName } from "./page-selectors.js"
import { recordSourceBackgroundFailure, resetBackgroundResources, waitForBackgroundImages } from "../css-resources.js"
import { collectRemovedMedia } from "../media-diagnostics.js"

type ElementStyle = Readonly<{
  display: string
  transform: string
  boxDecorationBreak: string
  breakBefore: string
  breakAfter: string
  breakInside: string
  orphans: string
  widows: string
  pageStart: string
  pageEnd: string
  pageUsed: string
  inFlow: boolean
}>

export type Snapshot = Readonly<{
  styleOf: (element: LayoutElement) => ElementStyle
  needsVisualScan: (element: LayoutElement) => boolean
  hasForcedBreak: (element: LayoutElement) => boolean
  refOf: (element: LayoutElement) => string
}>

export const forcedBreak = (value: string) => ["always", "page", "left", "right", "recto", "verso"].includes(value)

export const hasBlockChildren = (element: HTMLElement, styleOf: (element: LayoutElement) => { display: string }) =>
  [...element.children].some((child) => {
  if (!isLayoutElement(child)) return false
  const display = styleOf(child).display
  return pageBox(display)
})

const usedPage = (element: Element): string => {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const value = getComputedStyle(node).page
    if (value && value.toLowerCase() !== "auto") return pageName(value)
  }
  return ""
}
const pageBox = (display: string) => ["block", "flow-root", "list-item", "table", "flex", "grid"].includes(display)

const indexSnapshot = (source: HTMLElement): Snapshot => {
  const styles = new WeakMap<LayoutElement, ElementStyle>()
  const visual = new WeakMap<LayoutElement, boolean>()
  const forced = new WeakSet<LayoutElement>()
  const refs = new WeakMap<LayoutElement, string>()
  let nextRef = 1
  const visit = (element: LayoutElement, parentName: string): boolean => {
    refs.set(element, `source-${nextRef++}`)
    const computed = getComputedStyle(element)
    const inFlow = !["absolute", "fixed"].includes(computed.position)
    const name = !inFlow || !pageBox(computed.display) || !computed.page || computed.page.toLowerCase() === "auto"
      ? parentName : pageName(computed.page)
    const style = {
      display: computed.display,
      transform: computed.transform,
      boxDecorationBreak: computed.boxDecorationBreak,
      breakBefore: computed.breakBefore,
      breakAfter: computed.breakAfter,
      breakInside: computed.breakInside,
      orphans: computed.orphans,
      widows: computed.widows,
      pageStart: name,
      pageEnd: name,
      pageUsed: name,
      inFlow
    }
    styles.set(element, style)
    let needsScan = style.transform !== "none"
    if (needsScan) element.dataset.h2pVisual = ""
    for (const child of element.children) {
      if (isLayoutElement(child)) {
        needsScan = visit(child, name) || needsScan
        const childStyle = styles.get(child)!
        if (childStyle.inFlow && childStyle.display !== "none" && (forced.has(child) ||
          forcedBreak(childStyle.breakBefore) || forcedBreak(childStyle.breakAfter))) forced.add(element)
      }
    }
    if (["block", "flow-root", "list-item"].includes(style.display)) {
      const children = [...element.children].filter(isLayoutElement).filter(child => {
        const display = styles.get(child)!.display
        return styles.get(child)!.inFlow && display !== "none" &&
          !(child.hasAttribute("data-h2p-anonymous-text") && !child.textContent?.trim())
      })
      const values = children.map(child => pageBox(styles.get(child)!.display)
        ? [styles.get(child)!.pageStart, styles.get(child)!.pageEnd] : [name, name])
      style.pageStart = values[0]?.[0] ?? name
      style.pageEnd = values.at(-1)?.[1] ?? name
      if (values.some((value, index) => index > 0 && value[0] !== values[index - 1]![1])) forced.add(element)
    }
    Object.freeze(style)
    visual.set(element, needsScan)
    return needsScan
  }
  visit(source, usedPage(source.parentElement!))
  return {
    styleOf: (element) => {
      if (!styles.has(element)) visit(element, usedPage(element.parentElement ?? element))
      return styles.get(element)!
    },
    needsVisualScan: (element) => visual.get(element) ?? true,
    hasForcedBreak: (element) => forced.has(element),
    refOf: (element) => refs.get(element) ?? "source-unknown"
  }
}

const sourceFrom = (html: string, request: RenderRequest, warnings: string[], events?: RenderUpdates) => {
  const parsed = new DOMParser().parseFromString(html, "text/html")
  if (parsed.querySelector("[data-h2p-unresolved-import]")) {
    const message = "@import 样式表未包含在输入快照中；请先内联导入的样式"
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", message)
    warn(warnings, events, "RESOURCE_STYLESHEET_FAILED", message)
  }
  const embeddedCss = [...parsed.querySelectorAll("style")].map((style) => {
    const css = style.textContent ?? ""
    return style.media ? `@media ${style.media} { ${css} }` : css
  }).join("\n")
  sanitizeSnapshot(parsed)
  if (parsed.querySelector('link[rel~="stylesheet"]')) {
    const message = "外部样式表未包含在输入快照中；请将样式表内容传入 css，并使用 baseUrl 解析资源"
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", message)
    warn(warnings, events, "RESOURCE_STYLESHEET_FAILED", message)
  }
  const sourceBase = parsed.querySelector("base[href]")?.getAttribute("href")
  if (sourceBase) {
    const base = document.createElement("base")
    base.href = new URL(sourceBase, document.baseURI).href
    document.querySelectorAll("base").forEach((node) => node.remove())
    document.head.prepend(base)
  }
  for (const [target, original] of [[document.documentElement, parsed.documentElement], [document.body, parsed.body]]) {
    for (const attribute of [...target!.attributes]) target!.removeAttribute(attribute.name)
    for (const attribute of original!.attributes) target!.setAttribute(attribute.name, attribute.value)
  }
  parsed.querySelectorAll("link, style").forEach((node) => node.remove())
  const source = document.createElement("main")
  source.className = "h2p-source"
  // The measurement wrapper is not an authored main element and must not choose a page type.
  source.style.setProperty("page", "auto", "important")
  source.innerHTML = parsed.body.innerHTML
  for (const node of [...source.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      const paragraph = document.createElement("p")
      paragraph.textContent = node.textContent
      node.replaceWith(paragraph)
    }
  }
  return { source, embeddedCss }
}

const preserveAnonymousText = (root: HTMLElement) => {
  const texts: Text[] = []
  for (const element of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
    if (!(element instanceof HTMLElement)) continue
    if (!hasBlockChildren(element, (child) => getComputedStyle(child))) continue
    for (const node of [...element.childNodes]) {
      if (node instanceof Text && node.data.length > 0) texts.push(node)
    }
  }
  // Capture authored display values before wrappers invalidate descendant styles.
  for (const node of texts) {
    const wrapper = document.createElement("span")
    wrapper.dataset.h2pAnonymousText = ""
    node.replaceWith(wrapper)
    wrapper.append(node)
  }
}

export const prepareLayoutSource = async (
  request: RenderRequest,
  input: Readonly<{ html: string; css: string }>,
  metrics: PaginationMetrics,
  warnings: string[],
  decisions: PaginationDecision[],
  customize?: (source: HTMLElement, css: string) => void,
  events?: RenderUpdates
) => {
  resetBackgroundResources()
  const prepared = sourceFrom(input.html, request, warnings, events)
  collectRemovedMedia(prepared.source, request, warnings, decisions, events)
  const sourceCss = `${prepared.embeddedCss}\n${input.css}`
  const translatedCss = translateFootnoteCss(sourceCss)
  const source = prepared.source
  const pageRules = installStyles(request, translatedCss.css, translatedCss.areaCss)
  const pageGeometry = pageRules.geometry
  if ([...document.styleSheets].some((sheet) => [...sheet.cssRules].some((rule) => rule.type === CSSRule.IMPORT_RULE))) {
    const message = "@import 样式表未包含在输入快照中；请先内联导入的样式"
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", message)
    warn(warnings, events, "RESOURCE_STYLESHEET_FAILED", message)
  }
  const output = document.createElement("div")
  output.className = "h2p-output"
  document.body.append(output, source)
  preserveAnonymousText(source)
  await document.fonts.ready
  const images = [...source.querySelectorAll<HTMLImageElement>("img")]
    .filter((image) => image.getClientRects().length > 0)
  for (const image of images) image.loading = "eager"
  const imageResults = await Promise.allSettled(images.map((image) => image.decode()))
  const backgroundFailures = await waitForBackgroundImages([source])
  // Clones and serialized pages can reload images; reserve their size before measuring.
  for (const image of images) {
    if (!image.naturalWidth || !image.naturalHeight) continue
    const before = getComputedStyle(image)
    const { width, height, aspectRatio } = before
    if (aspectRatio === "auto") {
      image.style.aspectRatio = `auto ${image.naturalWidth} / ${image.naturalHeight}`
    }
    if (!image.hasAttribute("width") && !image.hasAttribute("height")) {
      image.width = image.naturalWidth
      image.height = image.naturalHeight
      // Intrinsic attributes must not turn a responsive auto dimension into a fixed one.
      const after = getComputedStyle(image)
      const widthChanged = Math.abs(parseFloat(after.width) - parseFloat(width)) > 0.5
      const heightChanged = Math.abs(parseFloat(after.height) - parseFloat(height)) > 0.5
      if (widthChanged) image.style.width = "auto"
      if (heightChanged) image.style.height = "auto"
    }
  }
  customize?.(source, sourceCss)
  prepareSections(source, request)
  const annotations = new Annotations(source, request, warnings, events)
  const footnotes = prepareFootnotes(source, warnings, translatedCss.found, events)
  const snapshot = indexSnapshot(source)
  for (const failure of backgroundFailures) {
    const { element, url, pseudo } = failure
    const sourceRef = isLayoutElement(element) ? snapshot.refOf(element) : "source-unknown"
    const message = `CSS 背景资源加载失败：${url} (${sourceRef}${pseudo ?? ""})`
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", message)
    recordSourceBackgroundFailure(failure, sourceRef)
    warn(warnings, events, "RESOURCE_BACKGROUND_FAILED", message, { sourceRef })
    decisions.push(Object.freeze({ code: "RESOURCE_BACKGROUND_FAILED", sourceRef, page: null,
      decision: "continue-without-background", url, ...(pseudo ? { pseudo } : {}) }))
  }
  if (annotations.enabled) {
    const first = pageRules.forPage(snapshot.styleOf(source).pageStart, 1)
    source.style.setProperty("width", `${annotations.bodyWidth(first.width - first.margins.left - first.margins.right)}mm`, "important")
  }
  imageResults.forEach((result, index) => {
    const image = images[index]!
    if (result.status === "fulfilled" && image.naturalWidth > 0) return
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", `图片资源加载失败：${image.getAttribute("src") || "未提供 src"}`)
    warn(warnings, events, "RESOURCE_IMAGE_FAILED", `图片资源加载失败：${image.getAttribute("src") || "未提供 src"}`,
      { sourceRef: snapshot.refOf(image) })
    decisions.push(Object.freeze({
      code: "RESOURCE_IMAGE_FAILED",
      sourceRef: snapshot.refOf(image),
      page: null,
      decision: "use-browser-broken-image-fallback"
    }))
  })
  for (const font of document.fonts) {
    if (font.status !== "error") continue
    const message = `字体资源加载失败：${font.family}`
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", message)
    warn(warnings, events, "RESOURCE_FONT_FAILED", message)
  }
  metrics.geometryReads += 1
  const sourceHeight = source.getBoundingClientRect().height
  return { source, output, snapshot, pageGeometry, pageRules, footnotes, annotations, sourceHeight }
}
