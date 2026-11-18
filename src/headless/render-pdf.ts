import { fileURLToPath } from "node:url"
import { readFile, realpath } from "node:fs/promises"
import path from "node:path"
import puppeteer, { type Browser, type BrowserContext, type HTTPRequest, type Metrics, type Page } from "puppeteer-core"
import { assertSupportedChromium } from "../browser-support.js"
import { paperSizeMm, normalizeRenderRequest, type RenderInput } from "../contract.js"
import {
  decideFailures,
  FailurePolicyError,
  type FailureRecord
} from "../browser/failure-policy.js"
import {
  preparationDocument,
  defaultPreparationViewport,
  parseStableSnapshot,
  type StableSnapshot
} from "../browser/source-preparation.js"
import { findChromiumExecutable } from "./chromium.js"
import { restoreTocError } from "../toc.js"
import { addPdfMetadata } from "./print-metadata.js"
import { DEFAULT_RENDER_TIMEOUT_MS, RenderTask } from "../render-task.js"
import { preparationStyleExpression, snapshotExpression } from "./snapshot.js"
import { parseHeadlessOptions, type HeadlessPdfOptions } from "../render-options.js"
export type { HeadlessPdfOptions } from "../render-options.js"
import { RenderTimeoutError, restoreRenderError, type RenderPhase } from "../errors.js"
import { RenderEvents, eventHandler, parseRenderUpdate, type RenderUpdate } from "../render-events.js"

import { parsePaginationReport, type PaginationReport } from "../pagination-report.js"
export type { PaginationReport } from "../pagination-report.js"

export type RenderOutput = Readonly<{
  bytes: Uint8Array
  report: PaginationReport
}>

export class HeadlessRenderTimeoutError extends RenderTimeoutError {
  constructor(timeoutMs: number) {
    super(timeoutMs)
    this.name = "HeadlessRenderTimeoutError"
  }
}

const renderRuntimePath = fileURLToPath(new URL("./public/render.js", import.meta.url))

const withBrowserMetrics = (report: PaginationReport, metrics: Metrics, version: string): PaginationReport => ({
  ...report,
  diagnostics: {
    ...report.diagnostics,
    browser: { version, performance: { ...metrics } }
  }
})

const localResourceOrigin = "http://html2pdf.local"
const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2"
}

const localResource = async (request: HTTPRequest, baseDirectory: string) => {
  const url = new URL(request.url())
  const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "")
  const rootPath = path.resolve(baseDirectory)
  const candidate = path.resolve(rootPath, relative)
  const lexicalRelation = path.relative(rootPath, candidate)
  if (lexicalRelation.startsWith("..") || path.isAbsolute(lexicalRelation)) {
    await request.abort("accessdenied")
    return
  }
  try {
    const [root, target] = await Promise.all([realpath(rootPath), realpath(candidate)])
    const relation = path.relative(root, target)
    if (relation.startsWith("..") || path.isAbsolute(relation)) {
      await request.abort("accessdenied")
      return
    }
    await request.respond({
      status: 200,
      contentType: contentTypes[path.extname(target).toLowerCase()] ?? "application/octet-stream",
      body: await readFile(target)
    })
  } catch {
    await request.respond({ status: 404, body: "Not found" })
  }
}

const requestHandler = (allowRemote: boolean, baseDirectory?: string) => async (request: HTTPRequest) => {
  const url = new URL(request.url())
  if (baseDirectory && url.origin === localResourceOrigin) {
    await localResource(request, baseDirectory)
  } else if (url.protocol === "file:" || (!allowRemote && (url.protocol === "http:" || url.protocol === "https:"))) {
    await request.abort("blockedbyclient")
  } else {
    await request.continue()
  }
}

const configurePage = async (
  page: Page,
  allowRemote: boolean,
  timeoutMs: number,
  baseDirectory?: string
) => {
  page.setDefaultTimeout(timeoutMs)
  page.setDefaultNavigationTimeout(timeoutMs)
  await page.setRequestInterception(true)
  const handle = requestHandler(allowRemote, baseDirectory)
  page.on("request", (request) => {
    void handle(request).catch(async () => {
      if (!request.isInterceptResolutionHandled()) await request.abort("failed").catch(() => undefined)
    })
  })
}

