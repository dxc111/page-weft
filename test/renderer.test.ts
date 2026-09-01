import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { Effect, Layer } from "effect"
import { exampleRequest } from "../src/contract.js"
import { RenderService, renderPdf } from "../src/renderer.js"

describe("RenderService seam", () => {
  it("lets callers and tests use the same engine-independent interface", async () => {
    const fake = Layer.succeed(
      RenderService,
      RenderService.of({
        render: () =>
          Effect.succeed({
            bytes: new Uint8Array([37, 80, 68, 70]),
            report: { pageCount: 1, warnings: [] }
          })
      })
    )

    const output = await Effect.runPromise(renderPdf(exampleRequest).pipe(Effect.provide(fake)))

    assert.equal(new TextDecoder().decode(output.bytes), "%PDF")
    assert.equal(output.report.pageCount, 1)
  })
})
