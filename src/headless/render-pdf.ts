import { fileURLToPath } from "node:url"
import { readFile, realpath } from "node:fs/promises"
import path from "node:path"
import puppeteer, { type BrowserContext, type HTTPRequest, type Metrics, type Page } from "puppeteer-core"
import { assertSupportedChromium } from "../browser-support.js"
import { paperSizeMm, type RenderRequest } from "../contract.js"
import {
  decideFailures,
  type FailurePolicy,
  type FailureRecord,
  type ResolvedFailure
} from "../browser/failure-policy.js"
import {
  preparationDocument,
  type ScriptExecutionOptions,
  type StableSnapshot
} from "../browser/source-preparation.js"
import { findChromiumExecutable } from "./chromium.js"
import { restoreTocError, type TocReport } from "../toc.js"
import { addTocOutline } from "./toc-outline.js"

export type PaginationReport = Readonly<{
  pageCount: number
  warnings: ReadonlyArray<string>
  diagnostics?: unknown
  toc?: TocReport
}>

export type RenderOutput = Readonly<{
  bytes: Uint8Array
  report: PaginationReport
}>

export class HeadlessRenderTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`headless PDF 渲染超过 ${timeoutMs} ms`)
    this.name = "HeadlessRenderTimeoutError"
  }
}

export type HeadlessPdfOptions = Readonly<{
  executablePath?: string
  allowRemoteResources?: boolean
  timeoutMs?: number
  signal?: AbortSignal
  scripts?: ScriptExecutionOptions
  failurePolicy?: FailurePolicy
  failurePolicyTimeoutMs?: number
  baseDirectory?: string
}>

const renderRuntimePath = fileURLToPath(new URL("./public/render.js", import.meta.url))

const normalizeReport = (value: unknown): PaginationReport => {
  if (!value || typeof value !== "object") return { pageCount: 0, warnings: [] }
  const report = value as { pageCount?: unknown; warnings?: unknown; diagnostics?: unknown; toc?: TocReport }
  return {
    pageCount: typeof report.pageCount === "number" ? report.pageCount : 0,
    warnings: Array.isArray(report.warnings)
      ? report.warnings.filter((warning): warning is string => typeof warning === "string")
      : [],
    ...(report.diagnostics === undefined ? {} : { diagnostics: report.diagnostics }),
    ...(report.toc ? { toc: report.toc } : {})
  }
}

