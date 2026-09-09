export type RenderPhase = "input" | "prepare" | "policy" | "launch" | "layout" | "export" | "render" | "protocol"
const renderErrorCodes = ["INPUT_INVALID", "PREPARATION_FAILED", "POLICY_FAILED",
  "BROWSER_UNSUPPORTED", "RENDER_ABORTED", "RENDER_SUPERSEDED", "RENDER_TIMEOUT",
  "RENDER_FAILED", "REPORT_INVALID", "TOC_INVALID_INPUT", "TOC_MISSING_TARGET", "TOC_NOT_CONVERGED",
  "CONTENT_OVERSIZE", "RESOURCE_FAILED"] as const
export type RenderErrorCode = typeof renderErrorCodes[number]

export class PageweftError extends Error {
  constructor(
    readonly code: RenderErrorCode,
    readonly phase: RenderPhase,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = "PageweftError"
  }
}

export class RenderAbortedError extends PageweftError {
  constructor(reason: unknown) {
    super("RENDER_ABORTED", "render", "渲染已取消", { cause: reason })
    this.name = "RenderAbortedError"
  }
}

export class RenderTimeoutError extends PageweftError {
  constructor(readonly timeoutMs: number) {
    super("RENDER_TIMEOUT", "render", `渲染超过 ${timeoutMs} ms`)
    this.name = "RenderTimeoutError"
  }
}

/** iframe Errors belong to another realm and fail the host's instanceof Error. */
export const restoreRenderError = (error: unknown, phase: RenderPhase): PageweftError => {
  if (error instanceof PageweftError) return error
  const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message : String(error)
  if (error && typeof error === "object" && "code" in error &&
    renderErrorCodes.some((code) => code === error.code)) {
    return new PageweftError(error.code as RenderErrorCode, phase, message, { cause: error })
  }
  return new PageweftError("RENDER_FAILED", phase, message, { cause: error })
}
