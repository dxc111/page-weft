// TypeScript source; bundled for the browser runtime.
import type { RenderRequest } from "../../contract.js"
import type { TocReport } from "../../toc.js"
import { sanitizeSnapshot } from "../sanitize-snapshot.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import { usePrintMedia } from "./print-media.js"
import { PageWriter, type PaginationDecision } from "./page-writer.js"
import {
  createExtensionHost,
  type PaginationExtension
} from "./extensions.js"
import { canPaginateTable, tablePaginationSteps } from "./table.js"
import { canSplitText, textPaginationSteps } from "./text.js"
import {
  completeLayout,
  cooperativeScheduler,
  LayoutRun,
  type LayoutScheduler
} from "./layout-run.js"
import { createMetrics, finishMetrics, measure } from "./metrics.js"
import { resolvePageGeometry } from "./page-rules.js"
import {
  prepareFootnotes,
  translateFootnoteCss
} from "./footnotes.js"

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

type Snapshot = Readonly<{
  styleOf: (element: LayoutElement) => ElementStyle
  needsVisualScan: (element: LayoutElement) => boolean
  refOf: (element: LayoutElement) => string
}>

type LayoutIterator = Generator<void, boolean, void>
type PaginationTask = Readonly<{
  source?: LayoutElement
  path?: ReadonlyArray<HTMLElement>
  iterator?: LayoutIterator
  breakAfter?: string | undefined
}>

type PaginationLimits = Readonly<{ maxPages: number; maxOperations: number; maxLayoutMs: number }>
export type PaginationDependencies = Readonly<{
  scheduler?: LayoutScheduler
  limits?: Partial<PaginationLimits>
  extensions?: ReadonlyArray<PaginationExtension>
  prepareSource?: (source: HTMLElement, css: string) => void
}>

export type PaginationReport = Readonly<{
  pageCount: number
  warnings: ReadonlyArray<string>
  diagnostics: Readonly<Record<string, unknown>>
  toc?: TocReport
}>

