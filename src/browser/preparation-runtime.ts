import { sanitizeSnapshot } from "./sanitize-snapshot.js"
import { bindPreparedStyle, captureRenderedStyles, captureStyle, cloneRenderedTree, hasUnresolvedImport, prepareStyle } from "./rendered-snapshot.js"
export { prepareStyleDocument } from "./rendered-snapshot.js"
import type { PreparationFailure, StableSnapshot } from "./source-preparation.js"
export { sealSnapshot } from "./snapshot.js"

export const startPreparation = ({ token, readyMode, timeoutMs, css }: {
  token: string; readyMode: "load" | "signal"; timeoutMs: number; css: string
}) => {
  const prepared = prepareStyle(css, true)
  const requestStyle = new CSSStyleSheet()
  requestStyle.replaceSync(prepared.css)
  bindPreparedStyle(requestStyle, prepared.state)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, requestStyle]
  const boundStyles = new WeakSet<CSSStyleSheet>()
  const bindStyles = () => {
    for (const style of document.querySelectorAll<HTMLStyleElement>("style[data-h2p-prepared-style]")) {
      if (!style.sheet || boundStyles.has(style.sheet)) continue
      boundStyles.add(style.sheet)
      try { bindPreparedStyle(style.sheet, JSON.parse(style.dataset.h2pPreparedStyle!)) }
      catch (error) { failures.push({ code: "RESOURCE_ERROR", phase: "resource", message: "无法准备样式状态：" + String(error) }) }
    }
  }
  // Parser mutations are delivered before the next input script reads CSSOM.
  const stylesObserver = new MutationObserver(bindStyles)
  stylesObserver.observe(document, { childList: true, subtree: true })
  const runtimeGlobal = globalThis as typeof globalThis & { __H2P_PREPARATION_RESULT__?: StableSnapshot & { token: string } }
  const failures: PreparationFailure[] = []
  const refs = new WeakMap<Element, string>()
  let nextRef = 0
  let loaded = false
  let signalled = readyMode === "load"
  let finished = false
  let timer: ReturnType<typeof setTimeout>
  const refOf = (element: EventTarget | null) => {
    if (!(element instanceof Element)) return undefined
    let ref = refs.get(element)
    if (!ref) { ref = `prepared-${++nextRef}`; refs.set(element, ref) }
    element.setAttribute("data-h2p-source-ref", ref)
    return ref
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
    bindStyles()
    stylesObserver.disconnect()
    document.querySelectorAll("*").forEach(refOf)
    let clone: Document
    try {
      clone = cloneRenderedTree(document)
    }
    catch (error) {
      failures.push({ code: "RESOURCE_ERROR", phase: "resource", message: "无法捕获渲染状态：" + String(error) })
      clone = document.cloneNode(true) as Document
      try { captureRenderedStyles(document, clone) }
      catch (error) { failures.push({ code: "RESOURCE_ERROR", phase: "resource", message: "无法捕获样式状态：" + String(error) }) }
    }
    for (const sheet of document.adoptedStyleSheets) {
      if (sheet.disabled) continue
      const style = clone.createElement("style")
      style.media = sheet.media.mediaText
      try {
        style.textContent = captureStyle(sheet, sheet === requestStyle ? prepared.state : undefined)
        if (hasUnresolvedImport(sheet)) style.dataset.h2pUnresolvedImport = ""
      } catch (error) {
        failures.push({ code: "RESOURCE_ERROR", phase: "resource", message: "无法捕获附加样式：" + String(error) })
      }
      clone.body.append(style)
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
