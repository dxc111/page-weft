import { sanitizeEmbeddedMedia, sanitizeSnapshot } from "./sanitize-snapshot.js"
import { bindPreparedStyle, captureRenderedStyles, captureStyle, cloneRenderedTree, hasUnresolvedImport, prepareStyle } from "./rendered-snapshot.js"
export { prepareStyleDocument } from "./rendered-snapshot.js"
import type { RenderUpdate } from "../render-events.js"
import type { PreparationFailure, StableSnapshot } from "./source-preparation.js"
export { sealSnapshot } from "./snapshot.js"
export { sanitizeMediaHtml } from "./sanitize-snapshot.js"

export const startPreparation = ({ token, readyMode, timeoutMs, css }: {
  token: string; readyMode: "load" | "signal"; timeoutMs: number; css: string
}) => {
  // CSP blocks network frames/objects; srcdoc inherits the caller's script
  // policy. Remove inserted media at the mutation checkpoint, before its child
  // document can run, while leaving explicitly enabled author scripts alone.
  const mediaObserver = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue
      if (node.matches("iframe, object, embed") && node.parentNode) sanitizeEmbeddedMedia(node.parentNode)
      else sanitizeEmbeddedMedia(node)
    }
  })
  mediaObserver.observe(document, { childList: true, subtree: true })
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
      catch (error) { reportFailure({ code: "RESOURCE_ERROR", phase: "resource", message: "无法准备样式状态：" + String(error) }) }
    }
  }
  // Parser mutations are delivered before the next input script reads CSSOM.
  const stylesObserver = new MutationObserver(bindStyles)
  stylesObserver.observe(document, { childList: true, subtree: true })
  const runtimeGlobal = globalThis as typeof globalThis & {
    __H2P_PREPARATION_RESULT__?: StableSnapshot & { token: string }
    __H2P_PREPARATION_ISSUE__?: (value: { token: string; event: RenderUpdate }) => Promise<void>
  }
  const failures: PreparationFailure[] = []
  let issueDelivery = Promise.resolve()
  let collecting = true
  const reportFailure = (failure: PreparationFailure) => {
    if (!collecting) return
    const id = `preparation-${failures.length}`
    failures.push(failure)
    const event: RenderUpdate = { type: "issue", issue: { id, code: failure.code, phase: "prepare",
      message: failure.message, action: "pending", ...(failure.sourceRef ? { sourceRef: failure.sourceRef } : {}) } }
    parent.postMessage({ type: "html2pdf:issue", token, event }, "*")
    if (runtimeGlobal.__H2P_PREPARATION_ISSUE__) {
      issueDelivery = issueDelivery.then(() => runtimeGlobal.__H2P_PREPARATION_ISSUE__!({ token, event }))
        .catch(error => { console.error("[pageweft:PREPARATION_EVENT_FAILED]", error) })
    }
  }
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
      reportFailure({
        code: "RESOURCE_ERROR", phase: "resource",
        message: "资源加载失败：" + (target.getAttribute("src") || target.getAttribute("href") || target.tagName),
        sourceRef: refOf(target)!, node: { tagName: target.tagName, html: target.outerHTML }
      })
      return
    }
    reportFailure({ code: "SCRIPT_ERROR", phase: "script", message: event.message || "输入脚本执行失败" })
  }, true)
  addEventListener("unhandledrejection", event => {
    const reason = event.reason
    reportFailure({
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
    mediaObserver.disconnect()
    document.querySelectorAll("*").forEach(refOf)
    let clone: Document
    try {
      clone = cloneRenderedTree(document)
    }
    catch (error) {
      reportFailure({ code: "RESOURCE_ERROR", phase: "resource", message: "无法捕获渲染状态：" + String(error) })
      clone = document.cloneNode(true) as Document
      try { captureRenderedStyles(document, clone) }
      catch (error) { reportFailure({ code: "RESOURCE_ERROR", phase: "resource", message: "无法捕获样式状态：" + String(error) }) }
    }
    for (const sheet of document.adoptedStyleSheets) {
      if (sheet.disabled) continue
      const style = clone.createElement("style")
      style.media = sheet.media.mediaText
      try {
        style.textContent = captureStyle(sheet, sheet === requestStyle ? prepared.state : undefined)
        if (hasUnresolvedImport(sheet)) style.dataset.h2pUnresolvedImport = ""
      } catch (error) {
        reportFailure({ code: "RESOURCE_ERROR", phase: "resource", message: "无法捕获附加样式：" + String(error) })
      }
      clone.body.append(style)
    }
    sanitizeSnapshot(clone)
    collecting = false
    const result = {
      token,
      html: "<!doctype html>" + clone.documentElement.outerHTML,
      failures
    }
    const publish = () => {
      runtimeGlobal.__H2P_PREPARATION_RESULT__ = result
      parent.postMessage({ type: "html2pdf:prepared", ...result }, "*")
    }
    // Node receives pending issues before it starts applying failure decisions.
    void issueDelivery.then(publish)
  }
  addEventListener("html2pdf:ready", () => { signalled = true; snapshot(); }, { once: true })
  addEventListener("load", async () => {
    if (document.fonts) await document.fonts.ready
    loaded = true
    snapshot()
  }, { once: true })
  timer = setTimeout(() => {
    if (finished) return
    reportFailure({
      code: "SCRIPT_TIMEOUT", phase: "script",
      message: "脚本准备超过 " + timeoutMs + " ms"
    })
    loaded = true
    signalled = true
    snapshot()
  }, timeoutMs)
}
