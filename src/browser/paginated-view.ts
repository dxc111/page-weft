import { InputError, normalizeRenderRequest, type RenderInput } from "../contract.js"
import { assertSupportedChromium } from "../browser-support.js"
import type { PaginationReport } from "./pagination/paginator.js"
import { browserRuntimeKey, type BrowserRuntimeWindow } from "./browser-protocol.js"
import { handlePreparationFailures, type FailurePolicy } from "./failure-policy.js"
import browserRuntimeSource from "./runtime-source.js"
import { prepareSourceHtml, type ScriptExecutionOptions } from "./source-preparation.js"
import { restoreTocError } from "../toc.js"
import { DEFAULT_RENDER_TIMEOUT_MS, RenderTask } from "../render-task.js"
import { yieldToTask } from "./pagination/layout-run.js"
import { PageweftError, RenderTimeoutError, restoreRenderError } from "../errors.js"
import { parsePaginationReport } from "../pagination-report.js"
import { resolveRenderOptions, type RenderOptions } from "../render-options.js"
import { waitForLoad } from "./load-event.js"
import { cloneRenderedTree } from "./rendered-snapshot.js"
import { createPrintDocument } from "./print-document.js"
import type { PrintDocument } from "../print-document.js"
import { RenderEvents, eventHandler } from "../render-events.js"

export type PaginatedViewSource = string | Element | DocumentFragment
export type PaginatedViewRequest = Omit<RenderInput, "html" | "printBackground"> & Readonly<{
  source: PaginatedViewSource
  /** @deprecated Pass scripts in render's second argument. */
  scripts?: ScriptExecutionOptions
  /** @deprecated Pass failurePolicy in render's second argument. */
  failurePolicy?: FailurePolicy
  /** @deprecated Pass failurePolicyTimeoutMs in render's second argument. */
  failurePolicyTimeoutMs?: number
}>

export type PaginatedViewOptions = Readonly<{
  title?: string
}>

export type PaginatedViewResult = Readonly<{
  pageCount: number
  pages: ReadonlyArray<HTMLElement>
  durationMs: number
  report: PaginationReport
  frame: HTMLIFrameElement
  /** Frozen layout for the host's print window; remains valid after the view is destroyed. */
  printDocument: PrintDocument
}>

export class PaginatedViewSupersededError extends PageweftError {
  constructor() {
    super("RENDER_SUPERSEDED", "render", "浏览器分页已被更新的 render 请求取代")
    this.name = "PaginatedViewSupersededError"
  }
}

const htmlFrom = (source: PaginatedViewSource) => {
  if (typeof source === "string") return source
  if (source && source.nodeType === 1 && "outerHTML" in source) {
    try { return cloneRenderedTree(source).outerHTML }
    catch (cause) { throw new PageweftError("PREPARATION_FAILED", "prepare", "无法捕获输入元素的渲染状态；请使用同源 Canvas 或静态图片", { cause }) }
  }
  if (!source || source.nodeType !== 11 || typeof source.cloneNode !== "function") {
    throw new InputError({ message: "source 必须是 HTML 字符串、Element 或 DocumentFragment", issues: [{ path: ["source"], message: "无效内容" }] })
  }
  const container = document.createElement("div")
  try { container.append(cloneRenderedTree(source)) }
  catch (cause) { throw new PageweftError("PREPARATION_FAILED", "prepare", "无法捕获输入片段的渲染状态", { cause }) }
  return container.innerHTML
}

const loadRuntime = async (frame: HTMLIFrameElement, signal: AbortSignal) => {
  const frameDocument = frame.contentDocument
  const frameWindow = frame.contentWindow as BrowserRuntimeWindow | null
  if (!frameDocument || !frameWindow) throw new Error("无法访问浏览器视图 iframe")
  const runtimeUrl = URL.createObjectURL(new Blob([browserRuntimeSource], { type: "text/javascript" }))
  const script = frameDocument.createElement("script")
  script.type = "module"
  script.src = runtimeUrl
  const loaded = waitForLoad(script, signal, "无法加载内嵌浏览器运行时")
  frameDocument.head.append(script)
  try {
    await loaded
  } finally {
    URL.revokeObjectURL(runtimeUrl)
  }
  const runtime = frameWindow[browserRuntimeKey]
  if (!runtime) throw new Error("浏览器运行时未注册")
  return runtime
}

export class PaginatedView {
  readonly #container: Element
  readonly #options: PaginatedViewOptions
  #frame: HTMLIFrameElement | undefined
  #resize: ResizeObserver | undefined
  #revision = 0
  #task: RenderTask | undefined

  constructor(container: Element, options: PaginatedViewOptions = {}) {
    assertSupportedChromium(navigator.userAgent)
    this.#container = container
    this.#options = options
  }

  async render(request: PaginatedViewRequest, options: RenderOptions = {}): Promise<PaginatedViewResult> {
    const events = new RenderEvents(eventHandler(options))
    try {
      const result = await this.#render(request, options, events)
      events.complete("preview", result.pageCount, result.report.warnings, result.report.diagnostics.warningCount)
      return result
    } catch (error) { throw events.fail(error, "layout") }
  }

