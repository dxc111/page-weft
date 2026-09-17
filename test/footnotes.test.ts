import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { translateFootnoteCss } from "../src/browser/pagination/footnotes.js"
import { restoreFootnoteCss } from "../src/browser/pagination/footnote-css.js"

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

  it("preserves page-scoped footnote areas for the named-page cascade", () => {
    const input = `@page { margin: 10mm; @footnote {
      float: bottom;
      max-height: 35%;
      border-top: 2px solid navy;
    } }`
    const result = translateFootnoteCss(input)

    assert.equal(result.css, input)
    assert.equal(result.areaCss, "", "page-scoped styles must not leak into a global area rule")
  })

  it("restores only complete preparation declarations", () => {
    const css = '.theme--h2p-footnote-float:hover { --other--h2p-footnote-float: left; content: "--h2p-footnote-float:"; --h2p-footnote-float: footnote; --h2p-footnote-policy: line !important; }'
    assert.equal(restoreFootnoteCss(css), '.theme--h2p-footnote-float:hover { --other--h2p-footnote-float: left; content: "--h2p-footnote-float:"; float: footnote; footnote-policy: line !important; }')
  })

  it("keeps declaration offsets after area removal, comments and earlier insertions", () => {
    const input = `@footnote { float: bottom; color: navy; }
      .note { content: '😀 float: footnote; footnote-policy: line';
        footnote-display: /* display */ compact; float: footnote;
        footnote-policy: line !important; float: footnote; }
      @page { @footnote { float: bottom; color: red; } }`
    const result = translateFootnoteCss(input)
    assert.equal(result.found, true)
    assert.equal(result.areaCss, "color: navy;")
    assert.ok(result.css.includes("content: '😀 float: footnote; footnote-policy: line'"))
    assert.equal(result.css.match(/--h2p-footnote-float/g)?.length, 2)
    assert.equal(result.css.match(/--h2p-footnote-display/g)?.length, 1)
    assert.equal(result.css.match(/--h2p-footnote-policy/g)?.length, 1)
    assert.match(result.css, /--h2p-footnote-policy: line !important/)
    assert.ok(result.css.includes("@page { @footnote { float: bottom; color: red; } }"))
  })
})
