import preparationRuntimeSource from "./preparation-runtime-source.js"
import { abortable } from "../render-task.js"
import { PageweftError } from "../errors.js"

export type ScriptExecutionOptions = Readonly<{
  enabled?: boolean
  ready?: "load" | "signal"
  timeoutMs?: number
  nonce?: string
}>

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
  baseUrl?: string
) => {
  const escapedBaseUrl = baseUrl?.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
  const settings = JSON.stringify({ token, readyMode: options.ready ?? "load", timeoutMs: options.timeoutMs ?? 5_000 })
  const script = `(() => { ${preparationRuntimeSource};PageweftPreparation.startPreparation(${settings}) })()`
  const bootstrap = `${escapedBaseUrl ? `<base href="${escapedBaseUrl}">` : ""}<script data-h2p-preparation>${script}</script>`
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
  baseUrl?: string
): Promise<StableSnapshot> => {
  signal?.throwIfAborted()
  if (!options?.enabled) return { html, failures: [] }
  const token = crypto.randomUUID()
  const frame = document.createElement("iframe")
  frame.hidden = true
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
      const value = event.data as { type?: unknown; token?: unknown; html?: unknown; failures?: unknown }
      if (event.source !== frame.contentWindow || value.type !== "html2pdf:prepared" || value.token !== token) return
      window.clearTimeout(timeout)
      window.removeEventListener("message", receive!)
      if (typeof value.html !== "string" || !Array.isArray(value.failures)) {
        reject(new Error("脚本准备返回了无效 Stable Snapshot"))
        return
      }
      resolve({ html: value.html, failures: value.failures as ReadonlyArray<PreparationFailure> })
    }
    window.addEventListener("message", receive)
  })
  const prepared = preparationDocument(html, token, options, baseUrl)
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
