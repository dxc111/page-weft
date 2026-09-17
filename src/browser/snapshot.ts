import type { ResolvedFailure } from "./failure-policy.js"
import { sanitizeSnapshot } from "./sanitize-snapshot.js"

const applyDecisions = (doc: Document, resolutions: ReadonlyArray<ResolvedFailure>) => {
  const final = new Map<string, ResolvedFailure>()
  for (const { failure, decision } of resolutions) {
    if (failure.sourceRef) {
      final.delete(failure.sourceRef)
      final.set(failure.sourceRef, { failure, decision })
    }
  }
  const nodes = new Map([...doc.querySelectorAll<HTMLElement>("[data-h2p-source-ref]")]
    .map(node => [node.dataset.h2pSourceRef!, node]))
  const changes = [...final.values()].filter(({ decision }) => decision.action !== "keep" && decision.action !== "continue")
  const targets = new Set(changes.map(({ failure }) => {
    const node = nodes.get(failure.sourceRef!)
    if (!node) throw new Error(`找不到失败节点：${failure.sourceRef}`)
    return node
  }))
  for (const node of targets) {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (targets.has(parent)) throw new Error(`失败节点的结构决定冲突：${parent.dataset.h2pSourceRef} / ${node.dataset.h2pSourceRef}`)
    }
  }
  for (const { failure, decision } of final.values()) {
    if (decision.action === "keep" || decision.action === "continue") continue
    const node = nodes.get(failure.sourceRef!)!
    if (decision.action === "skip") { node.remove(); continue }
    if (decision.action !== "replace") throw new Error(`${decision.action} 不能用于 Node Failure`)
    const template = doc.createElement("template")
    template.innerHTML = decision.fragment.html
    sanitizeSnapshot(template.content)
    node.replaceWith(template.content)
    if (decision.fragment.css) {
      const style = doc.createElement("style")
      style.textContent = decision.fragment.css
      doc.head.append(style)
    }
  }
}

export const sealSnapshot = (html: string, resolutions: ReadonlyArray<ResolvedFailure> = []) => {
  const doc = new DOMParser().parseFromString(html, "text/html")
  applyDecisions(doc, resolutions)
  sanitizeSnapshot(doc)
  return `<!doctype html>${doc.documentElement.outerHTML}`
}
