import type { RenderRequest } from "../../contract.js"
import { sanitizeSnapshot } from "../sanitize-snapshot.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import { installStyles } from "./styles.js"
import { prepareFootnotes, translateFootnoteCss } from "./footnotes.js"
import type { PaginationMetrics } from "./metrics.js"
import type { PaginationDecision } from "../../pagination-report.js"

type ElementStyle = Readonly<{
  display: string
  transform: string
  boxDecorationBreak: string
  breakBefore: string
  breakAfter: string
  breakInside: string
  orphans: string
  widows: string
}>

export type Snapshot = Readonly<{
  styleOf: (element: LayoutElement) => ElementStyle
  needsVisualScan: (element: LayoutElement) => boolean
  refOf: (element: LayoutElement) => string
}>

export const hasBlockChildren = (element: HTMLElement, styleOf: Snapshot["styleOf"]) =>
  [...element.children].some((child) => {
  if (!isLayoutElement(child)) return false
  const display = styleOf(child).display
  return ["block", "table", "list-item", "flow-root"].includes(display)
})

const indexSnapshot = (source: HTMLElement): Snapshot => {
  const styles = new WeakMap<LayoutElement, ElementStyle>()
  const visual = new WeakMap<LayoutElement, boolean>()
  const refs = new WeakMap<LayoutElement, string>()
  let nextRef = 1
  const visit = (element: LayoutElement): boolean => {
    refs.set(element, `source-${nextRef++}`)
    const computed = getComputedStyle(element)
    const style = Object.freeze({
      display: computed.display,
      transform: computed.transform,
      boxDecorationBreak: computed.boxDecorationBreak,
      breakBefore: computed.breakBefore,
      breakAfter: computed.breakAfter,
      breakInside: computed.breakInside,
      orphans: computed.orphans,
      widows: computed.widows
    })
    styles.set(element, style)
    let needsScan = style.transform !== "none"
    if (needsScan) element.dataset.h2pVisual = ""
    for (const child of element.children) {
      if (isLayoutElement(child)) needsScan = visit(child) || needsScan
    }
    visual.set(element, needsScan)
    return needsScan
  }
  visit(source)
  return {
    styleOf: (element) => styles.get(element) ?? getComputedStyle(element),
    needsVisualScan: (element) => visual.get(element) ?? true,
    refOf: (element) => refs.get(element) ?? "source-unknown"
  }
}

const sourceFrom = (html: string) => {
  const parsed = new DOMParser().parseFromString(html, "text/html")
  const embeddedCss = [...parsed.querySelectorAll("style")].map((style) => {
    const css = style.textContent ?? ""
    return style.media ? `@media ${style.media} { ${css} }` : css
  }).join("\n")
  sanitizeSnapshot(parsed)
  for (const [target, original] of [[document.documentElement, parsed.documentElement], [document.body, parsed.body]]) {
    for (const attribute of [...target!.attributes]) target!.removeAttribute(attribute.name)
    for (const attribute of original!.attributes) target!.setAttribute(attribute.name, attribute.value)
  }
  parsed.querySelectorAll("link, style").forEach((node) => node.remove())
  const source = document.createElement("main")
  source.className = "h2p-source"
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
  for (const element of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
    if (!(element instanceof HTMLElement)) continue
    if (!hasBlockChildren(element, (child) => getComputedStyle(child))) continue
    for (const node of [...element.childNodes]) {
      if (!(node instanceof Text) || node.data.length === 0) continue
      const wrapper = document.createElement("span")
      wrapper.dataset.h2pAnonymousText = ""
      node.replaceWith(wrapper)
      wrapper.append(node)
    }
  }
}

export const prepareLayoutSource = async (
  request: RenderRequest,
  input: Readonly<{ html: string; css: string }>,
  metrics: PaginationMetrics,
  warnings: string[],
  decisions: PaginationDecision[],
  customize?: (source: HTMLElement, css: string) => void
) => {
  const prepared = sourceFrom(input.html)
  const sourceCss = `${prepared.embeddedCss}\n${input.css}`
  const translatedCss = translateFootnoteCss(sourceCss)
  const source = prepared.source
  const pageGeometry = installStyles(request, translatedCss.css, translatedCss.areaCss)
  const output = document.createElement("div")
  output.className = "h2p-output"
  document.body.append(output, source)
  preserveAnonymousText(source)
  await document.fonts.ready
  const images = [...source.querySelectorAll<HTMLImageElement>("img")]
  for (const image of images) image.loading = "eager"
  const imageResults = await Promise.allSettled(images.map((image) => image.decode()))
  customize?.(source, sourceCss)
  const footnotes = prepareFootnotes(source, warnings, translatedCss.found)
  const snapshot = indexSnapshot(source)
  imageResults.forEach((result, index) => {
    const image = images[index]!
    if (result.status === "fulfilled" && image.naturalWidth > 0) return
    warnings.push(`图片资源加载失败：${image.getAttribute("src") || "未提供 src"}`)
    decisions.push(Object.freeze({
      code: "RESOURCE_IMAGE_FAILED",
      sourceRef: snapshot.refOf(image),
      page: null,
      decision: "use-browser-broken-image-fallback"
    }))
  })
  metrics.geometryReads += 1
  const sourceHeight = source.getBoundingClientRect().height
  return { source, output, snapshot, pageGeometry, footnotes, sourceHeight }
}
