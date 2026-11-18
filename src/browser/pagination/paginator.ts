// TypeScript source; bundled for the browser runtime.
import { DEFAULT_RENDER_TIMEOUT_MS } from "../../render-task.js"
import type { RenderRequest } from "../../contract.js"
import type { PaginationReport } from "../../pagination-report.js"
export type { PaginationReport } from "../../pagination-report.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import { PageWriter, type PaginationDecision } from "./page-writer.js"
import { resolvePageLabels } from "./page-numbering.js"
import {
  createExtensionHost,
  type PaginationExtension
} from "./extensions.js"
import { canPaginateTable, tablePaginationSteps } from "./table.js"
import { customContentFlow, customFlowPaginationSteps } from "./cell-flow.js"
import { canSplitText, textPaginationSteps } from "./text.js"
import { keepTogether } from "./keep-together.js"
import { canContinueLayoutChild, layoutPaginationSteps } from "./layout-fragment.js"
import {
  completeLayout,
  cooperativeScheduler,
  LayoutRun,
  type LayoutScheduler
} from "./layout-run.js"
import { createMetrics, measure } from "./metrics.js"
import { collectPaginationReport, warningSummary } from "./report.js"
import { prepareLayoutSource, hasBlockChildren, forcedBreak, type Snapshot } from "./source.js"
import { warn, type RenderUpdates } from "../render-updates.js"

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
  events?: RenderUpdates
}>

