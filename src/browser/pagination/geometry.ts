// TypeScript source; bundled for the browser runtime.
import type { PaginationMetrics } from "./metrics.js"

const epsilon = 0.75
type GeometryMetrics = Pick<PaginationMetrics, "geometryReads" | "deepVisualScans">

const visibleRects = (root: HTMLElement, deep: boolean, metrics: GeometryMetrics) => {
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
  root: HTMLElement,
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

export const fitsPage = (
  content: HTMLElement,
  candidate: HTMLElement,
  deep: boolean,
  metrics: PaginationMetrics
) => {
  metrics.fitChecks += 1
  metrics.geometryReads += 1
  const page = content.getBoundingClientRect()
  const bounds = visualBounds(candidate, deep, metrics)
  const layoutFits = content.scrollHeight <= content.clientHeight + epsilon
  return layoutFits
    && bounds.top >= page.top - epsilon
    && bounds.left >= page.left - epsilon
    && bounds.bottom <= page.bottom + epsilon
    && bounds.right <= page.right + epsilon
}

export const createsVisualTransform = (source: HTMLElement) => {
  const style = getComputedStyle(source)
  return style.transform !== "none"
}

export const wrapTransformed = (
  source: HTMLElement,
  clone: HTMLElement,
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

export const scaleInto = (
  node: HTMLElement,
  target: HTMLElement,
  pageContent: HTMLElement = target,
  metrics: PaginationMetrics
) => {
  const slot = document.createElement("div")
  const scaler = document.createElement("div")
  slot.className = "h2p-scale-slot"
  scaler.className = "h2p-scaler"
  scaler.append(node)
  slot.append(scaler)
  target.append(slot)

  const area = pageContent.getBoundingClientRect()
  metrics.geometryReads += 1
  const bounds = visualBounds(scaler, true, metrics)
  const widthRatio = bounds.width > 0 ? area.width / bounds.width : 1
  const heightRatio = bounds.height > 0 ? area.height / bounds.height : 1
  const ratio = Math.min(1, widthRatio, heightRatio)
  scaler.style.transform = `scale(${ratio})`
  slot.style.height = `${Math.ceil(bounds.height * ratio)}px`
  slot.dataset.h2pScale = ratio.toFixed(4)
  return ratio
}
