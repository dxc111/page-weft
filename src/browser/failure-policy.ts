import {
  SourcePreparationError,
  type PreparationFailure,
  type StableSnapshot
} from "./source-preparation.js"
import { sealSnapshot } from "./snapshot.js"
import { PageweftError } from "../errors.js"
import { abortable } from "../render-task.js"
import type { RenderUpdateSink } from "./render-updates.js"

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

export class FailurePolicyError extends PageweftError {
  constructor(message: string) {
    super("POLICY_FAILED", "policy", message)
    this.name = "FailurePolicyError"
  }
}

const decisionWithTimeout = async (
  policy: FailurePolicy,
  failure: PreparationFailure,
  timeoutMs: number,
  signal?: AbortSignal
) => {
  signal?.throwIfAborted()
  let timer: ReturnType<typeof setTimeout> | undefined
  const pending = new Promise<FailureDecision>((resolve, reject) => {
    timer = setTimeout(() => reject(new FailurePolicyError(`Failure Policy 超过 ${timeoutMs} ms`)), timeoutMs)
    Promise.resolve().then(() => {
      signal?.throwIfAborted()
      return policy(failure)
    }).then(resolve, (error: unknown) => reject(
      new FailurePolicyError(`Failure Policy 执行失败：${error instanceof Error ? error.message : String(error)}`)
    ))
  })
  try { return await (signal ? abortable(signal, () => pending) : pending) }
  finally { clearTimeout(timer) }
}

const checkedDecision = (value: FailureDecision): FailureDecision => {
  if (!value || typeof value !== "object" || !("action" in value)) {
    throw new FailurePolicyError("Failure Policy 返回了无效决定")
  }
  if (["abort", "continue", "keep", "skip"].includes(value.action)) return value
  if (value.action === "replace" && value.fragment && typeof value.fragment.html === "string" &&
    (value.fragment.css === undefined || typeof value.fragment.css === "string")) return value
  throw new FailurePolicyError(`Failure Policy 返回了不支持的动作：${String(value.action)}`)
}

export const decideFailures = async (
  failures: ReadonlyArray<PreparationFailure>,
  policy: FailurePolicy | undefined,
  timeoutMs = 1_000,
  signal?: AbortSignal,
  onUpdate?: RenderUpdateSink
): Promise<ReadonlyArray<ResolvedFailure>> => {
  if (failures.length === 0) return []
  const notify = (failure: PreparationFailure, index: number, action: FailureDecision["action"]) => onUpdate?.({ type: "issue",
    issue: { id: `preparation-${index}`, code: failure.code, phase: "prepare", message: failure.message, action,
      ...(failure.sourceRef ? { sourceRef: failure.sourceRef } : {}) } })
  if (!policy) {
    for (const [index, failure] of failures.entries()) await notify(failure, index, "abort")
    throw new SourcePreparationError(failures)
  }
  const resolved: ResolvedFailure[] = []
  for (const [index, failure] of failures.entries()) {
    const decision = checkedDecision(await decisionWithTimeout(policy, failure, timeoutMs, signal))
    if (!failure.sourceRef && decision.action !== "continue" && decision.action !== "abort") {
      throw new FailurePolicyError(`${decision.action} 不能用于 Document Failure`)
    }
    await notify(failure, index, decision.action)
    if (decision.action === "abort") throw new SourcePreparationError([failure])
    resolved.push({ failure, decision })
  }
  return Object.freeze(resolved)
}

export const handlePreparationFailures = async (
  snapshot: StableSnapshot,
  policy: FailurePolicy | undefined,
  timeoutMs = 1_000,
  signal?: AbortSignal,
  onUpdate?: RenderUpdateSink
): Promise<HandledSnapshot> => {
  const resolved = await decideFailures(snapshot.failures, policy, timeoutMs, signal, onUpdate)
  try {
    return {
      html: sealSnapshot(snapshot.html, resolved),
      failures: Object.freeze(resolved.map(({ failure, decision }) => ({ ...failure, action: decision.action })))
    }
  } catch (error) {
    throw new FailurePolicyError(error instanceof Error ? error.message : String(error))
  }
}