  async #render(request: PaginatedViewRequest, options: RenderOptions, events: RenderEvents): Promise<PaginatedViewResult> {
    const startedAt = performance.now()
    if (!request || typeof request !== "object") throw new InputError({ message: "渲染请求必须是对象" })
    const { source, scripts, failurePolicy, failurePolicyTimeoutMs, ...layout } = request
    const execution = resolveRenderOptions({
      ...(scripts === undefined ? {} : { scripts }),
      ...(failurePolicy === undefined ? {} : { failurePolicy }),
      ...(failurePolicyTimeoutMs === undefined ? {} : { failurePolicyTimeoutMs })
    }, options)
    const input = normalizeRenderRequest({ ...layout, html: htmlFrom(source), printBackground: true })
    const baseUrl = execution.baseUrl ?? (typeof source === "string" ? document.baseURI : source.ownerDocument?.baseURI) ?? document.baseURI
    this.#task?.cancel(new PaginatedViewSupersededError())
    const timeoutMs = execution.timeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS
    const task = new RenderTask(timeoutMs, new RenderTimeoutError(timeoutMs), execution.signal, startedAt)
    events.bind(task.signal)
    this.#task = task
    const revision = ++this.#revision
    let frame: HTMLIFrameElement | undefined
    const current = () => {
      task.check()
      if (revision !== this.#revision) throw new PaginatedViewSupersededError()
    }
    try {
      events.update({ type: "stage", stage: "prepare" })
      const prepared = await task.wait(() => prepareSourceHtml(input.html, execution.scripts, task.signal, baseUrl, input.css,
        events.enabled ? events.update : undefined))
      current()
      const snapshot = await task.wait(() => handlePreparationFailures(
        prepared, execution.failurePolicy, execution.failurePolicyTimeoutMs, task.signal, events.enabled ? events.update : undefined
      ))
      current()
      events.update({ type: "stage", stage: "layout" })
      frame = document.createElement("iframe")
      frame.title = this.#options.title ?? "HTML 分页视图"
      frame.style.cssText = `display:block;width:${this.#container.clientWidth}px;min-height:480px;border:0;position:absolute;left:-100000px;visibility:hidden`
      frame.setAttribute("aria-hidden", "true")
      frame.tabIndex = -1
      const base = document.createElement("base")
      base.href = baseUrl
      frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">${base.outerHTML}</head><body></body></html>`
      const ready = waitForLoad(frame, task.signal, "浏览器视图 iframe 加载失败")
      this.#container.append(frame)
      await ready
      current()
      const runtime = await loadRuntime(frame, task.signal)
      current()
      const renderRequest = { ...input, html: snapshot.html, css: execution.scripts?.enabled ? "" : input.css }
      const coreReport = parsePaginationReport(await task.wait(() => runtime.render(renderRequest, async () => {
        task.check()
        // Yield in the host's task queue so iframe continuations cannot starve cancellation timers.
        await yieldToTask()
        task.check()
      }, execution.extensions, events.enabled ? events.update : undefined)))
      current()
      const report: PaginationReport = {
        ...coreReport,
        warnings: [
          ...coreReport.warnings,
          ...snapshot.failures.map((failure) => `${failure.code}：宿主决定 ${failure.action}`)
        ],
        diagnostics: {
          ...coreReport.diagnostics,
          warningCount: coreReport.diagnostics.warningCount + snapshot.failures.length,
          preparation: { failures: snapshot.failures }
        }
      }
      const frameDocument = frame.contentDocument
      if (!frameDocument) throw new Error("分页后无法访问浏览器视图")
      const printDocument = createPrintDocument(frameDocument, report, input.outline !== false)
      current()
      frame.style.cssText = `display:block;width:100%;min-height:480px;border:0;height:${Math.ceil(frameDocument.documentElement.scrollHeight)}px`
      frame.removeAttribute("aria-hidden")
      frame.removeAttribute("tabindex")
      // Moving a loaded iframe would recreate its browsing context. Remove its siblings instead.
      for (const child of [...this.#container.childNodes]) if (child !== frame) child.remove()
      this.#frame = frame
      this.#resize?.disconnect()
      // Host resizing can change the canvas after its first measurement.
      const visibleFrame = frame
      const resize = () => {
        const scrollbar = visibleFrame.contentWindow!.innerHeight - frameDocument.documentElement.clientHeight
        visibleFrame.style.height = `${Math.ceil(frameDocument.body.getBoundingClientRect().height) + scrollbar}px`
      }
      this.#resize = new ResizeObserver(resize)
      this.#resize.observe(frameDocument.body)
      resize()
      const pages = [...frameDocument.querySelectorAll<HTMLElement>(".h2p-page")]
      return Object.freeze({
        pageCount: report.pageCount,
        pages: Object.freeze(pages),
        durationMs: report.diagnostics.performance.totalMs,
        report,
        frame,
        printDocument
      })
    } catch (error) {
      frame?.remove()
      if (this.#frame === frame) this.#frame = undefined
      if (revision !== this.#revision) throw new PaginatedViewSupersededError()
      throw restoreRenderError(restoreTocError(error), "layout")
    } finally {
      task.finish()
      if (this.#task === task) this.#task = undefined
    }
  }

  destroy() {
    this.#task?.cancel(new PaginatedViewSupersededError())
    this.#revision += 1
    this.#removeFrame()
  }

  #removeFrame() {
    this.#resize?.disconnect()
    this.#resize = undefined
    this.#frame?.remove()
    this.#frame = undefined
  }
}
