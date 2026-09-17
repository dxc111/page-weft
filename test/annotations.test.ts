import assert from "node:assert/strict"
import { it } from "node:test"
import { normalizeRenderRequest } from "../src/contract.js"
import { annotationPositions } from "../src/browser/pagination/annotations.js"

it("aligns sparse annotations, shares collision displacement and respects page edges", () => {
  assert.deepEqual(annotationPositions([{ anchor: 20, height: 20 }, { anchor: 100, height: 20 }], 200, 10), [20, 100])
  assert.deepEqual(annotationPositions([{ anchor: 50, height: 20 }, { anchor: 55, height: 20 }], 200, 10), [37.5, 67.5])
  assert.deepEqual(annotationPositions([{ anchor: 180, height: 20 }, { anchor: 190, height: 20 }], 200, 10), [150, 180])
  assert.equal(annotationPositions([{ anchor: 0, height: 60 }, { anchor: 0, height: 60 }], 100, 5), null)
})

it("validates independent annotation geometry without changing defaults", () => {
  assert.equal(normalizeRenderRequest({ html: "Text" }).annotations, undefined)
  assert.deepEqual(normalizeRenderRequest({ html: "Text", annotations: {} }).annotations, {})
  assert.deepEqual(normalizeRenderRequest({ html: "Text", annotations: { reserveEmptyColumn: false, className: "review notes" } }).annotations,
    { reserveEmptyColumn: false, className: "review notes" })
  assert.equal(normalizeRenderRequest({ html: "Text", annotations: { excludeEmptyColumnClassName: "full:width" } }).annotations?.excludeEmptyColumnClassName, "full:width")
  for (const excludeEmptyColumnClassName of ["", "two classes", "tabs\there", 12, null]) {
    assert.throws(() => normalizeRenderRequest({ html: "Text", annotations: { excludeEmptyColumnClassName } }), /./)
  }
  for (const layout of ["flex", "padding"] as const) {
    assert.equal(normalizeRenderRequest({ html: "Text", annotations: { layout } }).annotations?.layout, layout)
  }
  for (const layout of ["grid", "", false, null]) {
    assert.throws(() => normalizeRenderRequest({ html: "Text", annotations: { layout } }), /./)
  }
  for (const annotations of [{ widthMm: 0 }, { widthMm: Infinity }, { gapMm: -1 }, { noteGapMm: NaN }]) {
    assert.throws(() => normalizeRenderRequest({ html: "Text", annotations }), /./)
  }
  assert.throws(() => normalizeRenderRequest(JSON.parse('{"html":"Text","annotations":{"reserveEmptyColumn":"false"}}')), /./)
  assert.throws(() => normalizeRenderRequest(JSON.parse('{"html":"Text","annotations":{"className":12}}')), /./)
})
