import assert from "node:assert/strict"
import { it } from "node:test"
import { formatPageNumber } from "../src/page-numbering.js"
import { normalizeRenderRequest } from "../src/contract.js"
import { completePdf } from "../src/pdf.js"
import { PDFDocument } from "pdf-lib"

it("formats folios at Roman and Chinese boundaries and validates numbering input", () => {
  assert.deepEqual([1, 4, 9, 49, 3999, 4000].map(n => formatPageNumber(n, "upper-roman")),
    ["I", "IV", "IX", "XLIX", "MMMCMXCIX", "4000"])
  assert.deepEqual([1, 10, 11, 20, 101, 110, 1001, 1010, 9999, 10000].map(n => formatPageNumber(n, "cjk-ideographic")),
    ["一", "十", "十一", "二十", "一百零一", "一百一十", "一千零一", "一千零一十", "九千九百九十九", "一〇〇〇〇"])
  for (const start of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => normalizeRenderRequest({ html: "<p>A</p>", numbering: { start } }))
  }
})

it("rejects incomplete or inconsistent PDF folio metadata without requiring bookmarks", async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([148 * 72 / 25.4, 210 * 72 / 25.4])
  const bytes = await pdf.save()
  const metadata = { pageCount: 1, widthMm: 148, heightMm: 210, outline: [], targets: [] }
  const label = { page: 1, section: 0, number: 1, label: "1", sectionPage: 1, sectionPages: 1 }
  for (const labels of [[], [{ ...label, page: 2 }], [{ ...label, label: "" }], [{ ...label, number: null }],
    [{ ...label, sectionPage: 2 }]]) {
    await assert.rejects(completePdf(bytes, { ...metadata, pageLabels: labels }), /页标签/)
  }
})
