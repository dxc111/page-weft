import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const baseUrl = process.env.HTML2PDF_URL ?? "http://127.0.0.1:4173"
const prose = (from, count) => Array.from(
  { length: count },
  (_, index) => `连续正文片段 ${from + index} 用于验证列表项跨页后只保留一次项目标记。`
).join("")
const nestedItems = Array.from({ length: 8 }, (_, index) => `
  <li${index === 3 ? ' value="4"' : ""}>
    嵌套条目 ${index + 1}：${prose(index * 3 + 1, 6)}
    ${index === 2 ? '<span class="inline-footnote">嵌套列表里的脚注必须随引用进入当前页脚注区。</span>' : ""}
  </li>`).join("")

const request = {
  html: `<article>
    <h1>嵌套列表与脚注分页验收</h1>
    <p>以下样稿同时覆盖 ordered list 的 start/reversed/value 和两种脚注输入。</p>
    <ol start="4" class="top-list">
      <li>
        <p>${prose(1, 24)}<span class="inline-footnote">第一条脚注来自 GCPM 的 float: footnote 写法。</span>${prose(25, 28)}</p>
        <ol reversed start="9" class="nested-list">${nestedItems}</ol>
        <p>${prose(60, 18)}<a role="doc-noteref" href="#semantic-note"></a>${prose(78, 12)}</p>
      </li>
      <li value="12"><p>${prose(100, 16)}</p></li>
      <li><p>${prose(120, 18)}<span class="inline-footnote">第三条脚注验证后续列表项的页底预留。</span></p></li>
    </ol>
    <aside id="semantic-note" role="doc-footnote">语义脚注通过 doc-noteref 与 doc-footnote 配对，并保留可访问关系。</aside>
  </article>`,
  css: `@page { size: A5; margin: 12mm; }
    body { color: #172033; font: 13px/1.55 system-ui, sans-serif; }
    h1 { font-size: 23px; margin: 0 0 5mm; }
    p { margin: 0 0 3mm; }
    ol { padding-inline-start: 8mm; }
    li { padding-inline-start: 1.5mm; }
    .top-list > li { margin-bottom: 4mm; }
    .nested-list { list-style-type: lower-alpha; }
    @media print { .inline-footnote { float: footnote; } }
    .h2p-footnote-body { color: #39455b; }`,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 12,
  oversizeMode: "overflow"
}

const response = await fetch(`${baseUrl}/api/render`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(request)
})
if (!response.ok) throw new Error(await response.text())

const encodedReport = response.headers.get("x-html2pdf-report")
assert.ok(encodedReport, "missing pagination report")
const report = JSON.parse(decodeURIComponent(encodedReport))
const bytes = new Uint8Array(await response.arrayBuffer())
assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), "%PDF")
assert.ok(report.pageCount >= 4, `expected at least 4 pages, got ${report.pageCount}`)
assert.equal(report.diagnostics.pageOverflow.count, 0, "fixture must not overflow a page")
assert.ok(report.diagnostics.lists.continuationCount > 0, "expected a continued list item")
assert.ok(
  report.diagnostics.lists.orderedFragmentStarts.some(({ start }) => start === 4),
  "top-level ordered list did not preserve start=4"
)
assert.ok(
  report.diagnostics.lists.orderedFragmentStarts.some(({ start }) => start === 12),
  "li[value=12] did not reset the continued ordered-list counter"
)
assert.equal(report.diagnostics.footnotes.defined, 4)
assert.equal(report.diagnostics.footnotes.placed, 4)
assert.deepEqual(report.diagnostics.footnotes.pages.map(({ number }) => number), [1, 2, 3, 4])

const outputDirectory = path.resolve("output/pdf")
await mkdir(outputDirectory, { recursive: true })
const outputPath = path.join(outputDirectory, "list-footnote-smoke.pdf")
await writeFile(outputPath, bytes)
console.log(JSON.stringify({ outputPath, bytes: bytes.length, ...report }, null, 2))
