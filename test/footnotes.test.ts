import assert from "node:assert/strict"
import { describe, it } from "node:test"
// @ts-expect-error Browser module is intentionally shipped as plain JavaScript.
import { translateFootnoteCss } from "../public/pagination/footnotes.js"

describe("footnote CSS translation", () => {
  it("exposes exact declarations without changing their media scope", () => {
    const input = "@media print { .note { float: footnote !important; color: navy } }"
    const result = translateFootnoteCss(input)

    assert.equal(result.found, true)
    assert.match(result.css, /float: footnote !important; --h2p-footnote-float: footnote !important/)
    assert.ok(result.css.startsWith("@media print"))
  })

  it("does not rewrite comments, strings, selectors, or shift after emoji", () => {
    const input = `/* float: footnote; */
      .float\\:footnote::before { content: "float: footnote; 😀"; }
      .real { color: black; float: footnote; }`
    const result = translateFootnoteCss(input)

    assert.equal(result.found, true)
    assert.equal(result.css.match(/--h2p-footnote-float/g)?.length, 1)
    assert.ok(result.css.includes('content: "float: footnote; 😀"'))
    assert.ok(result.css.includes(".float\\:footnote::before"))
  })

  it("leaves CSS without footnotes byte-for-byte unchanged", () => {
    const input = "p { float: left; content: 'float: footnote;' }"
    assert.deepEqual(translateFootnoteCss(input), { css: input, areaCss: "", found: false })
  })

  it("exposes display and policy values through computed custom properties", () => {
    const input = ".note { footnote-display: compact; footnote-policy: line !important; }"
    const result = translateFootnoteCss(input)

    assert.match(result.css, /--h2p-footnote-display: compact/)
    assert.match(result.css, /--h2p-footnote-policy: line !important/)
  })

  it("extracts page footnote area declarations and ignores float bottom", () => {
    const input = `@page { margin: 10mm; @footnote {
      float: bottom;
      max-height: 35%;
      border-top: 2px solid navy;
    } }`
    const result = translateFootnoteCss(input)

    assert.ok(!result.css.includes("@footnote"))
    assert.ok(result.css.includes("@page"))
    assert.match(result.areaCss, /max-height: 35%/)
    assert.match(result.areaCss, /border-top: 2px solid navy/)
    assert.ok(!result.areaCss.includes("float: bottom"))
  })
})