const prepareSource = async (
  context: BrowserContext,
  html: string,
  css: string,
  options: HeadlessPdfOptions,
  timeoutMs: number,
  events: RenderEvents
): Promise<Readonly<{ html: string; failures: ReadonlyArray<FailureRecord> }>> => {
  const page = await context.newPage()
  try {
    await configurePage(page, options.allowRemoteResources === true, timeoutMs, options.baseDirectory)
    if (!options.scripts?.enabled) {
      await page.setJavaScriptEnabled(false)
      return { html: await page.evaluate<[], () => string>(snapshotExpression(html)), failures: [] }
    }
    const token = crypto.randomUUID()
    if (events.enabled) {
      await page.exposeFunction("__H2P_PREPARATION_ISSUE__", (value: { token?: unknown; event?: unknown }) => {
        if (value?.token === token) events.update(parseRenderUpdate(value.event))
      })
    }
    await page.setViewport(options.scripts.viewport ?? defaultPreparationViewport)
    await page.setContent(preparationDocument(
      await page.evaluate<[], () => string>(preparationStyleExpression(html)),
      token,
      options.scripts,
      options.baseDirectory ? `${localResourceOrigin}/` : options.baseUrl,
      css
    ), {
      waitUntil: "domcontentloaded",
      timeout: options.scripts.timeoutMs ?? timeoutMs
    })
    const handle = await page.waitForFunction((expected) => {
      const value = (globalThis as typeof globalThis & {
        __H2P_PREPARATION_RESULT__?: StableSnapshot & { token: string }
      }).__H2P_PREPARATION_RESULT__
      return value?.token === expected ? value : undefined
    }, { timeout: (options.scripts.timeoutMs ?? 5_000) + 1_000 }, token)
    const snapshot = parseStableSnapshot(await handle.jsonValue())
    const resolutions = await decideFailures(
      snapshot.failures,
      options.failurePolicy,
      options.failurePolicyTimeoutMs,
      options.signal,
      events.enabled ? events.update : undefined
    )
    // Snapshot and fallback application must not execute source event handlers.
    await page.setJavaScriptEnabled(false)
    try {
      return {
        html: await page.evaluate<[], () => string>(snapshotExpression(snapshot.html, resolutions)),
        failures: resolutions.map(({ failure, decision }) => ({ ...failure, action: decision.action }))
      }
    } catch (error) {
      throw new FailurePolicyError(error instanceof Error ? error.message : String(error))
    }
  } finally {
    await page.close()
  }
}

export const renderPdf = async (
  input: RenderInput,
  options: HeadlessPdfOptions = {}
): Promise<RenderOutput> => {
  const events = new RenderEvents(eventHandler(options))
  try {
    const output = await renderPdfTask(input, options, events)
    events.complete("pdf", output.report.pageCount, output.report.warnings, output.report.diagnostics.warningCount)
    return output
  } catch (error) { throw events.fail(error, "render") }
}