const forcedBreak = (value: string) => ["always", "page", "left", "right", "recto", "verso"].includes(value)
const avoidBreak = (value: string) => ["avoid", "avoid-page"].includes(value)
const atomicTags = new Set(["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "PRE"])

const hasBlockChildren = (element: HTMLElement, styleOf: Snapshot["styleOf"]) =>
  [...element.children].some((child) => {
  if (!isLayoutElement(child)) return false
  const display = styleOf(child).display
  return ["block", "table", "list-item", "flow-root"].includes(display)
})

const canSplitContainer = (
  element: LayoutElement,
  style: ElementStyle,
  styleOf: Snapshot["styleOf"]
): element is HTMLElement => {
  if (!(element instanceof HTMLElement)) return false
  if (avoidBreak(style.breakInside) || atomicTags.has(element.tagName)) return false
  if (["flex", "inline-flex", "grid", "inline-grid"].includes(style.display)) return false
  return hasBlockChildren(element, styleOf)
}

const fitsAnEmptyPage = (source: LayoutElement, writer: PageWriter) => {
  writer.metrics.geometryReads += 2
  const sourceRect = source.getBoundingClientRect()
  const pageRect = writer.content.getBoundingClientRect()
  return sourceRect.width <= pageRect.width + 0.75 && sourceRect.height <= pageRect.height + 0.75
}

const childTasks = (
  source: HTMLElement,
  path: ReadonlyArray<HTMLElement>,
  breakAfter: boolean
): PaginationTask[] => {
  const childPath = [...path, source]
  const tasks: PaginationTask[] = [...source.children]
    .filter(isLayoutElement)
    .map((child) => ({ source: child, path: childPath }))
  if (breakAfter) tasks.push({ breakAfter: "page" })
  return tasks
}

const placeElement = (
  source: LayoutElement,
  writer: PageWriter,
  snapshot: Snapshot,
  path: ReadonlyArray<HTMLElement> = []
): PaginationTask[] | void => {
  const style = snapshot.styleOf(source)
  if (style.display === "none") return
  writer.beginElement(forcedBreak(style.breakBefore) ? style.breakBefore : undefined, source)
  const splittable = canSplitContainer(source, style, snapshot.styleOf)

  if (splittable && !fitsAnEmptyPage(source, writer)) {
    return childTasks(source, path, forcedBreak(style.breakAfter))
  }

  const clone = source.cloneNode(true) as LayoutElement
  if (writer.tryPlace(source, clone, path)) {
    if (forcedBreak(style.breakAfter)) writer.requestBreak(style.breakAfter)
    return
  }

  if (writer.hasBlockFootnote(source)) {
    if (writer.items > 0) writer.nextPage()
    const block = source.cloneNode(true) as LayoutElement
    if (!writer.tryPlace(source, block, path)) {
      writer.forcePlace(source, source.cloneNode(true) as LayoutElement, path, "footnote-policy block")
    }
    if (forcedBreak(style.breakAfter)) writer.requestBreak(style.breakAfter)
    return
  }

  if (source instanceof HTMLTableElement && canPaginateTable(source)) {
    return [{
      source,
      iterator: tablePaginationSteps(source, writer, path),
      breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined
    }]
  }

  if (!writer.hasLineFootnote(source) && writer.items > 0 && fitsAnEmptyPage(source, writer)) {
    writer.nextPage()
    const fresh = source.cloneNode(true) as LayoutElement
    if (writer.tryPlace(source, fresh, path)) {
      if (forcedBreak(style.breakAfter)) writer.requestBreak(style.breakAfter)
      return
    }
  }

  if (splittable) {
    return childTasks(source, path, forcedBreak(style.breakAfter))
  }

  if (source instanceof HTMLElement && canSplitText(source)) {
    return [{
      source,
      iterator: textPaginationSteps(source, writer, path, style),
      breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined
    }]
  }

  if (writer.items > 0) writer.nextPage()
  writer.forcePlace(source, source.cloneNode(true) as LayoutElement, path)
  if (forcedBreak(style.breakAfter)) writer.requestBreak(style.breakAfter)
}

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

const installStyles = (request: RenderRequest, sourceCss: string, footnoteAreaCss: string) => {
  const sourceStyle = document.createElement("style")
  sourceStyle.dataset.h2pSourceStyle = ""
  sourceStyle.textContent = sourceCss
  document.head.append(sourceStyle)
  usePrintMedia(sourceStyle.sheet)
  const geometry = resolvePageGeometry(request, sourceStyle.sheet)
  const { width, height, margins, firstPageMargins } = geometry
  const contentWidth = width - margins.left - margins.right
  const contentHeight = height - margins.top - margins.bottom
  const firstContentWidth = firstPageMargins
    ? width - firstPageMargins.left - firstPageMargins.right
    : contentWidth
  const firstContentHeight = firstPageMargins
    ? height - firstPageMargins.top - firstPageMargins.bottom
    : contentHeight
  const style = document.createElement("style")
  style.textContent = `@page {
  size: ${width}mm ${height}mm;
  margin: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm;
}
${firstPageMargins ? `@page:first {
  size: ${width}mm ${height}mm;
  margin: ${firstPageMargins.top}mm ${firstPageMargins.right}mm ${firstPageMargins.bottom}mm ${firstPageMargins.left}mm;
}` : ""}
html, body { margin: 0 !important; padding: 0 !important; background: white !important; }
.h2p-source {
  position: absolute !important; left: -100000px !important; top: 0 !important;
  width: ${contentWidth}mm !important; visibility: hidden !important;
}
.h2p-output { margin: 0 !important; padding: 0 !important; contain: layout style; }
.h2p-page {
  width: ${contentWidth}mm !important; height: ${contentHeight}mm !important;
  margin: 0 !important; padding: 0 !important;
  position: relative !important;
  display: block !important; overflow: hidden !important; box-sizing: border-box !important;
  background: white !important; break-after: auto !important;
  contain: layout style paint !important;
}
${firstPageMargins ? `.h2p-page[data-page-number="1"] {
  width: ${firstContentWidth}mm !important; height: ${firstContentHeight}mm !important;
}` : ""}
.h2p-page-complete { break-after: page !important; }
.h2p-page-content {
  width: 100% !important; height: 100% !important; min-width: 0 !important;
  position: relative !important; display: flex !important; flex-direction: column !important;
  overflow: visible !important;
}
.h2p-page-body {
  width: 100% !important; min-width: 0 !important; min-height: 0 !important;
  flex: 1 1 auto !important; position: relative !important; display: flow-root !important;
  overflow: visible !important;
}
.h2p-footnotes {
  flex: 0 0 auto !important; display: block !important; font-size: .82em;
  line-height: 1.3; margin-top: 2mm; padding-top: 1.5mm;
  border-top: .2mm solid currentColor;
}
.h2p-footnotes:empty { display: none !important; }
.h2p-footnote { display: grid !important; grid-template-columns: max-content minmax(0, 1fr) !important; gap: .5em !important; }
.h2p-footnote[data-h2p-footnote-display="inline"],
.h2p-footnote[data-h2p-footnote-display="compact"] {
  display: inline-grid !important; width: auto !important; max-width: 100% !important;
  margin: 0 1em .35em 0 !important; vertical-align: top !important;
}
.h2p-footnote[data-h2p-footnote-display="block"] + .h2p-footnote { margin-top: .6em !important; }
.h2p-footnote-marker { grid-column: 1 !important; }
.h2p-footnote-body { grid-column: 2 !important; margin: 0 !important; }
.h2p-footnote-body[data-h2p-footnote-continuation]::before { content: "(续) "; font-style: italic; }
[data-h2p-footnote-ref] { font-size: .75em; line-height: 0; vertical-align: super; }
.h2p-transform-slot, .h2p-scale-slot { width: 100% !important; position: relative !important; }
.h2p-transform-slot > *, .h2p-scaler { transform-origin: top left !important; }
.h2p-scaler { position: absolute !important; inset: 0 auto auto 0 !important; width: 100% !important; }
[data-h2p-anonymous-text] { display: inline !important; }
[data-h2p-container-fragment] {
  height: auto !important; min-height: 0 !important; max-height: none !important;
  overflow: visible !important;
}
[data-h2p-container-fragment="continuation"][data-h2p-decoration="slice"],
[data-h2p-container-fragment="middle"][data-h2p-decoration="slice"],
[data-h2p-container-fragment="last"][data-h2p-decoration="slice"] {
  margin-top: 0 !important; padding-top: 0 !important; border-top-width: 0 !important;
  border-top-left-radius: 0 !important; border-top-right-radius: 0 !important;
}
[data-h2p-container-fragment="first"][data-h2p-decoration="slice"],
[data-h2p-container-fragment="middle"][data-h2p-decoration="slice"] {
  margin-bottom: 0 !important; padding-bottom: 0 !important; border-bottom-width: 0 !important;
  border-bottom-left-radius: 0 !important; border-bottom-right-radius: 0 !important;
}
[data-h2p-fragment="middle"], [data-h2p-fragment="last"] { margin-top: 0 !important; }
[data-h2p-fragment="first"], [data-h2p-fragment="middle"] { margin-bottom: 0 !important; }
li[data-h2p-fragment="middle"], li[data-h2p-fragment="last"] { list-style: none !important; }
li[data-h2p-list-continuation] { list-style: none !important; }
table[data-h2p-table-fragment] { width: 100%; border-collapse: collapse; }
thead { break-inside: avoid !important; }
tr { break-inside: avoid !important; }
${footnoteAreaCss ? `.h2p-footnotes { ${footnoteAreaCss} }` : ""}
`
  document.head.append(style)
  return geometry
}

const sourceFrom = (html: string) => {
  const parsed = new DOMParser().parseFromString(html, "text/html")
  const embeddedCss = [...parsed.querySelectorAll("style")].map((style) => {
    const css = style.textContent ?? ""
    return style.media ? `@media ${style.media} { ${css} }` : css
  }).join("\n")
  sanitizeSnapshot(parsed)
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

export const paginate = async (
  request: RenderRequest,
  dependencies: PaginationDependencies = {}
): Promise<PaginationReport> => {
  const scheduler = dependencies.scheduler ?? cooperativeScheduler({ maxMilliseconds: 12, maxOperations: 128 })
  const limits = { maxPages: 10_000, maxOperations: 1_000_000, maxLayoutMs: 30_000, ...dependencies.limits }
  const metrics = createMetrics()
  const metadata = [
    document.querySelector("meta[charset]") ?? document.createElement("meta"),
    document.querySelector("base")
  ].filter((node): node is HTMLElement => node instanceof HTMLElement)
  document.head.replaceChildren(...metadata)
  document.body.replaceChildren()
  const warnings: string[] = []
  const decisions: PaginationDecision[] = []
  const extensionHost = createExtensionHost(dependencies.extensions, (extension, error) => {
    warnings.push(`扩展 ${extension.id} 的观察钩子失败：${error instanceof Error ? error.message : String(error)}`)
  })
  const preparedState = await measure(metrics, "prepareMs", async () => {
    const input = await extensionHost.transformInput({ html: request.html, css: request.css })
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
    const imageResults = await Promise.allSettled(images.map((image) => image.decode()))
    dependencies.prepareSource?.(source, sourceCss)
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
  })
  const { source, output, snapshot, pageGeometry, footnotes, sourceHeight } = preparedState
  await extensionHost.observe({ type: "prepared", sourceHeight, pageGeometry })

  const writer = new PageWriter({
    output,
    request,
    warnings,
    decisions,
    metrics,
    needsVisualScan: snapshot.needsVisualScan,
    refOf: snapshot.refOf,
    decorationOf: (element) => snapshot.styleOf(element).boxDecorationBreak,
    footnotes,
    limits
  })
  await measure(metrics, "layoutMs", async () => {
    const tasks: PaginationTask[] = [...source.children]
      .filter(isLayoutElement)
      .map((child) => ({ source: child, path: [] }))
    const run = new LayoutRun<PaginationTask>(
      tasks,
      (task) => {
        if (task.iterator) {
          if (!task.iterator.next().done) return [task]
          if (task.breakAfter) writer.requestBreak(task.breakAfter)
          return
        }
        if (task.breakAfter) {
          writer.requestBreak(task.breakAfter)
          return
        }
        if (!task.source) return
        return placeElement(task.source, writer, snapshot, task.path ?? [])
      },
      metrics,
      limits
    )
    await completeLayout(run, scheduler, metrics)
  })
  writer.removeEmptyTail()
  source.remove()
  await writer.finalize()
  const pageOverflows = writer.pages.flatMap((page, index) => {
    const content = page.querySelector<HTMLElement>(".h2p-page-content")
    const overflow = Math.max(0, (content?.scrollHeight ?? 0) - (content?.clientHeight ?? 0))
    return overflow > 1 ? [{ page: index + 1, pixels: overflow }] : []
  })
  const blankPages = writer.pages
    .filter((page) => page.dataset.pageBlank === "true")
    .map((page) => Number(page.dataset.pageNumber))
  const listContinuations = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLElement>("li[data-h2p-list-continuation]")].map((item) => ({
      page: Number(page.dataset.pageNumber),
      sourceRef: item.dataset.h2pSourceRef ?? "source-unknown"
    }))
  )
  const orderedListStarts = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLOListElement>("ol[data-h2p-container-fragment][start]")].map((list) => ({
      page: Number(page.dataset.pageNumber),
      start: Number(list.getAttribute("start"))
    }))
  )
  const footnotePages = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLElement>(".h2p-footnote")].map((item) => ({
      page: Number(page.dataset.pageNumber),
      id: item.dataset.h2pFootnoteId,
      number: Number(item.dataset.h2pFootnoteNumber),
      display: item.dataset.h2pFootnoteDisplay,
      fragment: item.dataset.h2pFootnoteFragment
    }))
  )
  const footnoteCalls = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLElement>("[data-h2p-footnote-ref]")].map((call) => ({
      page: Number(page.dataset.pageNumber),
      id: call.dataset.h2pFootnoteRef,
      policy: call.dataset.h2pFootnotePolicy
    }))
  )
  const firstFootnoteArea = writer.pages
    .map((page) => page.querySelector<HTMLElement>(".h2p-footnotes:not(:empty)"))
    .find((area): area is HTMLElement => area !== null)
  const footnoteAreaStyle = firstFootnoteArea ? getComputedStyle(firstFootnoteArea) : undefined
  const warningCount = warnings.length
  const decisionCount = decisions.length
  const report: PaginationReport = {
    pageCount: writer.pages.length,
    warnings: warningCount > 100
      ? [...warnings.slice(0, 99), `另有 ${warningCount - 99} 条警告未展开`]
      : warnings,
    diagnostics: {
      sourceHeight,
      pageGeometry,
      pageHeight: writer.pages[0]?.querySelector<HTMLElement>(".h2p-page-content")?.clientHeight ?? 0,
      firstPageSide: "right",
      blankPageCount: blankPages.length,
      blankPages: blankPages.slice(0, 100),
      pageOverflow: {
        count: pageOverflows.length,
        maxPixels: Math.max(0, ...pageOverflows.map(({ pixels }) => pixels)),
        pages: pageOverflows.slice(0, 100)
      },
      lists: {
        continuationCount: listContinuations.length,
        continuations: listContinuations.slice(0, 100),
        orderedFragmentStarts: orderedListStarts.slice(0, 100)
      },
      footnotes: {
        defined: footnotes.size,
        placed: writer.placedFootnotes.size,
        continuationCount: footnotePages
          .filter(({ fragment }) => fragment !== undefined && ["middle", "last"].includes(fragment)).length,
        areaStyle: footnoteAreaStyle ? {
          maxHeight: footnoteAreaStyle.maxHeight,
          borderTopWidth: footnoteAreaStyle.borderTopWidth,
          borderTopStyle: footnoteAreaStyle.borderTopStyle
        } : null,
        calls: footnoteCalls.slice(0, 100),
        pages: footnotePages.slice(0, 100)
      },
      warningCount,
      decisionCount,
      decisions: decisions.slice(0, 100),
      performance: finishMetrics(metrics, writer.pages)
    }
  }
  await extensionHost.observe({
    type: "completed",
    pageCount: report.pageCount,
    warnings: [...report.warnings],
    diagnostics: report.diagnostics
  })
  return report
}
