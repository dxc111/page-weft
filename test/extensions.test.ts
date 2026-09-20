import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { createExtensionHost, type FragmentContext, type ContentFlowContext } from "../src/browser/pagination/extensions.js"
import { PageweftError } from "../src/errors.js"

describe("pagination extension host", () => {
  it("keeps default content flow unless a synchronous provider claims it", () => {
    const context = {} as ContentFlowContext
    const slice = () => { throw new Error("not sliced by dispatch") }
    const flow = { length: 4, slice }
    const empty = createExtensionHost()
    assert.equal(empty.hasContentFlowHooks, false)
    assert.equal(empty.createContentFlow(context), undefined)
    const host = createExtensionHost([
      { id: "skip", apiVersion: 1, createContentFlow: value => {
        assert.ok(Object.isFrozen(value)); return undefined
      } },
      { id: "claim", apiVersion: 1, createContentFlow: () => flow },
      { id: "later", apiVersion: 1, createContentFlow: () => { throw new Error("already claimed") } }
    ])
    assert.equal(host.hasContentFlowHooks, true)
    assert.equal(host.createContentFlow(context), flow)
    for (const length of [0, -1, .5, Infinity]) {
      const invalid = createExtensionHost([{ id: "invalid", apiVersion: 1, createContentFlow: () => ({ length, slice }) }])
      assert.throws(() => invalid.createContentFlow(context), error => error instanceof PageweftError && error.code === "POLICY_FAILED")
    }
  })

  it("runs synchronous candidate policies in order and propagates rejection", () => {
    const calls: string[] = []
    // Host dispatch does not access DOM; geometry belongs to the writer.
    const context = {} as FragmentContext
    const host = createExtensionHost([
      { id: "first", apiVersion: 1, prepareFragment: value => {
        assert.equal(value, context)
        assert.ok(Object.isFrozen(value))
        calls.push("prepare")
      }, acceptFragment: () => { calls.push("accept"); return false } },
      { id: "second", apiVersion: 1, acceptFragment: () => { throw new Error("must not accept after rejection") } }
    ])
    assert.equal(createExtensionHost().hasFragmentHooks, false)
    assert.equal(host.hasFragmentHooks, true)
    host.prepareFragment(context)
    assert.equal(host.acceptFragment(context), false)
    assert.deepEqual(calls, ["prepare", "accept"])
    const asyncHost = createExtensionHost([{ id: "async", apiVersion: 1, prepareFragment: async () => undefined }])
    assert.throws(() => asyncHost.prepareFragment(context), error =>
      error instanceof PageweftError && error.code === "POLICY_FAILED")
  })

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