const withBrowserMetrics = (report: PaginationReport, metrics: Metrics, version: string): PaginationReport => ({
  ...report,
  diagnostics: {
    ...(report.diagnostics && typeof report.diagnostics === "object" ? report.diagnostics : {}),
    browser: { version, performance: metrics }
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
  page.on("request", (request) => void handle(request))
}

const applyResolutions = async (page: Page, resolutions: ReadonlyArray<ResolvedFailure>) => {
  await page.evaluate((items) => {
    for (const { failure, decision } of items) {
      if (!failure.sourceRef || decision.action === "continue" || decision.action === "keep") continue
      const node = [...document.querySelectorAll<HTMLElement>("[data-h2p-source-ref]")]
        .find((element) => element.dataset.h2pSourceRef === failure.sourceRef)
      if (!node) throw new Error(`找不到失败节点：${failure.sourceRef}`)
      if (decision.action === "skip") {
        node.remove()
        continue
      }
      if (decision.action !== "replace") continue
      const template = document.createElement("template")
      template.innerHTML = decision.fragment.html
      node.replaceWith(template.content)
      if (decision.fragment.css) {
        const style = document.createElement("style")
        style.textContent = decision.fragment.css
        document.head.append(style)
      }
    }
  }, resolutions)
}

const prepareSource = async (
  context: BrowserContext,
  html: string,
  options: HeadlessPdfOptions,
  timeoutMs: number
): Promise<Readonly<{ html: string; failures: ReadonlyArray<FailureRecord> }>> => {
  if (!options.scripts?.enabled) return { html, failures: [] }
  const page = await context.newPage()
  try {
    await configurePage(page, options.allowRemoteResources === true, timeoutMs, options.baseDirectory)
    const token = crypto.randomUUID()
    await page.setContent(preparationDocument(
      html,
      token,
      options.scripts,
      options.baseDirectory ? `${localResourceOrigin}/` : undefined
    ), {
      waitUntil: "domcontentloaded",
      timeout: options.scripts.timeoutMs ?? timeoutMs
    })
    const handle = await page.waitForFunction((expected) => {
      const value = (globalThis as typeof globalThis & {
        __H2P_PREPARATION_RESULT__?: StableSnapshot & { token: string }
      }).__H2P_PREPARATION_RESULT__
      return value?.token === expected ? value : undefined
    }, { timeout: (options.scripts.timeoutMs ?? timeoutMs) + 1_000 }, token)
    const snapshot = await handle.jsonValue() as StableSnapshot & { token: string }
    const resolutions = await decideFailures(
      snapshot.failures,
      options.failurePolicy,
      options.failurePolicyTimeoutMs
    )
    if (resolutions.some(({ failure }) => failure.sourceRef)) {
      await page.setContent(snapshot.html, { waitUntil: "domcontentloaded", timeout: timeoutMs })
      await applyResolutions(page, resolutions)
    }
    return {
      html: resolutions.some(({ failure }) => failure.sourceRef) ? await page.content() : snapshot.html,
      failures: resolutions.map(({ failure, decision }) => ({ ...failure, action: decision.action }))
    }
  } finally {
    await page.close()
  }
}

export const renderPdf = async (
  request: RenderRequest,
  options: HeadlessPdfOptions = {}
): Promise<RenderOutput> => {
  const timeoutMs = options.timeoutMs ?? 30_000
  if (options.signal?.aborted) throw options.signal.reason ?? new Error("渲染已中止")
  const browser = await puppeteer.launch({
    executablePath: await findChromiumExecutable(options.executablePath),
    headless: true,
    args: ["--no-first-run", "--no-default-browser-check", "--disable-background-networking"]
  })
  const browserVersion = await browser.version()
  try {
    assertSupportedChromium(browserVersion)
  } catch (error) {
    await browser.close().catch(() => undefined)
    throw error
  }
  let timedOut = false
  const timeout = globalThis.setTimeout(() => {
    timedOut = true
    void browser.close()
  }, timeoutMs)
  const abort = () => void browser.close()
  options.signal?.addEventListener("abort", abort, { once: true })
  try {
    const context = await browser.createBrowserContext()
    const prepared = await prepareSource(context, request.html, options, timeoutMs)
    const page = await context.newPage()
    await configurePage(page, options.allowRemoteResources === true, timeoutMs, options.baseDirectory)
    await page.setContent("<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>", {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    })
    await page.emulateMediaType("print")
    if (options.baseDirectory) {
      await page.evaluate((href) => {
        const base = document.createElement("base")
        base.href = href
        document.head.append(base)
      }, `${localResourceOrigin}/`)
    }
    await page.addScriptTag({ path: renderRuntimePath, type: "module" })
    await page.waitForFunction(() => typeof (globalThis as typeof globalThis & {
      renderForPdf?: unknown
    }).renderForPdf === "function")
    const reportValue = await page.evaluate(async (input) => {
      const render = (globalThis as typeof globalThis & {
        renderForPdf: (value: typeof input) => Promise<unknown>
      }).renderForPdf
      return render(input)
    }, { ...request, html: prepared.html })
    const coreReport = normalizeReport(reportValue)
    const report = withBrowserMetrics({
      ...coreReport,
      warnings: [
        ...coreReport.warnings,
        ...prepared.failures.map((failure) => `${failure.code} 已按 ${failure.action} 继续`)
      ],
      diagnostics: {
        ...(coreReport.diagnostics && typeof coreReport.diagnostics === "object" ? coreReport.diagnostics : {}),
        preparation: { failures: prepared.failures }
      }
    }, await page.metrics(), browserVersion)
    const [baseWidth, baseHeight] = paperSizeMm[request.format]
    const [width, height] = request.landscape ? [baseHeight, baseWidth] : [baseWidth, baseHeight]
    let bytes = await page.pdf({
      width: `${width}mm`,
      height: `${height}mm`,
      printBackground: request.printBackground,
      preferCSSPageSize: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 }
    })
    if (report.toc?.entries.length) {
      const diagnostics = report.diagnostics as { pageGeometry: Parameters<typeof addTocOutline>[4] }
      bytes = await addTocOutline(bytes, page, report.toc, report.pageCount, diagnostics.pageGeometry)
    }
    await context.close()
    if (timedOut) throw new HeadlessRenderTimeoutError(timeoutMs)
    if (options.signal?.aborted) throw options.signal.reason ?? new Error("渲染已中止")
    return { bytes, report }
  } catch (error) {
    if (timedOut) throw new HeadlessRenderTimeoutError(timeoutMs)
    throw restoreTocError(error)
  } finally {
    globalThis.clearTimeout(timeout)
    options.signal?.removeEventListener("abort", abort)
    await browser.close().catch(() => undefined)
  }
}
