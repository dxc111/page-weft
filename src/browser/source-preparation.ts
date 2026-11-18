import preparationRuntimeSource from "./preparation-runtime-source.js"
import { abortable } from "../render-task.js"
import { PageweftError } from "../errors.js"
import { prepareStyleDocument } from "./rendered-snapshot.js"
import { parseRenderUpdate } from "../render-events.js"
import type { RenderUpdateSink } from "./render-updates.js"
import { sanitizeMediaHtml } from "./sanitize-snapshot.js"

export type ScriptExecutionOptions = Readonly<{
  enabled?: boolean
  ready?: "load" | "signal"
  timeoutMs?: number
  nonce?: string
  viewport?: Readonly<{ width: number; height: number }>
}>

export const defaultPreparationViewport = Object.freeze({ width: 800, height: 600 })

export type PreparationFailure = Readonly<{
  code: "SCRIPT_ERROR" | "SCRIPT_REJECTION" | "SCRIPT_TIMEOUT" | "RESOURCE_ERROR"
  phase: "script" | "resource"
  message: string
  sourceRef?: string
  node?: Readonly<{ tagName: string; html: string }>
}>

export type StableSnapshot = Readonly<{
  html: string
  failures: ReadonlyArray<PreparationFailure>
}>

export const parseStableSnapshot = (value: unknown): StableSnapshot => {
  const invalid = () => new PageweftError("PREPARATION_FAILED", "prepare", "脚本准备返回了无效 Stable Snapshot")
  if (!value || typeof value !== "object" || !("html" in value) || typeof value.html !== "string" ||
    !("failures" in value) || !Array.isArray(value.failures)) throw invalid()
  const failures = value.failures.map((failure: unknown): PreparationFailure => {
    if (!failure || typeof failure !== "object" || !("code" in failure) || !("phase" in failure) ||
      !("message" in failure) || typeof failure.message !== "string" || typeof failure.code !== "string" ||
      !["SCRIPT_ERROR", "SCRIPT_REJECTION", "SCRIPT_TIMEOUT", "RESOURCE_ERROR"].includes(failure.code) ||
      failure.phase !== (failure.code === "RESOURCE_ERROR" ? "resource" : "script")) throw invalid()
    if ("sourceRef" in failure && (typeof failure.sourceRef !== "string" || !failure.sourceRef)) throw invalid()
    if ("node" in failure && (!failure.node || typeof failure.node !== "object" ||
      !("tagName" in failure.node) || typeof failure.node.tagName !== "string" ||
      !("html" in failure.node) || typeof failure.node.html !== "string")) throw invalid()
    return { ...failure } as PreparationFailure
  })
  return { html: value.html, failures }
}

export class SourcePreparationError extends PageweftError {
  constructor(readonly failures: ReadonlyArray<PreparationFailure>) {
    super("PREPARATION_FAILED", "prepare", failures.map((failure) => failure.message).join("；") || "输入脚本准备失败")
    this.name = "SourcePreparationError"
  }
}

export const preparationDocument = (
  html: string,
  token: string,
  options: ScriptExecutionOptions,
  baseUrl?: string,
  css = ""
) => {
  const escapedBaseUrl = baseUrl?.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
  const settings = JSON.stringify({ token, readyMode: options.ready ?? "load", timeoutMs: options.timeoutMs ?? 5_000, css }).replaceAll("<", "\\u003c")
  const script = `(() => { ${preparationRuntimeSource};PageweftPreparation.startPreparation(${settings}) })()`
  const bootstrap = `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'; object-src 'none'">${escapedBaseUrl ? `<base href="${escapedBaseUrl}">` : ""}<script data-h2p-preparation>${script}</script>`
  if (/<head(?:\s[^>]*)?>/i.test(html)) return html.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${bootstrap}`)
  if (/<html(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<html(?:\s[^>]*)?>/i, (root) => `${root}<head>${bootstrap}</head>`)
  }
  return `<!doctype html><html><head>${bootstrap}</head><body>${html}</body></html>`
}

export const prepareSourceHtml = async (
  html: string,
  options: ScriptExecutionOptions | undefined,
  signal?: AbortSignal,
  baseUrl?: string,
  css = "",
  onUpdate?: RenderUpdateSink
): Promise<StableSnapshot> => {
  signal?.throwIfAborted()
  if (!options?.enabled) return { html, failures: [] }
  const token = crypto.randomUUID()
  const frame = document.createElement("iframe")
  const viewport = options.viewport ?? defaultPreparationViewport
  frame.style.cssText = `position:absolute;left:-100000px;top:0;width:${viewport.width}px;height:${viewport.height}px;border:0;visibility:hidden`
  frame.setAttribute("aria-hidden", "true")
  frame.tabIndex = -1
  frame.sandbox.add("allow-scripts")
  const timeoutMs = options.timeoutMs ?? 5_000
  let receive: ((event: MessageEvent) => void) | undefined
  let timeout: number | undefined
  const result = new Promise<StableSnapshot>((resolve, reject) => {
    timeout = window.setTimeout(() => reject(new SourcePreparationError([{
      code: "SCRIPT_TIMEOUT",
      phase: "script",
      message: `脚本准备超过 ${timeoutMs} ms，隔离页面未返回 Stable Snapshot`
    }])), timeoutMs + 1_000)
    receive = (event: MessageEvent) => {
      const value = event.data as { type?: unknown; token?: unknown; html?: unknown; failures?: unknown; event?: unknown }
      if (event.source !== frame.contentWindow || !value || typeof value !== "object" ||
        value.token !== token) return
      if (value.type === "html2pdf:issue") {
        try { void Promise.resolve(onUpdate?.(parseRenderUpdate(value.event))).catch(reject) }
        catch (error) { reject(error) }
        return
      }
      if (value.type !== "html2pdf:prepared") return
      window.clearTimeout(timeout)
      window.removeEventListener("message", receive!)
      try { resolve(parseStableSnapshot(value)) }
      catch (error) { reject(error) }
    }
    window.addEventListener("message", receive)
  })
  const prepared = preparationDocument(prepareStyleDocument(sanitizeMediaHtml(html)), token, options, baseUrl, css)
  if (options.nonce) {
    const source = new DOMParser().parseFromString(prepared, 'text/html')
    source.querySelectorAll('script').forEach(script => script.setAttribute('nonce', options.nonce!))
    frame.srcdoc = `<!doctype html>${source.documentElement.outerHTML}`
  } else frame.srcdoc = prepared
  document.body.append(frame)
  try {
    return await (signal ? abortable(signal, () => result) : result)
  } finally {
    window.clearTimeout(timeout)
    if (receive) window.removeEventListener("message", receive)
    frame.remove()
  }
}
