import type { RenderIssue, RenderUpdate } from "../render-events.js"

export type RenderUpdateSink = (event: RenderUpdate) => void | Promise<void>

/** Serialize cross-process notifications and drain them before the runtime returns or throws. */
export class RenderUpdates {
  #pending = Promise.resolve()
  #failure: unknown
  #failed = false
  #lastProgressAt = -Infinity
  #lastPass = 0
  pass = 1
  constructor(private readonly sink?: RenderUpdateSink) {}

  emit(event: RenderUpdate) {
    if (!this.sink) return
    this.#pending = this.#pending.then(() => this.sink!(event)).catch(error => {
      if (!this.#failed) { this.#failure = error; this.#failed = true }
    })
  }

  progress(currentPage: number, force = false) {
    const now = performance.now()
    if (!force && this.pass === this.#lastPass && now - this.#lastProgressAt < 100) return
    this.#lastProgressAt = now
    this.#lastPass = this.pass
    this.emit({ type: "progress", stage: "layout", pass: this.pass, currentPage })
  }

  warn(warnings: string[], code: string, message: string,
    details: Partial<Pick<RenderIssue, "sourceRef" | "page" | "action">> = {}) {
    warnings.push(message)
    this.emit({ type: "issue", issue: { code, message, phase: "layout", action: "continue", pass: this.pass, ...details } })
  }

  async flush() {
    await this.#pending
    if (this.#failed) throw this.#failure
  }
}

export const warn = (warnings: string[], events: RenderUpdates | undefined, code: string, message: string,
  details?: Partial<Pick<RenderIssue, "sourceRef" | "page" | "action">>) => {
  if (events) events.warn(warnings, code, message, details)
  else warnings.push(message)
}
