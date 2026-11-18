// TypeScript source; bundled for the browser runtime.
import { DEFAULT_RENDER_TIMEOUT_MS } from "../../render-task.js"
import type { PaginationMetrics } from "./metrics.js"

const now = () => performance.now()
const messageQueue: Array<() => void> = []
const messageChannel = new MessageChannel()
type UnrefMessagePort = MessagePort & { unref?: () => void }
messageChannel.port1.onmessage = () => messageQueue.shift()?.()
;(messageChannel.port1 as UnrefMessagePort).unref?.()
;(messageChannel.port2 as UnrefMessagePort).unref?.()
export const yieldToTask = (): Promise<void> => new Promise<void>((resolve) => {
  messageQueue.push(resolve)
  messageChannel.port2.postMessage(undefined)
})
const defaultYield = (): Promise<void> => {
  const scheduler = (globalThis as typeof globalThis & {
    scheduler?: { yield?: () => Promise<void> }
  }).scheduler
  if (typeof scheduler?.yield === "function") return scheduler.yield()
  return yieldToTask()
}

export type LayoutBudget = Readonly<{ maxMilliseconds: number; maxOperations: number }>
export type LayoutScheduler = Readonly<{ budget: LayoutBudget; yieldControl: () => Promise<void> }>
type LayoutTask = Readonly<{ source?: Element }>

export class LayoutRun<Task extends LayoutTask> {
  readonly #tasks: Task[]
  readonly #execute: (task: Task) => ReadonlyArray<Task> | void
  readonly #metrics: PaginationMetrics
  readonly #maxOperations: number
  readonly #maxLayoutMs: number
  readonly #startedAt: number
  #totalOperations = 0
  done: boolean

  constructor(
    tasks: ReadonlyArray<Task>,
    execute: (task: Task) => ReadonlyArray<Task> | void,
    metrics: PaginationMetrics,
    limits: Readonly<{ maxOperations?: number; maxLayoutMs?: number }> = {}
  ) {
    this.#tasks = [...tasks].reverse()
    this.#execute = execute
    this.#metrics = metrics
    this.#maxOperations = limits.maxOperations ?? 1_000_000
    this.#maxLayoutMs = limits.maxLayoutMs ?? DEFAULT_RENDER_TIMEOUT_MS
    this.#startedAt = now()
    this.done = this.#tasks.length === 0
  }

  step({ maxMilliseconds, maxOperations }: LayoutBudget) {
    const startedAt = now()
    let operations = 0

    while (this.#tasks.length > 0 && operations < maxOperations) {
      if (operations > 0 && now() - startedAt >= maxMilliseconds) break
      const task = this.#tasks.pop()
      if (!task) break
      const operationStartedAt = now()
      const children = this.#execute(task) ?? []
      const operationMs = now() - operationStartedAt
      if (operationMs > this.#metrics.maxOperationMs) {
        this.#metrics.maxOperationMs = operationMs
        this.#metrics.maxOperationKind = task.source?.tagName.toLowerCase() ?? "control"
      }
      for (let index = children.length - 1; index >= 0; index -= 1) {
        this.#tasks.push(children[index]!)
      }
      operations += 1
      this.#totalOperations += 1
      if (this.#totalOperations > this.#maxOperations) {
        throw new Error(`布局操作超过安全上限 ${this.#maxOperations} 次`)
      }
      if (now() - this.#startedAt >= this.#maxLayoutMs) {
        throw new Error(`布局耗时超过安全上限 ${this.#maxLayoutMs} ms`)
      }
    }

    this.#metrics.operations += operations
    this.done = this.#tasks.length === 0
    return {
      done: this.done,
      operations,
      remaining: this.#tasks.length,
      elapsedMs: now() - startedAt
    }
  }
}

export const cooperativeScheduler = ({
  maxMilliseconds = 12,
  maxOperations = 128,
  yieldControl = defaultYield
}: Partial<LayoutBudget> & { yieldControl?: () => Promise<void> } = {}): LayoutScheduler => ({
  budget: { maxMilliseconds, maxOperations },
  yieldControl
})

export const immediateScheduler: LayoutScheduler = {
  budget: { maxMilliseconds: Number.POSITIVE_INFINITY, maxOperations: Number.POSITIVE_INFINITY },
  yieldControl: () => Promise.resolve()
}

export const completeLayout = async <Task extends LayoutTask>(
  run: LayoutRun<Task>,
  scheduler: LayoutScheduler,
  metrics: PaginationMetrics,
  onBatch?: () => void
) => {
  while (!run.done) {
    const batch = run.step(scheduler.budget)
    onBatch?.()
    metrics.maxBatchMs = Math.max(metrics.maxBatchMs, batch.elapsedMs)
    if (!batch.done) {
      metrics.yields += 1
      await scheduler.yieldControl()
    }
  }
}
