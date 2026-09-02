import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  decideFailures,
  FailurePolicyError
} from "../src/browser/failure-policy.js"
import {
  SourcePreparationError,
  type PreparationFailure
} from "../src/browser/source-preparation.js"

const nodeFailure: PreparationFailure = {
  code: "RESOURCE_ERROR",
  phase: "resource",
  message: "missing image",
  sourceRef: "image-1",
  node: { tagName: "IMG", html: '<img src="missing.png">' }
}

describe("Failure Policy", () => {
  it("fails closed when the host provides no policy", async () => {
    await assert.rejects(decideFailures([nodeFailure], undefined), SourcePreparationError)
  })

  it("accepts a declarative replacement without executing it", async () => {
    const result = await decideFailures([nodeFailure], () => ({
      action: "replace",
      fragment: { html: "<p>fallback</p>", css: "p{color:gray}" }
    }))
    assert.equal(result[0]?.decision.action, "replace")
  })

  it("rejects node-only actions for document failures", async () => {
    const documentFailure: PreparationFailure = {
      code: "SCRIPT_TIMEOUT",
      phase: "script",
      message: "ready timeout"
    }
    await assert.rejects(decideFailures([documentFailure], () => ({ action: "skip" })), FailurePolicyError)
  })

  it("aborts when host policy exceeds its own deadline", async () => {
    await assert.rejects(decideFailures(
      [nodeFailure],
      () => new Promise(() => undefined),
      10
    ), /Failure Policy 超过 10 ms/)
  })
})