const renderPdfTask = async (input: RenderInput, options: HeadlessPdfOptions, events: RenderEvents): Promise<RenderOutput> => {
  const startedAt = performance.now()
  const request = normalizeRenderRequest(input)
  options = parseHeadlessOptions(options)
  const timeoutMs = options.timeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS
  const task = new RenderTask(timeoutMs, new HeadlessRenderTimeoutError(timeoutMs), options.signal, startedAt)
  events.bind(task.signal)
  let browser: Browser | undefined
  let phase: RenderPhase = "launch"
  try {
    events.update({ type: "stage", stage: "prepare" })
    const executablePath = await task.wait(() => findChromiumExecutable(options.executablePath))
    browser = await task.wait(() => puppeteer.launch({
      executablePath, headless: true, timeout: task.remainingMs, protocolTimeout: timeoutMs, signal: task.signal,
      args: ["--no-first-run", "--no-default-browser-check", "--disable-background-networking"]
    }), (late) => late.close())
    const browserVersion = await task.wait(() => browser!.version())
    assertSupportedChromium(browserVersion)
    const context = await task.wait(() => browser!.createBrowserContext(), (late) => late.close())
    phase = "prepare"
    const prepared = await task.wait(() => prepareSource(context, request.html, request.css, { ...options, signal: task.signal }, task.remainingMs, events))
    phase = "layout"
    events.update({ type: "stage", stage: "layout" })
    const page = await task.wait(() => context.newPage(), (late) => late.close())
    await configurePage(page, options.allowRemoteResources === true, task.remainingMs, options.baseDirectory)
    await page.setContent("<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>", {
      waitUntil: "domcontentloaded",
      timeout: task.remainingMs, signal: task.signal
    })
    await page.emulateMediaType("print")
    if (options.baseDirectory || options.baseUrl) {
      await page.evaluate((href) => {
        const base = document.createElement("base")
        base.href = href
        document.head.append(base)
      }, options.baseDirectory ? `${localResourceOrigin}/` : options.baseUrl!)
    }
    await page.addScriptTag({ path: renderRuntimePath, type: "module" })
    await page.waitForFunction(() => typeof (globalThis as typeof globalThis & {
      renderForPdf?: unknown
    }).renderForPdf === "function")
    if (events.enabled) await page.exposeFunction("__H2P_RENDER_UPDATE__", (value: unknown) => events.update(parseRenderUpdate(value)))
    const rendered = await task.wait(() => page.evaluate(async ({ input, observe }) => {
      const render = (globalThis as typeof globalThis & {
        renderForPdf: (value: typeof input, onUpdate?: (event: RenderUpdate) => Promise<void>) => Promise<unknown>
      }).renderForPdf
      const onUpdate = observe ? (event: RenderUpdate) => (globalThis as typeof globalThis & {
        __H2P_RENDER_UPDATE__: (event: RenderUpdate) => Promise<void>
      }).__H2P_RENDER_UPDATE__(event) : undefined
      try {
        return { ok: true as const, report: await render(input, onUpdate) }
      } catch (error) {
        // CDP derives Error names from constructor names, which minification changes.
        if (error instanceof Error) return {
          ok: false as const, error: { name: error.name, message: error.message, stack: error.stack,
            ...("code" in error ? { code: error.code } : {}) }
        }
        throw error
      }
    }, { input: { ...request, html: prepared.html, css: options.scripts?.enabled ? "" : request.css }, observe: events.enabled }))
    if (!rendered.ok) throw restoreTocError(rendered.error)
    const coreReport = parsePaginationReport(rendered.report)
    const report = withBrowserMetrics({
      ...coreReport,
      warnings: [
        ...coreReport.warnings,
        ...prepared.failures.map((failure) => `${failure.code}：宿主决定 ${failure.action}`)
      ],
      diagnostics: {
        ...coreReport.diagnostics,
        warningCount: coreReport.diagnostics.warningCount + prepared.failures.length,
        preparation: { failures: prepared.failures }
      }
    }, await page.metrics(), browserVersion)
    const [baseWidth, baseHeight] = paperSizeMm[request.format]
    phase = "export"
    events.update({ type: "stage", stage: "export" })
    const [width, height] = request.landscape ? [baseHeight, baseWidth] : [baseWidth, baseHeight]
    let bytes = await task.wait(() => page.pdf({
      width: `${width}mm`,
      height: `${height}mm`,
      printBackground: request.printBackground,
      preferCSSPageSize: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 }, timeout: task.remainingMs
    }))
    const outline = report.outline ?? (request.outline === false ? undefined : report.toc?.entries)
    if (outline?.length || report.pageLabels || report.diagnostics.pageGeometry.pages) {
      bytes = await task.wait(() => addPdfMetadata(bytes, page, { outline: outline ?? [], pageCount: report.pageCount,
        geometry: report.diagnostics.pageGeometry, pageLabels: report.pageLabels }))
    }
    await context.close()
    task.check()
    return { bytes, report }
  } catch (error) {
    if (task.signal.aborted) throw task.signal.reason
    throw restoreRenderError(restoreTocError(error), phase)
  } finally {
    task.finish()
    await browser?.close().catch(() => undefined)
  }
}