const avoidBreak = (value: string) => ["avoid", "avoid-page"].includes(value)
const atomicTags = new Set(["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "PRE"])

const canSplitContainer = (
  element: LayoutElement,
  style: ReturnType<Snapshot["styleOf"]>,
  styleOf: Snapshot["styleOf"],
  forcedInside: boolean
): element is HTMLElement => {
  if (!(element instanceof HTMLElement)) return false
  if ((avoidBreak(style.breakInside) && !forcedInside) || atomicTags.has(element.tagName)) return false
  if (["flex", "inline-flex", "grid", "inline-grid"].includes(style.display)) return canContinueLayoutChild(element)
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
  breakAfter: string | undefined
): PaginationTask[] => {
  const childPath = [...path, source]
  const tasks: PaginationTask[] = [...source.children]
    .filter(isLayoutElement)
    .map((child) => ({ source: child, path: childPath }))
  if (breakAfter) tasks.push({ breakAfter })
  return tasks
}

function* waitForPage(source: LayoutElement, writer: PageWriter, path: ReadonlyArray<HTMLElement>, label?: string): LayoutIterator {
  // A body block can wait behind many pages of note continuations; each page shares the normal budget.
  while (writer.items > 0) {
    writer.nextPage()
    if (writer.tryPlace(source, source.cloneNode(true) as LayoutElement, path)) return true
    yield
  }
  if (!writer.tryPlace(source, source.cloneNode(true) as LayoutElement, path)) {
    writer.forcePlace(source, source.cloneNode(true) as LayoutElement, path, label)
  }
  return true
}

const placeElement = (
  source: LayoutElement,
  writer: PageWriter,
  snapshot: Snapshot,
  path: ReadonlyArray<HTMLElement> = []
): PaginationTask[] | void => {
  const style = snapshot.styleOf(source)
  if (style.display === "none") return
  if (source.hasAttribute("data-h2p-anonymous-text") && !source.textContent?.trim() &&
    ["normal", "nowrap"].includes(getComputedStyle(source).whiteSpace) && source.getBoundingClientRect().width === 0) {
    // Keep source text separators without consuming a pending break or making an empty page nonempty.
    writer.target(path, source).parent.append(document.createTextNode(source.textContent ?? ""))
    writer.commitPath(path)
    return
  }
  if (style.inFlow) writer.beginElement(forcedBreak(style.breakBefore) ? style.breakBefore : undefined, source,
    style.pageStart, snapshot.styleOf(source.parentElement!).pageUsed)
  keepTogether(source, path, writer, snapshot)
  const forcedInside = snapshot.hasForcedBreak(source)
  const splittable = canSplitContainer(source, style, snapshot.styleOf, forcedInside)
  const flow = !forcedInside ? customContentFlow(source, writer) : undefined

  if (!flow && splittable && (forcedInside || !fitsAnEmptyPage(source, writer))) {
    return childTasks(source, path, forcedBreak(style.breakAfter) ? style.breakAfter : undefined)
  }

  const clone = source.cloneNode(true) as LayoutElement
  if (!forcedInside && writer.tryPlace(source, clone, path)) {
    if (forcedBreak(style.breakAfter)) writer.requestBreak(style.breakAfter)
    return
  }

  if (writer.hasBlockFootnote(source)) {
    return [{ source, iterator: waitForPage(source, writer, path, "footnote-policy block"),
      breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined }]
  }

  if (flow) return [{ source, iterator: customFlowPaginationSteps(source, flow, writer, path),
    breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined }]

  if (source instanceof HTMLTableElement && canPaginateTable(source)) {
    return [{
      source,
      iterator: tablePaginationSteps(source, writer, path),
      breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined
    }]
  }

  const splitText = source instanceof HTMLElement && canSplitText(source)
  if (source instanceof HTMLElement && !splittable && (!avoidBreak(style.breakInside) || forcedInside)) {
    const plan = writer.layoutPlan(source)
    if (plan) return [{ source, iterator: layoutPaginationSteps(plan, writer, path),
      breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined }]
  }
  if (!splittable && (!splitText || avoidBreak(style.breakInside)) && !writer.hasLineAttachment(source) &&
    writer.items > 0 && fitsAnEmptyPage(source, writer)) {
    writer.nextPage()
    const fresh = source.cloneNode(true) as LayoutElement
    if (writer.tryPlace(source, fresh, path)) {
      if (forcedBreak(style.breakAfter)) writer.requestBreak(style.breakAfter)
      return
    }
  }

  if (splittable) {
    return childTasks(source, path, forcedBreak(style.breakAfter) ? style.breakAfter : undefined)
  }

  if (source instanceof HTMLElement && splitText) {
    return [{
      source,
      iterator: textPaginationSteps(source, writer, path, style),
      breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined
    }]
  }

  if (writer.annotations.hasAnchor(source)) {
    return [{ source, iterator: waitForPage(source, writer, path),
      breakAfter: forcedBreak(style.breakAfter) ? style.breakAfter : undefined }]
  } else if (writer.items > 0) writer.nextPage()
  writer.forcePlace(source, source.cloneNode(true) as LayoutElement, path)
  if (forcedBreak(style.breakAfter)) writer.requestBreak(style.breakAfter)
}

export const paginate = async (
  request: RenderRequest,
  dependencies: PaginationDependencies = {}
): Promise<PaginationReport> => {
  const scheduler = dependencies.scheduler ?? cooperativeScheduler({ maxMilliseconds: 12, maxOperations: 128 })
  const limits = { maxPages: 10_000, maxOperations: 1_000_000, maxLayoutMs: DEFAULT_RENDER_TIMEOUT_MS, ...dependencies.limits }
  const metrics = createMetrics()
  const metadata = [
    document.querySelector("meta[charset]") ?? document.createElement("meta"),
    document.querySelector("base")
  ].filter((node): node is HTMLElement => node instanceof HTMLElement)
  document.head.replaceChildren(...metadata)
  document.body.replaceChildren()
  const warnings: string[] = []
  const events = dependencies.events
  events?.progress(0, true)
  const decisions: PaginationDecision[] = []
  const extensionHost = createExtensionHost(dependencies.extensions, (extension, error) => {
    warn(warnings, events, "EXTENSION_OBSERVER_FAILED", `扩展 ${extension.id} 的观察钩子失败：${error instanceof Error ? error.message : String(error)}`)
  })
  const preparedState = await measure(metrics, "prepareMs", async () => {
    const input = await extensionHost.transformInput({ html: request.html, css: request.css })
    return prepareLayoutSource(request, input, metrics, warnings, decisions, dependencies.prepareSource, events)
  })
  const { source, output, snapshot, pageGeometry, pageRules, footnotes, annotations, sourceHeight } = preparedState
  await extensionHost.observe({ type: "prepared", sourceHeight, pageGeometry })

  const writer = new PageWriter({
    output,
    request,
    warnings,
    decisions,
    metrics,
    needsVisualScan: snapshot.needsVisualScan,
    refOf: snapshot.refOf,
    styleOf: snapshot.styleOf,
    footnotes,
    annotations,
    pageRules,
    source,
    extensions: extensionHost,
    ...(events ? { events } : {}),
    initialPageName: snapshot.styleOf(source).pageStart,
    limits
  })
  await measure(metrics, "layoutMs", async () => {
    const tasks: PaginationTask[] = [...source.children]
      .filter(isLayoutElement)
      .map((child) => ({ source: child, path: [] }))
    tasks.push({ iterator: writer.continuationSteps() })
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
    await completeLayout(run, scheduler, metrics, events ? () => events.progress(Number(writer.page.dataset.pageNumber)) : undefined)
  })
  source.remove()
  await writer.finalize()
  const pageLabels = resolvePageLabels(request)
  const report = { ...collectPaginationReport(writer, pageGeometry, sourceHeight), ...(pageLabels ? { pageLabels } : {}) }
  events?.progress(report.pageCount, true)
  await extensionHost.observe({
    type: "completed",
    pageCount: report.pageCount,
    warnings: [...report.warnings],
    diagnostics: report.diagnostics
  })
  // A completed observer can itself add a warning; include it in the public result.
  return { ...report, warnings: warningSummary(warnings), diagnostics: { ...report.diagnostics, warningCount: warnings.length } }
}
