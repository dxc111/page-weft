import assert from "node:assert/strict"
import { it } from "node:test"
import { PDFDocument } from "pdf-lib"
import { completePdf } from "../src/pdf.js"
import { renderPdf } from "../src/node.js"
import type { RenderEvent } from "../src/index.js"
import { parseHeadlessOptions, parseRenderOptions } from "../src/render-options.js"

const document = { pageCount: 1, widthMm: 148, heightMm: 210, outline: [], targets: [] }
const pdfBytes = async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([148 * 72 / 25.4, 210 * 72 / 25.4])
  return pdf.save()
}

it("accepts the same observer in both render options and rejects non-functions", () => {
  const onEvent = () => undefined
  assert.equal(parseRenderOptions({ onEvent }).onEvent, onEvent)
  assert.equal(parseHeadlessOptions({ onEvent }).onEvent, onEvent)
  assert.throws(() => parseRenderOptions({ onEvent: true }))
  assert.throws(() => parseHeadlessOptions({ onEvent: "done" }))
})

it("reports input failure to a valid observer without launching a browser", async () => {
  const events: RenderEvent[] = []
  await assert.rejects(renderPdf({ html: "", marginMm: -1 }, {
    executablePath: "/must-not-launch", onEvent: event => { events.push(event) }
  }), error => {
    assert.equal(events.length, 1)
    const last = events[0]!
    assert.equal(last.type, "failed")
    assert.ok(last.type === "failed" && error instanceof Error && "code" in error)
    assert.equal(last.error.code, error.code)
    assert.equal(last.error.message, error.message)
    return true
  })
})

it("completes PDF postprocessing once and only after it has valid output", async () => {
  const events: RenderEvent[] = []
  const bytes = await pdfBytes()
  const result = await completePdf(bytes, document, undefined, { onEvent: event => { events.push(event) } })
  assert.equal(result, bytes)
  assert.deepEqual(events, [
    { type: "stage", stage: "export" },
    { type: "completed", result: "pdf", pageCount: 1, warningCount: 0, warnings: [] }
  ])
  assert.ok(events.every(Object.isFrozen))
  assert.ok(events[1]?.type === "completed" && Object.isFrozen(events[1].warnings))

  const failed: RenderEvent[] = []
  await assert.rejects(completePdf(bytes, { ...document, pageCount: 2 }, undefined, {
    onEvent: event => { failed.push(event) }
  }))
  assert.deepEqual(failed.map(event => event.type), ["stage", "failed"])
  assert.ok(failed[1]?.type === "failed" && failed[1].error.phase === "export")
})

it("diagnoses observer failures without changing output or awaiting observers", async context => {
  const errors: unknown[][] = []
  context.mock.method(console, "error", (...args: unknown[]) => { errors.push(args) })
  const bytes = await pdfBytes()
  for (const onEvent of [() => { throw new Error("UI failed") }, async () => { throw new Error("IPC failed") }]) {
    assert.equal(await completePdf(bytes, document, undefined, { onEvent }), bytes)
  }
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(errors.length, 4)
  assert.ok(errors.every(args => String(args[0]).includes("EVENT_OBSERVER_FAILED")))
  assert.equal(await completePdf(bytes, document, undefined, { onEvent: () => new Promise(() => undefined) }), bytes)
})
