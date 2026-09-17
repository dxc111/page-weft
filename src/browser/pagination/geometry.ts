// TypeScript source; bundled for the browser runtime.
import type { PaginationMetrics } from "./metrics.js"
import type { LayoutElement } from "./layout-element.js"

const epsilon = 0.75
type GeometryMetrics = Pick<PaginationMetrics, "geometryReads" | "deepVisualScans">

const visibleRects = (root: Element, deep: boolean, metrics: GeometryMetrics) => {
  const marked = deep ? [...root.querySelectorAll<HTMLElement>("[data-h2p-visual]")] : []
  const elements = [root, ...marked]
  metrics.geometryReads += elements.length
  if (deep) metrics.deepVisualScans += 1
  return elements
    .filter((element) => {
      const style = getComputedStyle(element)
      return style.display !== "none" && style.visibility !== "hidden"
    })
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 || rect.height > 0)
}

export const visualBounds = (
  root: Element,
  deep = true,
  metrics: GeometryMetrics = { geometryReads: 0, deepVisualScans: 0 }
) => {
  const rects = visibleRects(root, deep, metrics)
  if (rects.length === 0) return root.getBoundingClientRect()
  return {
    top: Math.min(...rects.map((rect) => rect.top)),
    right: Math.max(...rects.map((rect) => rect.right)),
    bottom: Math.max(...rects.map((rect) => rect.bottom)),
    left: Math.min(...rects.map((rect) => rect.left)),
    get width() { return this.right - this.left },
    get height() { return this.bottom - this.top }
  }
}

export const fitsWidth = (content: HTMLElement, metrics: GeometryMetrics) => {
  if (content.scrollWidth <= content.clientWidth + 1) return true
  const bounds = content.getBoundingClientRect()
  metrics.geometryReads++
  const inside = (rect: DOMRect, left = 0, right = 0) => rect.width === 0 ||
    rect.left + left >= bounds.left - epsilon && rect.right - right <= bounds.right + epsilon
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) {
      const rects = [...node.getClientRects()]
      metrics.geometryReads += rects.length
      if (rects.every(rect => inside(rect))) continue
      const style = getComputedStyle(node)
      if (style.display !== "inline" || style.transform !== "none") return false
      // Cloned inline backgrounds can extend past a line's layout width. They
      // must not turn fitting text into a sequence of prematurely broken pages.
      const left = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth)
      const right = parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth)
      if (!rects.every(rect => inside(rect, left, right))) return false
    } else {
      range.selectNodeContents(node)
      const rects = [...range.getClientRects()]
      metrics.geometryReads += rects.length
      if (!rects.every(rect => inside(rect))) return false
    }
  }
  return true
}

export const fitsPage = (
  content: HTMLElement,
  candidate: Element,
  deep: boolean,
  metrics: PaginationMetrics
) => {
  metrics.fitChecks += 1
  metrics.geometryReads += 1
  const page = content.getBoundingClientRect()
  const bounds = visualBounds(candidate, deep, metrics)
  const layoutFits = content.scrollHeight <= content.clientHeight + epsilon && fitsWidth(content, metrics)
  return layoutFits
    && bounds.top >= page.top - epsilon
    && bounds.left >= page.left - epsilon
    && bounds.bottom <= page.bottom + epsilon
    && bounds.right <= page.right + epsilon
}

export const createsVisualTransform = (source: Element) => {
  const style = getComputedStyle(source)
  return style.transform !== "none"
}

export const wrapTransformed = (
  source: LayoutElement,
  clone: LayoutElement,
  metrics: PaginationMetrics
) => {
  if (!createsVisualTransform(source)) return { node: clone, finalize() {} }

  const sourceStyle = getComputedStyle(source)
  const slot = document.createElement("div")
  slot.className = "h2p-transform-slot"
  slot.style.margin = sourceStyle.margin
  clone.style.margin = "0"
  slot.append(clone)

  return {
    node: slot,
    finalize() {
      clone.style.position = "absolute"
      clone.style.inset = "0 auto auto 0"
      const slotRect = slot.getBoundingClientRect()
      const cloneRect = visualBounds(clone, true, metrics)
      slot.style.height = `${Math.max(0, cloneRect.bottom - slotRect.top)}px`
    }
  }
}

export const wrapScaled = (
  node: LayoutElement,
  target: HTMLElement,
  pageContent: HTMLElement = target,
  metrics: PaginationMetrics
) => {
  const slot = document.createElement("div")
  const scaler = document.createElement("div")
  slot.className = "h2p-scale-slot"
  scaler.className = "h2p-scaler"
  slot.append(scaler)
  if (node.parentElement === target) node.before(slot)
  else target.append(slot)
  scaler.append(node)

  scaler.style.display = "flow-root"
  return {
    node: slot,
    resize(widthOnly = false) {
      scaler.style.transform = ""
      const area = pageContent.getBoundingClientRect()
      const origin = slot.getBoundingClientRect()
      metrics.geometryReads += 2
      // Keep percentage descendants in one stable containing block. CSS zoom
      // changes their layout width, and older Chromium reports unzoomed bounds.
      scaler.style.setProperty("width", `${origin.width}px`, "important")
      const bounds = visualBounds(scaler, true, metrics)
      metrics.geometryReads += 2
      const layoutWidth = Math.max(bounds.width, scaler.scrollWidth)
      const layoutHeight = Math.max(bounds.height, scaler.scrollHeight)
      const widthRatio = layoutWidth > 0 ? Math.max(0, Math.min(widthOnly ? origin.width : Infinity, area.right - origin.left)) / layoutWidth : 1
      const heightRatio = !widthOnly && layoutHeight > 0 ? Math.max(0, area.bottom - origin.top) / layoutHeight : 1
      const ratio = Math.min(1, widthRatio, heightRatio)
      scaler.style.transform = `scale(${ratio})`
      slot.style.height = `${layoutHeight * ratio}px`
      slot.dataset.h2pScale = String(ratio)
      return ratio
    }
  }
}

export const scaleInto = (
  node: LayoutElement, target: HTMLElement, pageContent: HTMLElement, metrics: PaginationMetrics
) => wrapScaled(node, target, pageContent, metrics).resize()
