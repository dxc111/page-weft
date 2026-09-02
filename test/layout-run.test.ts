import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { LayoutRun } from "../src/browser/pagination/layout-run.js"
import { createMetrics } from "../src/browser/pagination/metrics.js"

describe("layout safety limits", () => {
  it("stops a run that exceeds its elapsed-time limit", () => {
    const run = new LayoutRun(
      [{}],
      () => undefined,
      createMetrics(),
      { maxLayoutMs: 0 }
    )

    assert.throws(
      () => run.step({ maxMilliseconds: Number.POSITIVE_INFINITY, maxOperations: 1 }),
      /布局耗时超过安全上限 0 ms/
    )
  })
})
