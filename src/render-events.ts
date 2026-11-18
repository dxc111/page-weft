import { PageweftError, restoreRenderError, type RenderErrorCode, type RenderPhase } from "./errors.js"

export type RenderStage = "prepare" | "layout" | "export"
export type RenderIssue = Readonly<{
  code: string
  phase: RenderPhase
  message: string
  /** pending means detected; a later notification records the policy's decision. */
  action: "pending" | "continue" | "keep" | "skip" | "replace" | "abort"
  sourceRef?: string
  id?: string
  page?: number
  pass?: number
}>
export type RenderUpdate =
  | Readonly<{ type: "stage"; stage: RenderStage }>
  | Readonly<{ type: "progress"; stage: "layout"; pass: number; currentPage: number }>
  | Readonly<{ type: "issue"; issue: RenderIssue }>
export type RenderErrorInfo = Readonly<{ code: RenderErrorCode; phase: RenderPhase; message: string }>
export type RenderEvent = RenderUpdate
  | Readonly<{ type: "completed"; result: "preview" | "pdf"; pageCount: number;
      warningCount: number; warnings: ReadonlyArray<string> }>
  | Readonly<{ type: "failed" | "cancelled"; error: RenderErrorInfo }>
/** Observers never control rendering. Returned promises are observed, but do not delay the task. */
export type RenderEventHandler = (event: RenderEvent) => void | Promise<void>
export type RenderEventOptions = Readonly<{ onEvent?: RenderEventHandler }>

/** Read the observer before validating input, so valid observers also see input failures. */
export const eventHandler = (options: unknown): RenderEventHandler | undefined =>
  options !== null && typeof options === "object" && "onEvent" in options && typeof options.onEvent === "function"
    ? options.onEvent as RenderEventHandler : undefined

/** Each public invocation owns one publisher; internal pagination passes cannot finish it. */
export class RenderEvents {
  #ended = false
  #signal: AbortSignal | undefined
  constructor(private readonly onEvent: RenderEventHandler | undefined) {}
  get enabled() { return this.onEvent !== undefined }

  bind(signal: AbortSignal) { this.#signal = signal }

  update = (event: RenderUpdate): void => {
    if (!this.#ended && !this.#signal?.aborted) this.#deliver(event)
  }

  complete(result: "preview" | "pdf", pageCount: number, warnings: ReadonlyArray<string> = [], warningCount = warnings.length) {
    if (this.#ended) return
    this.#ended = true
    this.#deliver({ type: "completed", result, pageCount, warnings: Object.freeze([...warnings]), warningCount })
  }

  fail(cause: unknown, phase: RenderPhase): PageweftError {
    const error = restoreRenderError(cause, phase)
    if (!this.#ended) {
      this.#ended = true
      const cancelled = error.code === "RENDER_ABORTED" || error.code === "RENDER_SUPERSEDED"
      this.#deliver({ type: cancelled ? "cancelled" : "failed",
        error: Object.freeze({ code: error.code, phase: error.phase, message: error.message }) })
    }
    return error
  }

  #deliver(event: RenderEvent) {
    if (!this.onEvent) return
    const snapshot = Object.freeze(event.type === "issue" ? { ...event, issue: Object.freeze({ ...event.issue }) } : { ...event })
    const observerFailed = (error: unknown) => console.error("[pageweft:EVENT_OBSERVER_FAILED] onEvent 通知失败", error)
    try {
      // Keep UI/IPC observers out of the render deadline and isolate their errors explicitly.
      void Promise.resolve(this.onEvent(snapshot)).catch(observerFailed)
    } catch (error) { observerFailed(error) }
  }
}

/** Only data updates may cross the browser-to-host seam; terminal events belong to the host. */
export const parseRenderUpdate = (value: unknown): RenderUpdate => {
  const invalid = () => new PageweftError("REPORT_INVALID", "protocol", "无效的渲染进度事件")
  if (!value || typeof value !== "object" || !("type" in value)) throw invalid()
  if (value.type === "stage" && "stage" in value &&
    (value.stage === "prepare" || value.stage === "layout" || value.stage === "export")) {
    return { type: "stage", stage: value.stage }
  }
  if (value.type === "progress" && "stage" in value && value.stage === "layout" &&
    "pass" in value && typeof value.pass === "number" && Number.isSafeInteger(value.pass) && value.pass > 0 &&
    "currentPage" in value && typeof value.currentPage === "number" && Number.isSafeInteger(value.currentPage) && value.currentPage >= 0) {
    return { type: "progress", stage: "layout", pass: value.pass, currentPage: value.currentPage }
  }
  if (value.type === "issue" && "issue" in value && value.issue && typeof value.issue === "object") {
    const issue = value.issue
    if (!("code" in issue) || typeof issue.code !== "string" || !("message" in issue) || typeof issue.message !== "string" ||
      !("phase" in issue) || (issue.phase !== "prepare" && issue.phase !== "layout" && issue.phase !== "export") ||
      !("action" in issue) || typeof issue.action !== "string" || !["pending", "continue", "keep", "skip", "replace", "abort"].includes(issue.action)) throw invalid()
    if ("sourceRef" in issue && typeof issue.sourceRef !== "string") throw invalid()
    if ("id" in issue && typeof issue.id !== "string") throw invalid()
    if ("page" in issue && (typeof issue.page !== "number" || !Number.isSafeInteger(issue.page) || issue.page < 1)) throw invalid()
    if ("pass" in issue && (typeof issue.pass !== "number" || !Number.isSafeInteger(issue.pass) || issue.pass < 1)) throw invalid()
    return { type: "issue", issue: { code: issue.code, phase: issue.phase, message: issue.message,
      action: issue.action as RenderIssue["action"],
      ...("sourceRef" in issue ? { sourceRef: issue.sourceRef as string } : {}),
      ...("id" in issue ? { id: issue.id as string } : {}),
      ...("page" in issue ? { page: issue.page as number } : {}),
      ...("pass" in issue ? { pass: issue.pass as number } : {}) } }
  }
  throw invalid()
}
