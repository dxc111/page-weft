import { constants } from "node:fs"
import { access, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn, type ChildProcess } from "node:child_process"
import { paperSizeMm, type RenderRequest } from "../contract.js"
import { CdpConnection } from "./cdp.js"

const chromeCandidates = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser"
]

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const executable = async () => {
  const candidates = process.env.CHROMIUM_EXECUTABLE_PATH
    ? [process.env.CHROMIUM_EXECUTABLE_PATH]
    : chromeCandidates
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      // Try the next known installation.
    }
  }
  throw new Error("未找到 Chrome/Chromium；请设置 CHROMIUM_EXECUTABLE_PATH")
}

const devtoolsUrl = async (directory: string, child: ChildProcess) => {
  const activePort = path.join(directory, "DevToolsActivePort")
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Chrome 提前退出，状态码 ${child.exitCode}`)
    try {
      const [port, endpoint] = (await readFile(activePort, "utf8")).trim().split("\n")
      if (port && endpoint) return `ws://127.0.0.1:${port}${endpoint}`
    } catch {
      await delay(40)
    }
  }
  throw new Error("等待 Chrome DevTools 启动超时")
}

type Evaluation = {
  readonly result: { readonly value?: unknown }
  readonly exceptionDetails?: { readonly text: string; readonly exception?: { readonly description?: string } }
}

type DomCounters = {
  readonly documents: number
  readonly nodes: number
  readonly jsEventListeners: number
}

type PerformanceMetrics = {
  readonly metrics: ReadonlyArray<{ readonly name: string; readonly value: number }>
}

const readPdfStream = async (connection: CdpConnection, sessionId: string, handle: string) => {
  const chunks: Buffer[] = []
  try {
    let done = false
    while (!done) {
      const chunk = await connection.send<{
        readonly data: string
        readonly base64Encoded?: boolean
        readonly eof?: boolean
      }>("IO.read", { handle, size: 1024 * 1024 }, sessionId)
      chunks.push(Buffer.from(chunk.data, chunk.base64Encoded ? "base64" : "utf8"))
      done = chunk.eof === true
    }
    return Uint8Array.from(Buffer.concat(chunks))
  } finally {
    await connection.send("IO.close", { handle }, sessionId).catch(() => undefined)
  }
}

const browserDiagnostics = (dom: DomCounters, performance: PerformanceMetrics) => {
  const selected = new Set([
    "Documents",
    "Frames",
    "JSEventListeners",
    "Nodes",
    "LayoutCount",
    "RecalcStyleCount",
    "LayoutDuration",
    "RecalcStyleDuration",
    "ScriptDuration",
    "TaskDuration",
    "JSHeapUsedSize",
    "JSHeapTotalSize"
  ])
  return {
    dom,
    performance: Object.fromEntries(
      performance.metrics
        .filter(({ name }) => selected.has(name))
        .map(({ name, value }) => [name, value])
    )
  }
}

const attachBrowserDiagnostics = (value: unknown, browser: unknown) => {
  if (!value || typeof value !== "object") return value
  const report = value as Record<string, unknown>
  const diagnostics = report.diagnostics
  report.diagnostics = {
    ...(diagnostics && typeof diagnostics === "object" ? diagnostics : {}),
    browser
  }
  return report
}

const waitForRenderSurface = async (connection: CdpConnection, sessionId: string) => {
  const deadline = Date.now() + 8_000
  while (Date.now() < deadline) {
    const evaluation = await connection.send<Evaluation>(
      "Runtime.evaluate",
      { expression: "document.readyState === 'complete' && typeof globalThis.renderForPdf === 'function'", returnByValue: true },
      sessionId
    )
    if (evaluation.result.value === true) return
    await delay(30)
  }
  throw new Error("分页脚本加载超时")
}

export class ChromeBrowser {
  private constructor(
    readonly connection: CdpConnection,
    readonly child: ChildProcess,
    readonly profileDirectory: string
  ) {}

  static async launch() {
    const profileDirectory = await mkdtemp(path.join(tmpdir(), "html2pdf-studio-"))
    const child = spawn(await executable(), [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDirectory}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--force-color-profile=srgb",
      "about:blank"
    ], { stdio: "ignore" })

    try {
      const connection = await CdpConnection.connect(await devtoolsUrl(profileDirectory, child))
      return new ChromeBrowser(connection, child, profileDirectory)
    } catch (error) {
      child.kill("SIGTERM")
      await rm(profileDirectory, { recursive: true, force: true })
      throw error
    }
  }

  async render(request: RenderRequest, renderUrl: string, signal?: AbortSignal) {
    const { targetId } = await this.connection.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank"
    })
    const { sessionId } = await this.connection.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true
    })
    const cancel = () => {
      void this.connection.send("Runtime.terminateExecution", {}, sessionId).catch(() => undefined)
      void this.connection.send("Target.closeTarget", { targetId }).catch(() => undefined)
    }
    signal?.addEventListener("abort", cancel, { once: true })

    try {
      if (signal?.aborted) throw signal.reason ?? new Error("渲染已中止")
      await this.connection.send("Page.enable", {}, sessionId)
      await this.connection.send("Runtime.enable", {}, sessionId)
      await this.connection.send("Performance.enable", {}, sessionId)
      await this.connection.send("Emulation.setEmulatedMedia", { media: "print" }, sessionId)
      await this.connection.send("Page.navigate", { url: renderUrl }, sessionId)
      await waitForRenderSurface(this.connection, sessionId)
      await this.connection.send("Network.enable", {}, sessionId)
      await this.connection.send("Network.setBlockedURLs", { urls: ["http://*", "https://*"] }, sessionId)

      const evaluation = await this.connection.send<Evaluation>("Runtime.evaluate", {
        expression: `globalThis.renderForPdf(${JSON.stringify(request)})`,
        awaitPromise: true,
        returnByValue: true
      }, sessionId)
      if (evaluation.exceptionDetails) {
        throw new Error(evaluation.exceptionDetails.exception?.description ?? evaluation.exceptionDetails.text)
      }
      await this.connection.send("HeapProfiler.collectGarbage", {}, sessionId)
      const [domCounters, performanceMetrics] = await Promise.all([
        this.connection.send<DomCounters>("Memory.getDOMCounters", {}, sessionId),
        this.connection.send<PerformanceMetrics>("Performance.getMetrics", {}, sessionId)
      ])

      const [baseWidth, baseHeight] = paperSizeMm[request.format]
      const [width, height] = request.landscape
        ? [baseHeight / 25.4, baseWidth / 25.4]
        : [baseWidth / 25.4, baseHeight / 25.4]
      const pdf = await this.connection.send<{ stream: string }>("Page.printToPDF", {
        printBackground: request.printBackground,
        paperWidth: width,
        paperHeight: height,
        marginTop: 0,
        marginRight: 0,
        marginBottom: 0,
        marginLeft: 0,
        preferCSSPageSize: true,
        transferMode: "ReturnAsStream"
      }, sessionId)
      return {
        bytes: await readPdfStream(this.connection, sessionId, pdf.stream),
        report: attachBrowserDiagnostics(
          evaluation.result.value,
          browserDiagnostics(domCounters, performanceMetrics)
        )
      }
    } finally {
      signal?.removeEventListener("abort", cancel)
      await this.connection.send("Target.closeTarget", { targetId }).catch(() => undefined)
    }
  }

  async close() {
    await this.connection.send("Browser.close").catch(() => undefined)
    this.connection.close()
    if (this.child.exitCode === null) this.child.kill("SIGTERM")
    await rm(this.profileDirectory, { recursive: true, force: true })
  }
}
