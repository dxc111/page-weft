import { Context, Effect, Layer } from "effect"
import { BrowserStartupError, RenderError, RenderTimeoutError, type RenderRequest } from "./contract.js"
import { ChromeBrowser } from "./chrome/browser.js"

export type PaginationReport = {
  readonly pageCount: number
  readonly warnings: ReadonlyArray<string>
  readonly diagnostics?: unknown
}

export type RenderOutput = {
  readonly bytes: Uint8Array
  readonly report: PaginationReport
}

export interface RenderServiceShape {
  readonly render: (
    request: RenderRequest
  ) => Effect.Effect<RenderOutput, RenderError | RenderTimeoutError>
}

export const RenderService = Context.GenericTag<RenderServiceShape>("html2pdf/RenderService")

export const renderPdf = (request: RenderRequest) =>
  RenderService.pipe(Effect.flatMap((service) => service.render(request)))

const envInteger = (name: string, fallback: number, minimum: number, maximum: number) => {
  const parsed = Number.parseInt(process.env[name] ?? "", 10)
  return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback
}

const renderTimeoutMs = envInteger("RENDER_TIMEOUT_MS", 30_000, 1_000, 120_000)
const renderConcurrency = envInteger("RENDER_CONCURRENCY", 2, 1, 8)
const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

const normalizeReport = (value: unknown): PaginationReport => {
  if (!value || typeof value !== "object") return { pageCount: 0, warnings: [] }
  const report = value as { pageCount?: unknown; warnings?: unknown }
  return {
    pageCount: typeof report.pageCount === "number" ? report.pageCount : 0,
    warnings: Array.isArray(report.warnings)
      ? report.warnings.filter((warning): warning is string => typeof warning === "string")
      : [],
    ...("diagnostics" in report ? { diagnostics: report.diagnostics } : {})
  }
}

export const makeRenderServiceLive = (renderUrl: string) =>
  Layer.scoped(
    RenderService,
    Effect.gen(function* () {
      const browser = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => ChromeBrowser.launch(),
          catch: (cause) => new BrowserStartupError({ message: errorMessage(cause) })
        }),
        (instance) => Effect.tryPromise(() => instance.close()).pipe(Effect.ignore)
      )
      const semaphore = yield* Effect.makeSemaphore(renderConcurrency)

      return RenderService.of({
        render: (request) =>
          Effect.tryPromise({
            try: async (signal) => {
              const output = await browser.render(request, renderUrl, signal)
              return { bytes: output.bytes, report: normalizeReport(output.report) }
            },
            catch: (cause) => new RenderError({ message: errorMessage(cause) })
          }).pipe(
            semaphore.withPermits(1),
            Effect.timeoutFail({
              duration: renderTimeoutMs,
              onTimeout: () =>
                new RenderTimeoutError({ message: `渲染超过 ${renderTimeoutMs} ms，已中止` })
            })
          )
      })
    })
  )
