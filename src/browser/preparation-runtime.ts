import { sanitizeSnapshot } from "./sanitize-snapshot.js"
import { cloneRenderedTree } from "./rendered-snapshot.js"
import type { PreparationFailure, StableSnapshot } from "./source-preparation.js"
export { sealSnapshot } from "./snapshot.js"

export const startPreparation = ({ token, readyMode, timeoutMs }: {
  token: string; readyMode: "load" | "signal"; timeoutMs: number
}) => {
  const runtimeGlobal = globalThis as typeof globalThis & { __H2P_PREPARATION_RESULT__?: StableSnapshot & { token: string } }
  const failures: PreparationFailure[] = []
  let loaded = false
  let signalled = readyMode === "load"
  let finished = false
  let timer: ReturnType<typeof setTimeout>
  const refOf = (element: EventTarget | null) => {
    if (!(element instanceof Element)) return undefined
    if (!element.getAttribute("data-h2p-source-ref")) {
      element.setAttribute("data-h2p-source-ref", "prepared-" + (document.querySelectorAll("[data-h2p-source-ref]").length + 1))
    }
    return element.getAttribute("data-h2p-source-ref")
  }
  addEventListener("error", event => {
    const target = event.target
    if (target instanceof Element && target !== document.documentElement) {
      failures.push({
        code: "RESOURCE_ERROR", phase: "resource",
        message: "资源加载失败：" + (target.getAttribute("src") || target.getAttribute("href") || target.tagName),
        sourceRef: refOf(target)!, node: { tagName: target.tagName, html: target.outerHTML }
      })
      return
    }
    failures.push({ code: "SCRIPT_ERROR", phase: "script", message: event.message || "输入脚本执行失败" })
  }, true)
  addEventListener("unhandledrejection", event => {
    const reason = event.reason
    failures.push({
      code: "SCRIPT_REJECTION", phase: "script",
      message: reason instanceof Error ? reason.message : String(reason)
    })
  })
  const snapshot = () => {
    if (finished || !loaded || !signalled) return
    finished = true
    clearTimeout(timer)
    document.querySelectorAll("*").forEach(refOf)
    let clone: Document
    try { clone = cloneRenderedTree(document); }
    catch (error) {
      failures.push({ code: "RESOURCE_ERROR", phase: "resource", message: "无法捕获渲染状态：" + String(error) })
      clone = document.cloneNode(true) as Document
    }
    sanitizeSnapshot(clone)
    const result = {
      token,
      html: "<!doctype html>" + clone.documentElement.outerHTML,
      failures
    }
    runtimeGlobal.__H2P_PREPARATION_RESULT__ = result
    parent.postMessage({ type: "html2pdf:prepared", ...result }, "*")
  }
  addEventListener("html2pdf:ready", () => { signalled = true; snapshot(); }, { once: true })
  addEventListener("load", async () => {
    if (document.fonts) await document.fonts.ready
    loaded = true
    snapshot()
  }, { once: true })
  timer = setTimeout(() => {
    if (finished) return
    failures.push({
      code: "SCRIPT_TIMEOUT", phase: "script",
      message: "脚本准备超过 " + timeoutMs + " ms"
    })
    loaded = true
    signalled = true
    snapshot()
  }, timeoutMs)
}
