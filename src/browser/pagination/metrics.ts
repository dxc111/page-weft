// TypeScript source; bundled for the browser runtime.
const clock = () => performance.now()

export const createMetrics = () => ({
  startedAt: clock(),
  prepareMs: 0,
  layoutMs: 0,
  materializeMs: 0,
  totalMs: 0,
  operations: 0,
  yields: 0,
  maxBatchMs: 0,
  maxOperationMs: 0,
  maxOperationKind: "",
  fitChecks: 0,
  geometryReads: 0,
  deepVisualScans: 0,
  materializedFragments: 0,
  pagesCreated: 0,
  maxPageNodes: 0
})

export type PaginationMetrics = ReturnType<typeof createMetrics>
type TimedMetric = "prepareMs" | "layoutMs" | "materializeMs"

export const measure = async <T>(
  metrics: PaginationMetrics,
  key: TimedMetric,
  action: () => T | Promise<T>
): Promise<T> => {
  const startedAt = clock()
  try {
    return await action()
  } finally {
    metrics[key] += clock() - startedAt
  }
}

export const finishMetrics = (metrics: PaginationMetrics, pages: ReadonlyArray<HTMLElement>) => {
  metrics.totalMs = clock() - metrics.startedAt
  metrics.maxPageNodes = pages.reduce(
    (maximum, page) => Math.max(maximum, page.querySelectorAll("*").length),
    0
  )
  return {
    prepareMs: Number(metrics.prepareMs.toFixed(2)),
    layoutMs: Number(metrics.layoutMs.toFixed(2)),
    materializeMs: Number(metrics.materializeMs.toFixed(2)),
    totalMs: Number(metrics.totalMs.toFixed(2)),
    operations: metrics.operations,
    yields: metrics.yields,
    maxBatchMs: Number(metrics.maxBatchMs.toFixed(2)),
    maxOperationMs: Number(metrics.maxOperationMs.toFixed(2)),
    maxOperationKind: metrics.maxOperationKind,
    fitChecks: metrics.fitChecks,
    geometryReads: metrics.geometryReads,
    deepVisualScans: metrics.deepVisualScans,
    materializedFragments: metrics.materializedFragments,
    pagesCreated: metrics.pagesCreated,
    maxPageNodes: metrics.maxPageNodes
  }
}
