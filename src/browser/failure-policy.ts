import {
  SourcePreparationError,
  type PreparationFailure,
  type StableSnapshot
} from "./source-preparation.js"
import { sanitizeSnapshot } from "./sanitize-snapshot.js"

export type FallbackFragment = Readonly<{ html: string; css?: string }>
export type FailureDecision =
  | Readonly<{ action: "abort" | "continue" | "keep" | "skip" }>
  | Readonly<{ action: "replace"; fragment: FallbackFragment }>
export type FailurePolicy = (
  failure: PreparationFailure
) => FailureDecision | Promise<FailureDecision>
export type FailureRecord = PreparationFailure & Readonly<{ action: FailureDecision["action"] }>
export type ResolvedFailure = Readonly<{
  failure: PreparationFailure
  decision: FailureDecision
}>

export type HandledSnapshot = Readonly<{
  html: string
  failures: ReadonlyArray<FailureRecord>
}>

export class FailurePolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "FailurePolicyError"
  }
}

const decisionWithTimeout = async (
  policy: FailurePolicy,
  failure: PreparationFailure,
  timeoutMs: number
) => new Promise<FailureDecision>((resolve, reject) => {
  const timer = globalThis.setTimeout(() => reject(new FailurePolicyError(`Failure Policy 超过 ${timeoutMs} ms`)), timeoutMs)
  Promise.resolve().then(() => policy(failure)).then(
    (decision) => {
      globalThis.clearTimeout(timer)
      resolve(decision)
    },
    (error: unknown) => {
      globalThis.clearTimeout(timer)
      reject(new FailurePolicyError(`Failure Policy 执行失败：${error instanceof Error ? error.message : String(error)}`))
    }
  )
})

const checkedDecision = (value: FailureDecision): FailureDecision => {
  if (!value || typeof value !== "object" || !("action" in value)) {
    throw new FailurePolicyError("Failure Policy 返回了无效决定")
  }
  if (["abort", "continue", "keep", "skip"].includes(value.action)) return value
  if (value.action === "replace" && value.fragment && typeof value.fragment.html === "string") return value
  throw new FailurePolicyError(`Failure Policy 返回了不支持的动作：${String(value.action)}`)
}

export const decideFailures = async (
  failures: ReadonlyArray<PreparationFailure>,
  policy: FailurePolicy | undefined,
  timeoutMs = 1_000
): Promise<ReadonlyArray<ResolvedFailure>> => {
  if (failures.length === 0) return []
  if (!policy) throw new SourcePreparationError(failures)
  const resolved: ResolvedFailure[] = []
  for (const failure of failures) {
    const decision = checkedDecision(await decisionWithTimeout(policy, failure, timeoutMs))
    if (decision.action === "abort") throw new SourcePreparationError([failure])
    if (!failure.sourceRef && decision.action !== "continue") {
      throw new FailurePolicyError(`${decision.action} 不能用于 Document Failure`)
    }
    resolved.push({ failure, decision })
  }
  return Object.freeze(resolved)
}

const sourceNode = (document_: Document, sourceRef: string) =>
  [...document_.querySelectorAll<HTMLElement>("[data-h2p-source-ref]")]
    .find((element) => element.dataset.h2pSourceRef === sourceRef)

const applyNodeDecision = (document_: Document, failure: PreparationFailure, decision: FailureDecision) => {
  if (!failure.sourceRef) throw new FailurePolicyError(`${decision.action} 只能用于 Node Failure`)
  const node = sourceNode(document_, failure.sourceRef)
  if (!node) throw new FailurePolicyError(`找不到失败节点：${failure.sourceRef}`)
  if (decision.action === "keep" || decision.action === "continue") return
  if (decision.action === "skip") {
    node.remove()
    return
  }
  if (decision.action !== "replace") throw new FailurePolicyError(`${decision.action} 不能用于 Node Failure`)
  const template = document_.createElement("template")
  template.innerHTML = decision.fragment.html
  sanitizeSnapshot(template.content)
  node.replaceWith(template.content)
  if (decision.fragment.css) {
    const style = document_.createElement("style")
    style.textContent = decision.fragment.css
    document_.head.append(style)
  }
}

export const handlePreparationFailures = async (
  snapshot: StableSnapshot,
  policy: FailurePolicy | undefined,
  timeoutMs = 1_000
): Promise<HandledSnapshot> => {
  const resolved = await decideFailures(snapshot.failures, policy, timeoutMs)
  if (resolved.length === 0) return { html: snapshot.html, failures: [] }
  const document_ = new DOMParser().parseFromString(snapshot.html, "text/html")
  const records: FailureRecord[] = []
  for (const { failure, decision } of resolved) {
    if (failure.sourceRef) {
      applyNodeDecision(document_, failure, decision)
    }
    records.push({ ...failure, action: decision.action })
  }
  return {
    html: `<!doctype html>${document_.documentElement.outerHTML}`,
    failures: Object.freeze(records)
  }
}
