import assert from "node:assert/strict"
import { render } from "./render.mjs"

const { report } = await render({
    html: `<section class="after-right">A</section>
      <section>B</section>
      <section class="left">C</section>
      <section class="recto">D</section>
      <section class="verso">E</section>
      <section class="trailing">F</section>`,
    css: `body { font: 16px sans-serif; }
      section { height: 20mm; }
      .after-right { break-after: right; }
      .left { break-before: left; }
      .recto { break-before: recto; }
      .verso { break-before: verso; }
      .trailing { break-after: right; }`,
    format: "A4",
    landscape: false,
    printBackground: true,
    marginMm: 12,
  oversizeMode: "scale"
})

assert.equal(report.pageCount, 6)
assert.equal(report.diagnostics.firstPageSide, "right")
assert.deepEqual(report.diagnostics.blankPages, [2])
assert.deepEqual(report.diagnostics.decisions.map(({ code, page, decision }) => ({ code, page, decision })), [
  { code: "FORCED_SIDE_BLANK", page: 2, decision: "insert-blank-for-right" }
])
console.log(JSON.stringify({
  pageCount: report.pageCount,
  firstPageSide: report.diagnostics.firstPageSide,
  blankPages: report.diagnostics.blankPages
}, null, 2))
