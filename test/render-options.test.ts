import assert from "node:assert/strict"
import { it } from "node:test"
import { InputError, normalizeRenderRequest, renderDefaults } from "../src/contract.js"
import { parseHeadlessOptions, parseRenderOptions, resolveRenderOptions } from "../src/render-options.js"
import { parsePaginationReport } from "../src/pagination-report.js"
import { PageweftError } from "../src/errors.js"

it("normalizes minimal input without relaxing invalid explicit values", () => {
  assert.deepEqual(normalizeRenderRequest({ html: "<h1>hello</h1>" }), { ...renderDefaults, html: "<h1>hello</h1>" })
  for (const input of [null, { html: "a", format: "Wrong" }, { html: "a", marginMm: -5 }]) {
    assert.throws(() => normalizeRenderRequest(input), InputError)
  }
})

it("validates run controls and rejects duplicate legacy options", () => {
  assert.equal(parseRenderOptions({ timeoutMs: 0 }).timeoutMs, 0)
  assert.equal(parseHeadlessOptions({ timeoutMs: 0 }).timeoutMs, 0)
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

it("rejects malformed runtime reports rather than returning successful empty output", () => {
  for (const report of [null, {}, { pageCount: 1, warnings: [], diagnostics: {} }]) {
    assert.throws(() => parsePaginationReport(report), (error) =>
      error instanceof PageweftError && error.code === "REPORT_INVALID" && error.phase === "protocol")
  }
})
