// TypeScript source; bundled for the browser runtime.
import type { RenderRequest } from "../../contract.js"
import type { PaginationReport } from "../../pagination-report.js"
import { resolvePageLabels } from "./page-numbering.js"
export type { PaginationReport } from "../../pagination-report.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import { PageWriter, type PaginationDecision } from "./page-writer.js"
import {
  createExtensionHost,
  type PaginationExtension
} from "./extensions.js"
import { canPaginateTable, tablePaginationSteps } from "./table.js"
import { canSplitText, textPaginationSteps } from "./text.js"
import { keepTogether } from "./keep-together.js"
import {
  completeLayout,
  cooperativeScheduler,
  LayoutRun,
  type LayoutScheduler
} from "./layout-run.js"
import { createMetrics, measure } from "./metrics.js"
import { collectPaginationReport } from "./report.js"
import { prepareLayoutSource, hasBlockChildren, type Snapshot } from "./source.js"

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

const forcedBreak = (value: string) => ["always", "page", "left", "right", "recto", "verso"].includes(value)
const avoidBreak = (value: string) => ["avoid", "avoid-page"].includes(value)
const atomicTags = new Set(["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "PRE"])

const canSplitContainer = (
  element: LayoutElement,
  style: ReturnType<Snapshot["styleOf"]>,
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
  keepTogether(source, path, writer, snapshot)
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
    return prepareLayoutSource(request, input, metrics, warnings, decisions, dependencies.prepareSource)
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
  const pageLabels = resolvePageLabels(request)
  const report = { ...collectPaginationReport(writer, pageGeometry, sourceHeight), ...(pageLabels ? { pageLabels } : {}) }
  await extensionHost.observe({
    type: "completed",
    pageCount: report.pageCount,
    warnings: [...report.warnings],
    diagnostics: report.diagnostics
  })
  return report
}
