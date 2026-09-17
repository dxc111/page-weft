import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { LayoutRun } from "../src/browser/pagination/layout-run.js"
import { createMetrics } from "../src/browser/pagination/metrics.js"

describe("layout safety limits", () => {
  it("allows a long document until the ten-minute default deadline", (t) => {
    let elapsed = 0
    t.mock.method(performance, "now", () => elapsed)
    const run = new LayoutRun([{}, {}, {}], () => undefined, createMetrics())
    elapsed = 300_001
    run.step({ maxMilliseconds: Infinity, maxOperations: 1 })
    elapsed = 599_999
    run.step({ maxMilliseconds: Infinity, maxOperations: 1 })
    elapsed = 600_000
    assert.throws(() => run.step({ maxMilliseconds: Infinity, maxOperations: 1 }), /600000 ms/)
  })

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
