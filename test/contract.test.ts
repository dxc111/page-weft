import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { Effect, Exit } from "effect"
import { decodeRenderRequest, exampleRequest } from "../src/contract.js"

describe("render request contract", () => {
  it("accepts a complete render request", async () => {
    const result = await Effect.runPromise(decodeRenderRequest(exampleRequest))
    assert.deepEqual(result, exampleRequest)
  })

  it("rejects unsupported oversize policies", async () => {
    const result = await Effect.runPromiseExit(
      decodeRenderRequest({ ...exampleRequest, oversizeMode: "crop" })
    )

    assert.equal(Exit.isFailure(result), true)
  })

  it("rejects unsafe margin values", async () => {
    const result = await Effect.runPromiseExit(
      decodeRenderRequest({ ...exampleRequest, marginMm: 100 })
    )

    assert.equal(Exit.isFailure(result), true)
  })

  it("rejects unexpected fields", async () => {
    const result = await Effect.runPromiseExit(
      decodeRenderRequest({ ...exampleRequest, executablePath: "/tmp/chrome" })
    )

    assert.equal(Exit.isFailure(result), true)
  })

  it("accepts TOC options and rejects unbounded pagination passes", async () => {
    const toc = { selector: "h1,h2", container: "#contents", title: "Contents", maxPasses: 4 }
    const result = await Effect.runPromise(decodeRenderRequest({ ...exampleRequest, toc }))
    assert.deepEqual(result.toc, toc)
    for (const maxPasses of [0, 21, 1.5]) {
      const result = await Effect.runPromiseExit(decodeRenderRequest({ ...exampleRequest, toc: { maxPasses } }))
      assert.equal(Exit.isFailure(result), true)
    }
  })
})
