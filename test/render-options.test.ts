import assert from "node:assert/strict"
import { it } from "node:test"
import { InputError, normalizeRenderRequest, renderDefaults } from "../src/contract.js"
import { parseHeadlessOptions, parseRenderOptions, resolveRenderOptions } from "../src/render-options.js"
import { parsePaginationReport } from "../src/pagination-report.js"
import { PageweftError } from "../src/errors.js"
import { parseStableSnapshot } from "../src/browser/source-preparation.js"

it("normalizes minimal input without relaxing invalid explicit values", () => {
  assert.deepEqual(normalizeRenderRequest({ html: "<h1>hello</h1>" }), { ...renderDefaults, html: "<h1>hello</h1>" })
  for (const input of [null, { html: "a", format: "Wrong" }, { html: "a", marginMm: -5 }]) {
    assert.throws(() => normalizeRenderRequest(input), InputError)
  }
})

it("validates run controls and rejects duplicate legacy options", () => {
  assert.equal(parseRenderOptions({ timeoutMs: 0 }).timeoutMs, 0)
  assert.equal(parseHeadlessOptions({ timeoutMs: 0 }).timeoutMs, 0)
  assert.equal(parseRenderOptions({ scripts: { enabled: true, nonce: 'host-nonce' } }).scripts?.nonce, 'host-nonce')
  assert.throws(() => parseRenderOptions({ scripts: { nonce: '' } }), InputError)
  assert.deepEqual(parseRenderOptions({ scripts: { viewport: { width: 1024, height: 768 } } }).scripts?.viewport, { width: 1024, height: 768 })
  for (const width of [0, -1, 0.5, NaN, Infinity]) {
    assert.throws(() => parseRenderOptions({ scripts: { viewport: { width, height: 600 } } }), InputError)
  }
  for (const timeoutMs of [-1, NaN, Infinity, 0.5, 2 ** 31]) {
    assert.throws(() => parseRenderOptions({ timeoutMs }), InputError)
  }
  assert.throws(() => parseHeadlessOptions({ baseDirectory: 1 }), InputError)
  assert.throws(() => parseRenderOptions({ executablePath: "/chrome" }), InputError)
  assert.throws(() => parseRenderOptions({ scripts: { timeoutMs: -1 } }), (error) =>
    error instanceof InputError && error.issues.some(({ path }) => path.join(".") === "scripts.timeoutMs"))
  assert.throws(() => resolveRenderOptions({ scripts: { enabled: true } }, { scripts: { enabled: true } }), /重复|同时/)
  const signal = new AbortController().signal
  assert.equal(parseRenderOptions({ signal }).signal, signal)
})

it("accepts browser fragment extensions without serializing callbacks into headless options", () => {
  const extension = { id: "layout-policy", apiVersion: 1 as const,
    prepareFragment: () => undefined, acceptFragment: () => true }
  assert.equal(parseRenderOptions({ extensions: [extension] }).extensions?.[0], extension)
  assert.throws(() => parseHeadlessOptions({ extensions: [extension] }), InputError)
  for (const invalid of [{ ...extension, id: " " }, { ...extension, apiVersion: 2 },
    { ...extension, prepareFragment: true }, { ...extension, acceptFragment: null }]) {
    assert.throws(() => parseRenderOptions({ extensions: [invalid] }), InputError)
  }
})

it("rejects malformed runtime reports rather than returning successful empty output", () => {
  for (const report of [null, {}, { pageCount: 1, warnings: [], diagnostics: {} }]) {
    assert.throws(() => parsePaginationReport(report), (error) =>
      error instanceof PageweftError && error.code === "REPORT_INVALID" && error.phase === "protocol")
  }
})

it("validates preparation failure codes, phases and node records", () => {
  for (const failure of [{ code: ["SCRIPT_ERROR"], phase: "script", message: "bad" },
    { code: "SCRIPT_ERROR", phase: "resource", message: "bad" },
    { code: "RESOURCE_ERROR", phase: "resource", message: "bad", node: {} }]) {
    assert.throws(() => parseStableSnapshot({ html: "<p>input</p>", failures: [failure] }), PageweftError)
  }
})

it("validates desktop features and resource bases through the existing public request seam", () => {
  const input = normalizeRenderRequest({ html: "<h1>A</h1>", format: "A5", outline: true,
    pageTemplate: { header: "Title", firstPage: { header: "" } }, minScale: .65, resourceMode: "error", oversizeMode: "error" })
  assert.equal(input.format, "A5")
  assert.equal(input.minScale, .65)
  for (const minScale of [0, -1, 1.1, NaN, Infinity]) {
    assert.throws(() => normalizeRenderRequest({ html: "a", minScale }), InputError)
  }
  assert.throws(() => normalizeRenderRequest({ html: "a", pageTemplate: { header: 1 } }), InputError)
  assert.throws(() => normalizeRenderRequest({ html: "a", outline: { levelAttribute: "" } }), InputError)
  for (const baseUrl of ["assets/", "javascript:alert(1)", "data:text/html,hello"]) {
    assert.throws(() => parseRenderOptions({ baseUrl }), InputError)
  }
  assert.equal(parseRenderOptions({ baseUrl: "app-assets://document/" }).baseUrl, "app-assets://document/")
  assert.throws(() => parseHeadlessOptions({ baseUrl: "https://example.com/", baseDirectory: "/tmp" }), InputError)
})
