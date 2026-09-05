import type { RenderRequest } from "../contract.js"
import { assertSupportedChromium } from "../browser-support.js"
import type { OversizeMode, PaperFormat } from "../render-model.js"
import type { PaginationReport } from "./pagination/paginator.js"
import { browserRuntimeKey, type BrowserRuntimeWindow } from "./browser-protocol.js"
import { handlePreparationFailures, type FailurePolicy } from "./failure-policy.js"
import browserRuntimeSource from "./runtime-source.js"
import { prepareSourceHtml, type ScriptExecutionOptions } from "./source-preparation.js"
import { restoreTocError, type TocOptions } from "../toc.js"

export type PaginatedViewSource = string | Element | DocumentFragment
export type PaginatedViewRequest = Readonly<{
  source: PaginatedViewSource
  css: string
  format: PaperFormat
  landscape: boolean
  marginMm: number
  oversizeMode: OversizeMode
  toc?: boolean | TocOptions
  scripts?: ScriptExecutionOptions
  failurePolicy?: FailurePolicy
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
}>

export class PaginatedViewSupersededError extends Error {
  constructor() {
    super("浏览器分页已被更新的 render 请求取代")
    this.name = "PaginatedViewSupersededError"
  }
}

const htmlFrom = (source: PaginatedViewSource) => {
  if (typeof source === "string") return source
  if (source instanceof Element) return source.outerHTML
  const container = document.createElement("div")
  container.append(source.cloneNode(true))
  return container.innerHTML
}

const waitForFrame = (frame: HTMLIFrameElement) => new Promise<void>((resolve, reject) => {
  frame.addEventListener("load", () => resolve(), { once: true })
  frame.addEventListener("error", () => reject(new Error("浏览器视图 iframe 加载失败")), { once: true })
})

const loadRuntime = async (frame: HTMLIFrameElement) => {
  const frameDocument = frame.contentDocument
  const frameWindow = frame.contentWindow as BrowserRuntimeWindow | null
  if (!frameDocument || !frameWindow) throw new Error("无法访问浏览器视图 iframe")
  const runtimeUrl = URL.createObjectURL(new Blob([browserRuntimeSource], { type: "text/javascript" }))
  const script = frameDocument.createElement("script")
  script.type = "module"
  script.src = runtimeUrl
  const loaded = new Promise<void>((resolve, reject) => {
    script.addEventListener("load", () => resolve(), { once: true })
    script.addEventListener("error", () => reject(new Error("无法加载内嵌浏览器运行时")), { once: true })
  })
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

const duration = (report: PaginationReport) => {
  const value = report.diagnostics.performance
  if (!value || typeof value !== "object" || !("totalMs" in value)) return 0
  return typeof value.totalMs === "number" ? value.totalMs : 0
}

export class PaginatedView {
  readonly #container: Element
  readonly #options: PaginatedViewOptions
  #frame: HTMLIFrameElement | undefined
  #revision = 0

  constructor(container: Element, options: PaginatedViewOptions = {}) {
    assertSupportedChromium(navigator.userAgent)
    this.#container = container
    this.#options = options
  }

  async render(request: PaginatedViewRequest): Promise<PaginatedViewResult> {
    const revision = ++this.#revision
    this.#removeFrame()
    const current = () => {
      if (revision !== this.#revision) throw new PaginatedViewSupersededError()
    }
    try {
      const prepared = await prepareSourceHtml(htmlFrom(request.source), request.scripts)
      current()
      const snapshot = await handlePreparationFailures(
        prepared,
        request.failurePolicy,
        request.failurePolicyTimeoutMs
      )
      current()
      const {
        source: _source,
        scripts: _scripts,
        failurePolicy: _failurePolicy,
        failurePolicyTimeoutMs: _failurePolicyTimeoutMs,
        ...layout
      } = request
      const frame = document.createElement("iframe")
      frame.title = this.#options.title ?? "HTML 分页视图"
      frame.style.cssText = "display:block;width:100%;min-height:480px;border:0"
      frame.srcdoc = "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>"
      const ready = waitForFrame(frame)
      this.#container.replaceChildren(frame)
      this.#frame = frame
      await ready
      current()
      const runtime = await loadRuntime(frame)
      current()
      const renderRequest: RenderRequest = { ...layout, html: snapshot.html, printBackground: true }
      const coreReport = await runtime.render(renderRequest)
      current()
      const report: PaginationReport = {
        ...coreReport,
        warnings: [
          ...coreReport.warnings,
          ...snapshot.failures.map((failure) => `${failure.code} 已按 ${failure.action} 继续`)
        ],
        diagnostics: {
          ...coreReport.diagnostics,
          preparation: { failures: snapshot.failures }
        }
      }
      const frameDocument = frame.contentDocument
      if (!frameDocument) throw new Error("分页后无法访问浏览器视图")
      frame.style.height = `${Math.ceil(frameDocument.documentElement.scrollHeight)}px`
      const pages = [...frameDocument.querySelectorAll<HTMLElement>(".h2p-page")]
      return Object.freeze({
        pageCount: report.pageCount,
        pages: Object.freeze(pages),
        durationMs: duration(report),
        report,
        frame
      })
    } catch (error) {
      if (revision !== this.#revision) throw new PaginatedViewSupersededError()
      throw restoreTocError(error)
    }
  }

  destroy() {
    this.#revision += 1
    this.#removeFrame()
  }

  #removeFrame() {
    this.#frame?.remove()
    this.#frame = undefined
  }
}
