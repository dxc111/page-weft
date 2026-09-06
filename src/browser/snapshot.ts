import type { ResolvedFailure } from "./failure-policy.js"
import { sanitizeSnapshot } from "./sanitize-snapshot.js"

// These functions are self-contained so both adapters run exactly the same DOM code.
const applyDecisions = (doc: Document, resolutions: ReadonlyArray<ResolvedFailure>, sanitize: typeof sanitizeSnapshot) => {
  for (const { failure, decision } of resolutions) {
    if (!failure.sourceRef) continue
    const node = [...doc.querySelectorAll<HTMLElement>("[data-h2p-source-ref]")]
      .find((element) => element.dataset.h2pSourceRef === failure.sourceRef)
    if (!node) throw new Error(`找不到失败节点：${failure.sourceRef}`)
    if (decision.action === "keep" || decision.action === "continue") continue
    if (decision.action === "skip") { node.remove(); continue }
    if (decision.action !== "replace") throw new Error(`${decision.action} 不能用于 Node Failure`)
    const template = doc.createElement("template")
    template.innerHTML = decision.fragment.html
    sanitize(template.content)
    node.replaceWith(template.content)
    if (decision.fragment.css) {
      const style = doc.createElement("style")
      style.textContent = decision.fragment.css
      doc.head.append(style)
    }
  }
}

const resolveSnapshot = (
  html: string,
  resolutions: ReadonlyArray<ResolvedFailure>,
  sanitize: typeof sanitizeSnapshot,
  apply: typeof applyDecisions
) => {
  const doc = new DOMParser().parseFromString(html, "text/html")
  apply(doc, resolutions, sanitize)
  sanitize(doc)
  return `<!doctype html>${doc.documentElement.outerHTML}`
}

export const sealSnapshot = (html: string, resolutions: ReadonlyArray<ResolvedFailure> = []) =>
  resolveSnapshot(html, resolutions, sanitizeSnapshot, applyDecisions)

/** CDP evaluates trusted functions with JSON-encoded data, never interpolated HTML code. */
export const snapshotExpression = (html: string, resolutions: ReadonlyArray<ResolvedFailure> = []) =>
  `(${resolveSnapshot.toString()})(${JSON.stringify(html)},${JSON.stringify(resolutions)},(${sanitizeSnapshot.toString()}),(${applyDecisions.toString()}))`
