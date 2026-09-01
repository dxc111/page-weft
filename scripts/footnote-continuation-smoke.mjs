import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const baseUrl = process.env.HTML2PDF_URL ?? "http://127.0.0.1:4173"
const sentence = "这是一段用于验证脚注跨页切分、链接保留和页面底部联合布局的连续中文文本。"
const repeat = (count) => Array.from({ length: count }, () => sentence).join("")

const request = {
  html: `<article>
    <h1>脚注跨页与策略验收</h1>
    <p>${repeat(8)}<a role="doc-noteref" href="#long-note"></a>${repeat(3)} 行策略引用<span id="line-note" class="line-note">line 策略脚注必须与引用处于同页。</span>${repeat(9)}</p>
    <p class="compact-row">紧凑脚注一<span class="compact-note">短注 A。</span>，紧凑脚注二<span class="compact-note">短注 B。</span></p>
    <p>${repeat(42)}</p>
    <p class="block-owner">block 策略段落<span id="block-note" class="block-note">block 策略脚注必须与整段一起移页。</span>${repeat(7)}</p>
    <aside id="long-note" role="doc-footnote" class="long-note">
      <strong>超长脚注。</strong>${repeat(95)}
    </aside>
  </article>`,
  css: `@page {
      size: A5;
      margin: 11mm;
      @footnote { float: bottom; max-height: 34%; border-top: 1.2px solid #2850a7; }
    }
    body { color: #172033; font: 12.5px/1.5 system-ui, sans-serif; }
    h1 { font-size: 22px; margin: 0 0 4mm; }
    p { margin: 0 0 3.5mm; }
    .long-note { footnote-policy: auto; footnote-display: block; color: #33446a; }
    .compact-note { float: footnote; footnote-display: compact; }
    .line-note { float: footnote; footnote-policy: line; footnote-display: inline; }
    .block-note { float: footnote; footnote-policy: block; }
    .block-owner { border-left: 2px solid #b45309; padding-left: 3mm; }
    .h2p-footnote-body { color: #334155; }`,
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
assert.equal(report.diagnostics.pageOverflow.count, 0, "fixture must not overflow a page")
assert.equal(report.diagnostics.footnotes.defined, 5)
assert.equal(report.diagnostics.footnotes.placed, 5)
assert.ok(report.diagnostics.footnotes.continuationCount >= 2, "long footnote did not continue")
assert.notEqual(report.diagnostics.footnotes.areaStyle.maxHeight, "none")
assert.equal(report.diagnostics.footnotes.areaStyle.borderTopStyle, "solid")

const firstBodyPage = (id) => report.diagnostics.footnotes.pages.find((entry) => entry.id === id)?.page
const callPage = (id) => report.diagnostics.footnotes.calls.find((entry) => entry.id === id)?.page
for (const id of ["line-note", "block-note"]) {
  assert.equal(firstBodyPage(id), callPage(id), `${id} policy separated call and body`)
}
assert.ok(firstBodyPage("long-note") >= callPage("long-note"), "footnote body preceded its call")
assert.ok(report.diagnostics.footnotes.pages.some(({ display }) => display === "compact"))
assert.ok(report.diagnostics.footnotes.pages.some(({ display }) => display === "inline"))

const outputDirectory = path.resolve("output/pdf")
await mkdir(outputDirectory, { recursive: true })
const outputPath = path.join(outputDirectory, "footnote-continuation-smoke.pdf")
await writeFile(outputPath, bytes)
console.log(JSON.stringify({ outputPath, bytes: bytes.length, ...report }, null, 2))
