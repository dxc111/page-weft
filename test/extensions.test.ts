import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { createExtensionHost } from "../src/browser/pagination/extensions.js"

describe("pagination extension host", () => {
  it("composes versioned input transforms in registration order", async () => {
    const host = createExtensionHost([
      { id: "first", apiVersion: 1, transformInput: (input: { html: string; css: string }) => ({
        ...input, html: `${input.html}<p>first</p>`
      }) },
      { id: "second", apiVersion: 1, transformInput: (input: { html: string; css: string }) => ({
        ...input, html: `${input.html}<p>second</p>`
      }) }
    ])

    const result = await host.transformInput({ html: "<p>start</p>", css: "" })
    assert.equal(result.html, "<p>start</p><p>first</p><p>second</p>")
  })

  it("isolates observer failures", async () => {
    const failures: string[] = []
    const host = createExtensionHost([
      { id: "observer", apiVersion: 1, observe: () => { throw new Error("failed") } }
    ], (extension: { id: string }) => failures.push(extension.id))

    await host.observe({ type: "completed" })
    assert.deepEqual(failures, ["observer"])
  })

  it("gives observers an isolated deeply frozen snapshot", async () => {
    let received: unknown
    const host = createExtensionHost([
      { id: "observer", apiVersion: 1, observe: (event) => { received = event } }
    ])

    await host.observe({ type: "completed", diagnostics: { pages: [1, 2] } })
    const event = received as { diagnostics: { pages: number[] } }
    assert.ok(Object.isFrozen(event))
    assert.ok(Object.isFrozen(event.diagnostics))
    assert.ok(Object.isFrozen(event.diagnostics.pages))
  })
})
