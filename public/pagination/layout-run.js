const now = () => performance.now()
const messageQueue = []
const messageChannel = new MessageChannel()
messageChannel.port1.onmessage = () => messageQueue.shift()?.()
const defaultYield = () => {
  if (typeof globalThis.scheduler?.yield === "function") return globalThis.scheduler.yield()
  return new Promise((resolve) => {
    messageQueue.push(resolve)
    messageChannel.port2.postMessage(undefined)
  })
}

export class LayoutRun {
  constructor(tasks, execute, metrics, limits = {}) {
    this.tasks = [...tasks].reverse()
    this.execute = execute
    this.metrics = metrics
    this.maxOperations = limits.maxOperations ?? 1_000_000
    this.totalOperations = 0
    this.done = this.tasks.length === 0
  }

  step({ maxMilliseconds, maxOperations }) {
    const startedAt = now()
    let operations = 0

    while (this.tasks.length > 0 && operations < maxOperations) {
      if (operations > 0 && now() - startedAt >= maxMilliseconds) break
      const task = this.tasks.pop()
      const operationStartedAt = now()
      const children = this.execute(task) ?? []
      const operationMs = now() - operationStartedAt
      if (operationMs > this.metrics.maxOperationMs) {
        this.metrics.maxOperationMs = operationMs
        this.metrics.maxOperationKind = task.source?.tagName?.toLowerCase() ?? "control"
      }
      for (let index = children.length - 1; index >= 0; index -= 1) {
        this.tasks.push(children[index])
      }
      operations += 1
      this.totalOperations += 1
      if (this.totalOperations > this.maxOperations) {
        throw new Error(`布局操作超过安全上限 ${this.maxOperations} 次`)
      }
    }

    this.metrics.operations += operations
    this.done = this.tasks.length === 0
    return {
      done: this.done,
      operations,
      remaining: this.tasks.length,
      elapsedMs: now() - startedAt
    }
  }
}

export const cooperativeScheduler = ({
  maxMilliseconds = 12,
  maxOperations = 128,
  yieldControl = defaultYield
} = {}) => ({
  budget: { maxMilliseconds, maxOperations },
  yieldControl
})

export const immediateScheduler = {
  budget: { maxMilliseconds: Number.POSITIVE_INFINITY, maxOperations: Number.POSITIVE_INFINITY },
  yieldControl: () => Promise.resolve()
}

export const completeLayout = async (run, scheduler, metrics) => {
  while (!run.done) {
    const batch = run.step(scheduler.budget)
    metrics.maxBatchMs = Math.max(metrics.maxBatchMs, batch.elapsedMs)
    if (!batch.done) {
      metrics.yields += 1
      await scheduler.yieldControl()
    }
  }
}
